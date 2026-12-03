-- Run as the project administrator after schema.sql.
-- First transaction: read-only catalog verification.
-- Second transaction: two synthetic Auth identities and financial fixtures; ROLLBACK
-- removes every fixture. No signup/email requests are sent and no accounts persist.
begin transaction read only;

select current_database() as database_name, current_user as checked_as,
       current_setting('server_version') as postgres_version;

do $verify$
declare
  table_name text;
  relation_id regclass;
  authenticated_id oid := (select oid from pg_roles where rolname = 'authenticated');
  policy_count integer;
  importer regprocedure := to_regprocedure('public.finance_import_workbook(jsonb)');
begin
  if authenticated_id is null then
    raise exception 'Supabase authenticated role is missing';
  end if;

  foreach table_name in array array[
    'finance_sources', 'finance_transactions', 'finance_investments', 'finance_settings'
  ] loop
    relation_id := to_regclass(format('public.%I', table_name));
    if relation_id is null then
      raise exception 'Required table public.% is missing', table_name;
    end if;
    if not (select relrowsecurity from pg_class where oid = relation_id) then
      raise exception 'RLS is disabled on %', relation_id;
    end if;
    if not has_table_privilege('authenticated', relation_id, 'SELECT')
      or not has_table_privilege('authenticated', relation_id, 'INSERT')
      or not has_table_privilege('authenticated', relation_id, 'UPDATE')
      or not has_table_privilege('authenticated', relation_id, 'DELETE') then
      raise exception 'Authenticated CRUD privileges are incomplete on %', relation_id;
    end if;
    if has_table_privilege('anon', relation_id, 'SELECT')
      or has_table_privilege('anon', relation_id, 'INSERT')
      or has_table_privilege('anon', relation_id, 'UPDATE')
      or has_table_privilege('anon', relation_id, 'DELETE') then
      raise exception 'Anonymous financial-data privilege found on %', relation_id;
    end if;
    select count(*) into policy_count from pg_policy where polrelid = relation_id;
    if policy_count <> 1 or not exists (
      select 1 from pg_policy
      where polrelid = relation_id and polname = 'finance_own_rows'
        and polcmd = '*' and polpermissive
        and polroles = array[authenticated_id]
        and polqual is not null and polwithcheck is not null
        and pg_get_expr(polqual, polrelid) = pg_get_expr(polwithcheck, polrelid)
    ) then
      raise exception 'Unexpected ownership policies on %', relation_id;
    end if;
  end loop;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.finance_transactions'::regclass
      and conname = 'finance_transactions_source_owner_fkey'
      and contype = 'f' and array_length(conkey, 1) = 2
      and confrelid = 'public.finance_sources'::regclass and confdeltype = 'r'
  ) then
    raise exception 'Same-owner source foreign key is missing or deletion is not restricted';
  end if;
  if not exists (
    select 1 from pg_constraint con
    join pg_index i on i.indrelid = con.conrelid
    where con.conrelid = 'public.finance_transactions'::regclass
      and con.conname = 'finance_transactions_source_owner_fkey'
      and i.indisvalid and i.indpred is null
      and i.indkey[0] = con.conkey[1] and i.indkey[1] = con.conkey[2]
  ) then
    raise exception 'Source ownership foreign key needs a covering source_id,user_id index';
  end if;

  if importer is null then
    raise exception 'finance_import_workbook(jsonb) is missing';
  end if;
  if not exists (
    select 1 from pg_proc
    where oid = importer and not prosecdef and 'search_path=public' = any(proconfig)
  ) then
    raise exception 'Importer must be SECURITY INVOKER with a fixed search_path';
  end if;
  if not has_function_privilege('authenticated', importer, 'EXECUTE')
    or has_function_privilege('anon', importer, 'EXECUTE') then
    raise exception 'Importer EXECUTE permissions are incorrect';
  end if;
  if exists (
    select 1 from pg_proc p,
      lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
    where p.oid = importer and a.grantee = 0 and a.privilege_type = 'EXECUTE'
  ) then
    raise exception 'Importer EXECUTE must not be granted to PUBLIC';
  end if;
  raise notice 'PASS: RLS, ownership-policy structure, grants, source FK and importer security';
end;
$verify$;

select table_name, column_name, data_type, is_nullable, column_default
from information_schema.columns
where table_schema = 'public' and table_name in (
  'finance_sources', 'finance_transactions', 'finance_investments', 'finance_settings'
)
order by table_name, ordinal_position;

select tablename, policyname, roles, cmd, qual, with_check
from pg_policies
where schemaname = 'public' and tablename like 'finance_%'
order by tablename, policyname;

select c.relname as table_name, con.conname, pg_get_constraintdef(con.oid) as definition
from pg_constraint con join pg_class c on c.oid = con.conrelid
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relname in (
  'finance_sources', 'finance_transactions', 'finance_investments', 'finance_settings'
)
order by c.relname, con.conname;

rollback;

begin;

do $identities$
begin
  perform set_config('finance_test.user_a', gen_random_uuid()::text, true);
  perform set_config('finance_test.user_b', gen_random_uuid()::text, true);
end;
$identities$;

insert into auth.users (id, aud, role)
values (current_setting('finance_test.user_a')::uuid, 'authenticated', 'authenticated'),
       (current_setting('finance_test.user_b')::uuid, 'authenticated', 'authenticated');

set local role authenticated;

do $behavior$
declare
  a uuid := current_setting('finance_test.user_a')::uuid;
  b uuid := current_setting('finance_test.user_b')::uuid;
  owner_id uuid;
  source_a uuid;
  source_b uuid;
  current_source uuid;
  relation_name text;
  observed integer;
  imported jsonb;
  result jsonb;
begin
  foreach owner_id in array array[a, b] loop
    perform set_config('request.jwt.claim.sub', owner_id::text, true);
    perform set_config('request.jwt.claims', jsonb_build_object('sub', owner_id, 'role', 'authenticated')::text, true);
    insert into public.finance_sources (name, color)
      values ('Verification source', '#123456') returning id into current_source;
    if owner_id = a then source_a := current_source; else source_b := current_source; end if;
    insert into public.finance_transactions (source_id, amount) values (current_source, 42);
    insert into public.finance_investments
      (name, investment_type, quantity, principal_amount, purchased_on)
      values ('Verification investment', 'fixed', 1, 100, date '2026-12-01');
    insert into public.finance_settings (house_goal) values (10000);
  end loop;

  perform set_config('request.jwt.claim.sub', a::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', a, 'role', 'authenticated')::text, true);
  foreach relation_name in array array[
    'finance_sources', 'finance_transactions', 'finance_investments', 'finance_settings'
  ] loop
    execute format('select count(*) from public.%I', relation_name) into observed;
    if observed <> 1 then raise exception 'RLS isolation failed for %', relation_name; end if;
    execute format('select count(*) from public.%I where user_id = $1', relation_name) into observed using b;
    if observed <> 0 then raise exception 'Foreign rows visible in %', relation_name; end if;
  end loop;

  update public.finance_sources set name = 'Forbidden update' where id = source_b;
  get diagnostics observed = row_count;
  if observed <> 0 then raise exception 'Foreign source was updated'; end if;
  delete from public.finance_sources where id = source_b;
  get diagnostics observed = row_count;
  if observed <> 0 then raise exception 'Foreign source was deleted'; end if;

  begin
    insert into public.finance_sources (user_id, name) values (b, 'Forbidden owner');
    raise exception 'Owner spoofing was accepted';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.finance_transactions set user_id = b where source_id = source_a;
    raise exception 'Owner reassignment was accepted';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.finance_transactions (source_id, amount) values (source_b, 99);
    raise exception 'Foreign source reference was accepted';
  exception when foreign_key_violation then null;
  end;
  begin
    delete from public.finance_sources where id = source_a;
    raise exception 'Used source deletion was accepted';
  exception when restrict_violation or foreign_key_violation then null;
  end;

  imported := jsonb_build_object(
    'sources', jsonb_build_array(jsonb_build_object('id', 'temporary-source', 'name', 'Verification import', 'color', '#22c55e', 'is_reserved', false)),
    'transactions', jsonb_build_array(jsonb_build_object('source_id', 'temporary-source', 'description', 'Verification income', 'tag', '', 'amount', 200, 'occurred_on', null, 'import_key', 'verification:transaction', 'user_id', b)),
    'investments', jsonb_build_array(jsonb_build_object('name', 'Verification Casa', 'investment_type', 'fixed', 'quantity', 1, 'principal_amount', 1000, 'purchased_on', '2026-12-01', 'rate_value', 10, 'import_key', 'verification:investment', 'user_id', b))
  );
  result := public.finance_import_workbook(imported);
  if result <> '{"sources_added":1,"transactions_added":1,"investments_added":1}'::jsonb then
    raise exception 'Import counters are incorrect: %', result;
  end if;
  update public.finance_sources set color = '#abcdef', is_reserved = true where name = 'Verification import';
  result := public.finance_import_workbook(imported);
  if result <> '{"sources_added":0,"transactions_added":0,"investments_added":0}'::jsonb then
    raise exception 'Repeated import was not deduplicated: %', result;
  end if;
  if not exists (select 1 from public.finance_sources where name = 'Verification import' and color = '#abcdef' and is_reserved) then
    raise exception 'Reimport changed source settings';
  end if;
  if not exists (select 1 from public.finance_transactions where import_key = 'verification:transaction' and user_id = a and occurred_on is null) then
    raise exception 'Import lost ownership or an unknown date';
  end if;
  if (select count(*) from public.finance_transactions) <> 2 then
    raise exception 'Investment import generated an extra financial transaction';
  end if;

  imported := jsonb_build_object(
    'sources', jsonb_build_array(jsonb_build_object('id', 'rollback-source', 'name', 'Verification must roll back', 'color', '#22c55e')),
    'transactions', jsonb_build_array(
      jsonb_build_object('source_id', 'rollback-source', 'amount', 100, 'import_key', 'verification:rollback:1'),
      jsonb_build_object('source_id', 'rollback-source', 'amount', 0, 'import_key', 'verification:rollback:2')),
    'investments', '[]'::jsonb
  );
  begin
    perform public.finance_import_workbook(imported);
    raise exception 'Invalid zero-amount import was accepted';
  exception when check_violation then null;
  end;
  if exists (select 1 from public.finance_sources where name = 'Verification must roll back')
    or exists (select 1 from public.finance_transactions where import_key = 'verification:rollback:1') then
    raise exception 'Failed import left partial records';
  end if;

  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '{}', true);
  begin
    perform public.finance_import_workbook('{"sources":[],"transactions":[],"investments":[]}'::jsonb);
    raise exception 'Unauthenticated import was accepted';
  exception when invalid_authorization_specification then null;
  end;
end;
$behavior$;

set local role anon;
do $anonymous$
begin
  begin
    perform 1 from public.finance_transactions;
    raise exception 'Anonymous data access was accepted';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.finance_import_workbook('{"sources":[],"transactions":[],"investments":[]}'::jsonb);
    raise exception 'Anonymous import was accepted';
  exception when insufficient_privilege then null;
  end;
end;
$anonymous$;

reset role;
rollback;
select 'PASS: two-user RLS, owner spoofing, source FK, anonymous restrictions, atomic and repeatable import; all fixtures rolled back' as verification_result;
