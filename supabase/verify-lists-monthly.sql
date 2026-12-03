-- Run as the project administrator after 20261203_lists_monthly.sql.
-- All fixtures use two synthetic identities and are removed by ROLLBACK.
-- No signup, email, real monthly expense, or persistent payment is created.
begin transaction read only;
do $catalog$
declare
  relation_name text;
  relation_id regclass;
  function_name text;
  function_id regprocedure;
  authenticated_id oid := (select oid from pg_roles where rolname = 'authenticated');
begin
  foreach relation_name in array array['finance_options', 'finance_monthly_expenses'] loop
    relation_id := to_regclass('public.' || relation_name);
    if relation_id is null or not exists (
      select 1 from pg_class where oid = relation_id and relrowsecurity and relforcerowsecurity
    ) then raise exception 'Missing table or forced RLS on %', relation_name; end if;
    if not has_table_privilege('authenticated', relation_id, 'SELECT')
      or not has_table_privilege('authenticated', relation_id, 'INSERT')
      or not has_table_privilege('authenticated', relation_id, 'UPDATE')
      or not has_table_privilege('authenticated', relation_id, 'DELETE')
      or has_table_privilege('anon', relation_id, 'SELECT, INSERT, UPDATE, DELETE') then
      raise exception 'Unexpected table privileges on %', relation_name;
    end if;
    if (select count(*) from pg_policy where polrelid = relation_id) <> 1
      or not exists (
        select 1 from pg_policy where polrelid = relation_id and polname = 'finance_own_rows'
          and polcmd = '*' and polroles = array[authenticated_id]
          and polqual is not null and polwithcheck is not null
          and pg_get_expr(polqual, polrelid) = pg_get_expr(polwithcheck, polrelid)
      ) then raise exception 'Unexpected ownership policy on %', relation_name; end if;
  end loop;
  foreach function_name in array array[
    'public.finance_save_option(uuid,text,text)', 'public.finance_delete_option(uuid)',
    'public.finance_pay_monthly_expense(uuid)', 'public.finance_capture_options()'
  ] loop
    function_id := to_regprocedure(function_name);
    if function_id is null or not exists (
      select 1 from pg_proc where oid = function_id and not prosecdef
        and 'search_path=""' = any(proconfig)
    ) then raise exception 'Function must be INVOKER with a fixed empty search_path: %', function_name; end if;
    if has_function_privilege('anon', function_id, 'EXECUTE') or exists (
      select 1 from pg_proc p,
        lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) acl
      where p.oid = function_id and acl.grantee = 0 and acl.privilege_type = 'EXECUTE'
    ) then raise exception 'Anonymous/PUBLIC function execution found: %', function_name; end if;
    if function_name <> 'public.finance_capture_options()'
      and not has_function_privilege('authenticated', function_id, 'EXECUTE') then
      raise exception 'Authenticated RPC execution missing: %', function_name;
    end if;
  end loop;
  if not exists (
    select 1 from pg_constraint where conrelid = 'public.finance_transactions'::regclass
      and conname = 'finance_transactions_user_monthly_month_key' and contype = 'u'
      and cardinality(conkey) = 3
  ) then raise exception 'Monthly payment uniqueness is missing'; end if;
  if not exists (
    select 1 from pg_constraint where conrelid = 'public.finance_transactions'::regclass
      and conname = 'finance_transactions_monthly_owner_fkey' and contype = 'f'
      and cardinality(conkey) = 2 and confdeltype = 'r'
  ) or not exists (
    select 1 from pg_constraint where conrelid = 'public.finance_monthly_expenses'::regclass
      and conname = 'finance_monthly_expenses_source_owner_fkey' and contype = 'f'
      and cardinality(conkey) = 2 and confdeltype = 'r'
  ) then raise exception 'Same-owner monthly/source foreign keys are missing'; end if;
end;
$catalog$;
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
  temporary_source uuid;
  monthly_a uuid;
  monthly_b uuid;
  temporary_monthly uuid;
  tag_a uuid;
  tag_b uuid;
  institution_a uuid;
  origin_a uuid;
  unused_id uuid;
  movement_id uuid;
  first_movement_id uuid;
  prior_movement_id uuid;
  observed integer;
  relation_name text;
  today date := (clock_timestamp() at time zone 'America/Sao_Paulo')::date;
  this_month date := date_trunc('month', today)::date;
  previous_month date := (this_month - interval '1 month')::date;
  next_month date := (this_month + interval '1 month')::date;
  result jsonb;
  first_payment jsonb;
  payload jsonb;
begin
  foreach owner_id in array array[a, b] loop
    perform set_config('request.jwt.claim.sub', owner_id::text, true);
    perform set_config('request.jwt.claims', jsonb_build_object('sub', owner_id, 'role', 'authenticated')::text, true);
    insert into public.finance_sources (name) values ('SQL test salary') returning id into temporary_source;
    insert into public.finance_transactions (source_id, description, tag, amount)
      values (temporary_source, 'SQL test existing transaction', ' SQL test tag ', -10);
    insert into public.finance_investments
      (name, investment_type, quantity, principal_amount, purchased_on, institution, origin_tag)
      values ('SQL test existing investment', 'fixed', 1, 100, today, 'SQL test institution', 'SQL test origin');
    insert into public.finance_monthly_expenses (description, source_id, tag, amount)
      values ('Pós Graduação (SQL test)', temporary_source, 'SQL test tag', 370)
      returning id into temporary_monthly;
    if owner_id = a then
      source_a := temporary_source; monthly_a := temporary_monthly;
      select id into tag_a from public.finance_options where kind = 'transaction_tag' and name = 'SQL test tag';
      select id into institution_a from public.finance_options where kind = 'institution' and name = 'SQL test institution';
      select id into origin_a from public.finance_options where kind = 'origin_tag' and name = 'SQL test origin';
    else
      source_b := temporary_source; monthly_b := temporary_monthly;
      select id into tag_b from public.finance_options where kind = 'transaction_tag' and name = 'SQL test tag';
    end if;
  end loop;

  perform set_config('request.jwt.claim.sub', a::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', a, 'role', 'authenticated')::text, true);
  if (select count(*) from public.finance_options) <> 3 then raise exception 'Triggers did not capture all three option kinds'; end if;
  foreach relation_name in array array['finance_options', 'finance_monthly_expenses'] loop
    execute format('select count(*) from public.%I where user_id = $1', relation_name) into observed using b;
    if observed <> 0 then raise exception 'Foreign rows visible in %', relation_name; end if;
    execute format('update public.%I set user_id = user_id where user_id = $1', relation_name) using b;
    get diagnostics observed = row_count;
    if observed <> 0 then raise exception 'Foreign rows updated in %', relation_name; end if;
    execute format('delete from public.%I where user_id = $1', relation_name) using b;
    get diagnostics observed = row_count;
    if observed <> 0 then raise exception 'Foreign rows deleted in %', relation_name; end if;
  end loop;
  begin
    insert into public.finance_options (user_id, kind, name) values (b, 'transaction_tag', 'SQL test spoof');
    raise exception 'Option owner spoof accepted';
  exception when insufficient_privilege then null; end;
  begin
    update public.finance_options set user_id = b where id = tag_a;
    raise exception 'Option owner reassignment accepted';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.finance_monthly_expenses (user_id, description, source_id, amount)
      values (b, 'SQL test spoof', source_b, 1);
    raise exception 'Monthly owner spoof accepted';
  exception when insufficient_privilege then null; end;
  begin
    update public.finance_monthly_expenses set user_id = b where id = monthly_a;
    raise exception 'Monthly owner reassignment accepted';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.finance_monthly_expenses (description, source_id, amount)
      values ('SQL test cross source', source_b, 1);
    raise exception 'Monthly cross-owner source accepted';
  exception when foreign_key_violation then null; end;
  begin
    update public.finance_monthly_expenses set source_id = source_b where id = monthly_a;
    raise exception 'Monthly cross-owner source update accepted';
  exception when foreign_key_violation then null; end;
  begin
    insert into public.finance_transactions
      (source_id, amount, monthly_expense_id, competence_month)
      values (source_a, -1, monthly_b, this_month);
    raise exception 'Cross-owner monthly reference accepted';
  exception when foreign_key_violation then null; end;
  begin
    perform public.finance_pay_monthly_expense(monthly_b);
    raise exception 'Cross-owner monthly payment accepted';
  exception when insufficient_privilege then null; end;
  begin
    perform public.finance_save_option(tag_b, 'transaction_tag', 'SQL test forbidden');
    raise exception 'Foreign option rename accepted';
  exception when insufficient_privilege then null; end;
  begin
    perform public.finance_delete_option(tag_b);
    raise exception 'Foreign option deletion accepted';
  exception when insufficient_privilege then null; end;

  result := public.finance_save_option(null, 'transaction_tag', ' SQL test unused ');
  unused_id := (result ->> 'id')::uuid;
  if result ->> 'name' <> 'SQL test unused' then raise exception 'Option name was not trimmed'; end if;
  begin
    perform public.finance_save_option(null, 'transaction_tag', 'SQL test unused ');
    raise exception 'Duplicate trimmed option accepted';
  exception when unique_violation then null; end;
  begin
    perform public.finance_save_option(unused_id, 'institution', 'SQL test wrong list');
    raise exception 'Option moved between kinds';
  exception when insufficient_privilege then null; end;
  begin
    perform public.finance_save_option(null, 'invalid', 'SQL test invalid');
    raise exception 'Invalid option kind accepted';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.finance_save_option(null, 'institution', '   ');
    raise exception 'Blank option name accepted';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.finance_save_option(null, 'transaction_tag', repeat('x', 81));
    raise exception 'Oversize transaction tag accepted';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.finance_save_option(null, 'origin_tag', repeat('x', 81));
    raise exception 'Oversize origin tag accepted';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.finance_save_option(null, 'institution', repeat('x', 121));
    raise exception 'Oversize institution accepted';
  exception when invalid_parameter_value then null; end;
  result := public.finance_save_option(null, 'institution', repeat('i', 120));
  if length(result ->> 'name') <> 120 then raise exception '120-character institution was not accepted'; end if;
  perform public.finance_delete_option((result ->> 'id')::uuid);
  perform public.finance_delete_option(unused_id);
  if exists (select 1 from public.finance_options where id = unused_id) then raise exception 'Unused option was not deleted'; end if;

  perform public.finance_save_option(tag_a, 'transaction_tag', 'SQL test renamed tag');
  perform public.finance_save_option(institution_a, 'institution', 'SQL test renamed institution');
  perform public.finance_save_option(origin_a, 'origin_tag', 'SQL test renamed origin');
  if not exists (select 1 from public.finance_transactions where tag = 'SQL test renamed tag')
    or not exists (select 1 from public.finance_monthly_expenses where tag = 'SQL test renamed tag')
    or not exists (select 1 from public.finance_investments
      where institution = 'SQL test renamed institution' and origin_tag = 'SQL test renamed origin') then
    raise exception 'Rename did not update the correct text fields';
  end if;
  begin
    perform public.finance_save_option(tag_a, 'transaction_tag', 'SQL test renamed institution');
    -- Same label in a different kind is legal, but undo it for later assertions.
    perform public.finance_save_option(tag_a, 'transaction_tag', 'SQL test renamed tag');
  end;
  foreach unused_id in array array[tag_a, institution_a, origin_a] loop
    begin
      perform public.finance_delete_option(unused_id);
      raise exception 'Used option deletion accepted';
    exception when foreign_key_violation then null; end;
  end loop;
  insert into public.finance_monthly_expenses (description, source_id, tag, amount, active)
    values ('SQL test paused only', source_a, 'SQL test paused tag', 5, false);
  select id into unused_id from public.finance_options where kind = 'transaction_tag' and name = 'SQL test paused tag';
  begin
    perform public.finance_delete_option(unused_id);
    raise exception 'Tag used only by paused template was deleted';
  exception when foreign_key_violation then null; end;
  begin
    perform public.finance_pay_monthly_expense((select id from public.finance_monthly_expenses where description = 'SQL test paused only'));
    raise exception 'Paused template payment accepted';
  exception when invalid_parameter_value then null; end;

  begin
    insert into public.finance_transactions (source_id, amount, monthly_expense_id)
      values (source_a, -1, monthly_a);
    raise exception 'Linked transaction without competence accepted';
  exception when check_violation then null; end;
  begin
    insert into public.finance_transactions (source_id, amount, competence_month)
      values (source_a, -1, this_month);
    raise exception 'Competence without template accepted';
  exception when check_violation then null; end;
  begin
    insert into public.finance_transactions (source_id, amount, monthly_expense_id, competence_month)
      values (source_a, 1, monthly_a, this_month);
    raise exception 'Positive monthly payment accepted';
  exception when check_violation then null; end;
  begin
    insert into public.finance_transactions (source_id, amount, monthly_expense_id, competence_month)
      values (source_a, -1, monthly_a, this_month + 1);
    raise exception 'Non-first-day competence accepted';
  exception when check_violation then null; end;

  insert into public.finance_transactions
    (source_id, description, tag, amount, occurred_on, monthly_expense_id, competence_month)
    values (source_a, 'SQL test previous payment', 'SQL test renamed tag', -370, previous_month, monthly_a, previous_month)
    returning id into prior_movement_id;
  first_payment := public.finance_pay_monthly_expense(monthly_a);
  first_movement_id := (first_payment ->> 'transaction_id')::uuid;
  if (first_payment ->> 'already_paid')::boolean or (first_payment ->> 'paid_on')::date <> today
    or not exists (select 1 from public.finance_transactions
      where id = first_movement_id and source_id = source_a and amount = -370
        and description = 'Pós Graduação (SQL test)' and tag = 'SQL test renamed tag'
        and occurred_on = today and competence_month = this_month and monthly_expense_id = monthly_a) then
    raise exception 'Payment amount, snapshot, server date, or competence is incorrect';
  end if;
  result := public.finance_pay_monthly_expense(monthly_a);
  if not (result ->> 'already_paid')::boolean or result ->> 'transaction_id' <> first_payment ->> 'transaction_id'
    or (select count(*) from public.finance_transactions where monthly_expense_id = monthly_a and competence_month = this_month) <> 1 then
    raise exception 'Repeated payment was not idempotent';
  end if;
  begin
    insert into public.finance_transactions (source_id, amount, monthly_expense_id, competence_month)
      values (source_a, -370, monthly_a, this_month);
    raise exception 'Database accepted a duplicate monthly payment';
  exception when unique_violation then null; end;
  if exists (select 1 from public.finance_transactions where monthly_expense_id = monthly_a and competence_month = next_month) then
    raise exception 'Next month should be pending without an automatic payment';
  end if;
  update public.finance_monthly_expenses
    set description = 'SQL test edited template', amount = 450, tag = 'SQL test future tag'
    where id = monthly_a;
  if not exists (select 1 from public.finance_transactions where id = first_movement_id
      and description = 'Pós Graduação (SQL test)' and amount = -370 and tag = 'SQL test renamed tag')
    or not exists (select 1 from public.finance_transactions where id = prior_movement_id
      and description = 'SQL test previous payment' and amount = -370 and tag = 'SQL test renamed tag') then
    raise exception 'Editing the template rewrote payment history';
  end if;
  begin
    delete from public.finance_monthly_expenses where id = monthly_a;
    raise exception 'Paid template deletion accepted';
  exception when foreign_key_violation then null; end;
  delete from public.finance_transactions where id = first_movement_id;
  if exists (select 1 from public.finance_transactions where monthly_expense_id = monthly_a and competence_month = this_month) then
    raise exception 'Deleted payment did not return to pending';
  end if;
  result := public.finance_pay_monthly_expense(monthly_a);
  movement_id := (result ->> 'transaction_id')::uuid;
  if (result ->> 'already_paid')::boolean or movement_id = first_movement_id
    or not exists (select 1 from public.finance_transactions where id = movement_id
      and amount = -450 and description = 'SQL test edited template' and tag = 'SQL test future tag')
    or (select count(*) from public.finance_transactions where monthly_expense_id = monthly_a and competence_month = this_month) <> 1 then
    raise exception 'Repayment did not use the edited template exactly once';
  end if;

  payload := jsonb_build_object(
    'sources', jsonb_build_array(jsonb_build_object('id', 'sql-import', 'name', 'SQL test import source')),
    'transactions', jsonb_build_array(jsonb_build_object('source_id', 'sql-import', 'amount', -10,
      'tag', 'SQL test import tag', 'import_key', 'sql-test:transaction', 'user_id', b)),
    'investments', jsonb_build_array(jsonb_build_object('name', 'SQL test import investment', 'investment_type', 'none',
      'quantity', 1, 'principal_amount', 100, 'purchased_on', today, 'institution', 'SQL test import institution',
      'origin_tag', 'SQL test import origin', 'import_key', 'sql-test:investment', 'user_id', b)));
  result := public.finance_import_workbook(payload);
  if result <> '{"sources_added":1,"transactions_added":1,"investments_added":1}'::jsonb
    or (select count(*) from public.finance_options where name in (
      'SQL test import tag', 'SQL test import institution', 'SQL test import origin')) <> 3 then
    raise exception 'Workbook import did not capture all option labels';
  end if;
  result := public.finance_import_workbook(payload);
  if result <> '{"sources_added":0,"transactions_added":0,"investments_added":0}'::jsonb then
    raise exception 'Reimport is no longer idempotent';
  end if;
  payload := jsonb_build_object(
    'sources', jsonb_build_array(jsonb_build_object('id', 'sql-rollback', 'name', 'SQL test rollback source')),
    'transactions', jsonb_build_array(
      jsonb_build_object('source_id', 'sql-rollback', 'amount', -10, 'tag', 'SQL test rollback tag', 'import_key', 'sql-test:rollback:1'),
      jsonb_build_object('source_id', 'sql-rollback', 'amount', 0, 'import_key', 'sql-test:rollback:2')),
    'investments', '[]'::jsonb);
  begin
    perform public.finance_import_workbook(payload);
    raise exception 'Invalid import was accepted';
  exception when check_violation then null; end;
  if exists (select 1 from public.finance_sources where name = 'SQL test rollback source')
    or exists (select 1 from public.finance_transactions where import_key = 'sql-test:rollback:1')
    or exists (select 1 from public.finance_options where name = 'SQL test rollback tag') then
    raise exception 'Failed import left partial data/options';
  end if;

  perform set_config('request.jwt.claim.sub', b::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', b, 'role', 'authenticated')::text, true);
  if not exists (select 1 from public.finance_transactions where tag = ' SQL test tag ')
    or not exists (select 1 from public.finance_investments where institution = 'SQL test institution' and origin_tag = 'SQL test origin')
    or not exists (select 1 from public.finance_monthly_expenses where id = monthly_b and amount = 370 and tag = 'SQL test tag')
    or (select count(*) from public.finance_transactions) <> 1
    or (select count(*) from public.finance_options) <> 3 then
    raise exception 'User A operations altered user B data';
  end if;
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '{}', true);
  begin
    perform public.finance_pay_monthly_expense(monthly_a);
    raise exception 'Unauthenticated payment accepted';
  exception when invalid_authorization_specification then null; end;
  begin
    perform public.finance_save_option(null, 'transaction_tag', 'SQL test unauthenticated');
    raise exception 'Unauthenticated option creation accepted';
  exception when invalid_authorization_specification then null; end;
  begin
    perform public.finance_delete_option(tag_a);
    raise exception 'Unauthenticated option deletion accepted';
  exception when invalid_authorization_specification then null; end;
end;
$behavior$;

set local role anon;
do $anonymous$
begin
  begin
    perform 1 from public.finance_options;
    raise exception 'Anonymous options access accepted';
  exception when insufficient_privilege then null; end;
  begin
    perform 1 from public.finance_monthly_expenses;
    raise exception 'Anonymous monthly access accepted';
  exception when insufficient_privilege then null; end;
  begin
    perform public.finance_pay_monthly_expense(gen_random_uuid());
    raise exception 'Anonymous payment RPC accepted';
  exception when insufficient_privilege then null; end;
  begin
    perform public.finance_save_option(null, 'transaction_tag', 'SQL test anonymous');
    raise exception 'Anonymous option RPC accepted';
  exception when insufficient_privilege then null; end;
  begin
    perform public.finance_delete_option(gen_random_uuid());
    raise exception 'Anonymous delete RPC accepted';
  exception when insufficient_privilege then null; end;
end;
$anonymous$;
reset role;
rollback;
select 'PASS: lists/monthly RLS, same-owner references, atomic renames/imports, used-list protection, date/month, idempotent payment, pending next month, historical snapshots and repayment; synthetic fixtures rolled back' as verification_result;
