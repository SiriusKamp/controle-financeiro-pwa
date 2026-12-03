-- ControleFinanceiro: apply only to the explicitly selected project.
-- Re-runnable on this schema; incompatible existing objects fail without partial changes.
-- Passwords and email identities are managed exclusively by Supabase Auth.
begin;

create table if not exists public.finance_sources (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name varchar(80) not null check (length(btrim(name)) > 0),
  color varchar(7) not null default '#22c55e' check (color ~ '^#[0-9A-Fa-f]{6}$'),
  is_reserved boolean not null default false,
  constraint finance_sources_user_name_key unique (user_id, name),
  constraint finance_sources_id_user_key unique (id, user_id)
);

create table if not exists public.finance_transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  source_id uuid not null,
  description text not null default '',
  tag varchar(80) not null default '',
  amount numeric(18,2) not null check (amount <> 0 and amount <> 'NaN'::numeric),
  -- Missing dates in the original workbook remain NULL and still count in balances.
  occurred_on date,
  import_key text check (import_key is null or length(btrim(import_key)) > 0),
  constraint finance_transactions_source_owner_fkey
    foreign key (source_id, user_id) references public.finance_sources(id, user_id)
    on delete restrict,
  constraint finance_transactions_user_import_key unique (user_id, import_key)
);

create table if not exists public.finance_investments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (length(btrim(name)) > 0),
  investment_type text not null
    check (investment_type in ('cdi', 'annual', 'monthly', 'fixed', 'dividend', 'none')),
  quantity numeric(20,8) not null check (quantity >= 0 and quantity <> 'NaN'::numeric),
  principal_amount numeric(18,2) not null
    check (principal_amount >= 0 and principal_amount <> 'NaN'::numeric),
  purchased_on date not null,
  redeemed_on date check (redeemed_on is null or redeemed_on >= purchased_on),
  -- Human percentages for cdi/annual/monthly/fixed. For fixed the period is unknown;
  -- never interpret this value as reais or infer an annual/monthly projection.
  rate_value numeric(12,6) check (rate_value >= 0 and rate_value <> 'NaN'::numeric),
  institution text not null default '',
  origin_tag varchar(80) not null default '',
  dividend_per_unit numeric(18,8)
    check (dividend_per_unit >= 0 and dividend_per_unit <> 'NaN'::numeric),
  dividend_frequency text not null default 'monthly'
    check (dividend_frequency in ('monthly', 'quarterly', 'semiannual', 'annual')),
  import_key text check (import_key is null or length(btrim(import_key)) > 0),
  constraint finance_investments_user_import_key unique (user_id, import_key)
);

create table if not exists public.finance_settings (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  cdi_annual_percent numeric(12,6)
    check (cdi_annual_percent >= 0 and cdi_annual_percent <> 'NaN'::numeric),
  house_goal numeric(18,2) check (house_goal >= 0 and house_goal <> 'NaN'::numeric)
);

create index if not exists finance_transactions_owner_date_idx
  on public.finance_transactions (user_id, occurred_on desc);
create index if not exists finance_transactions_source_owner_idx
  on public.finance_transactions (source_id, user_id);
create index if not exists finance_investments_owner_date_idx
  on public.finance_investments (user_id, purchased_on desc);

-- Refuse to silently combine these policies with pre-existing permissive access.
do $guard$
begin
  if exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename in ('finance_sources', 'finance_transactions', 'finance_investments', 'finance_settings')
      and policyname <> 'finance_own_rows'
  ) then
    raise exception 'Existing finance policies need manual review before applying this schema';
  end if;
end;
$guard$;

alter table public.finance_sources enable row level security;
alter table public.finance_transactions enable row level security;
alter table public.finance_investments enable row level security;
alter table public.finance_settings enable row level security;
alter table public.finance_sources force row level security;
alter table public.finance_transactions force row level security;
alter table public.finance_investments force row level security;
alter table public.finance_settings force row level security;

drop policy if exists finance_own_rows on public.finance_sources;
create policy finance_own_rows on public.finance_sources for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists finance_own_rows on public.finance_transactions;
create policy finance_own_rows on public.finance_transactions for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists finance_own_rows on public.finance_investments;
create policy finance_own_rows on public.finance_investments for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists finance_own_rows on public.finance_settings;
create policy finance_own_rows on public.finance_settings for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- Explicit privileges are required independently of RLS for the Data API.
revoke all on table public.finance_sources, public.finance_transactions,
  public.finance_investments, public.finance_settings from public, anon, authenticated;
grant usage on schema public to authenticated;
grant select, insert, update, delete on table public.finance_sources,
  public.finance_transactions, public.finance_investments, public.finance_settings
  to authenticated;

-- One RPC call is one transaction: any malformed row aborts the entire import.
-- Ownership is always auth.uid(); payload user_id/id fields are never trusted.
create or replace function public.finance_import_workbook(payload jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $import$
declare
  owner_id uuid := auth.uid();
  item jsonb;
  temporary_id text;
  actual_source_id uuid;
  source_map jsonb := '{}'::jsonb;
  sources_added integer := 0;
  transactions_added integer := 0;
  investments_added integer := 0;
  inserted_count integer;
begin
  if owner_id is null then
    raise exception using errcode = '28000', message = 'Authentication is required';
  end if;
  if jsonb_typeof(payload) is distinct from 'object'
    or jsonb_typeof(payload -> 'sources') is distinct from 'array'
    or jsonb_typeof(payload -> 'transactions') is distinct from 'array'
    or jsonb_typeof(payload -> 'investments') is distinct from 'array' then
    raise exception using errcode = '22023',
      message = 'Payload must contain sources, transactions and investments arrays';
  end if;

  for item in select value from jsonb_array_elements(payload -> 'sources') loop
    if jsonb_typeof(item) is distinct from 'object'
      or jsonb_typeof(item -> 'id') is distinct from 'string'
      or jsonb_typeof(item -> 'name') is distinct from 'string'
      or length(btrim(item ->> 'id')) = 0
      or length(btrim(item ->> 'name')) = 0 then
      raise exception using errcode = '22023', message = 'Every source requires a text id and name';
    end if;
    temporary_id := item ->> 'id';
    if source_map ? temporary_id then
      raise exception using errcode = '22023', message = 'Duplicate source identifier in payload';
    end if;
    actual_source_id := null;
    insert into public.finance_sources (user_id, name, color, is_reserved)
    values (owner_id, item ->> 'name', coalesce(item ->> 'color', '#22c55e'),
      coalesce((item ->> 'is_reserved')::boolean, false))
    on conflict (user_id, name) do nothing
    returning id into actual_source_id;
    if actual_source_id is not null then
      sources_added := sources_added + 1;
    else
      -- A reimport must preserve colors/reservation flags edited by the user.
      select id into actual_source_id
      from public.finance_sources
      where user_id = owner_id and name = item ->> 'name';
    end if;
    if actual_source_id is null then
      raise exception using errcode = '42501', message = 'Source could not be assigned to the current user';
    end if;
    source_map := source_map || jsonb_build_object(temporary_id, actual_source_id);
  end loop;

  for item in select value from jsonb_array_elements(payload -> 'transactions') loop
    if jsonb_typeof(item) is distinct from 'object'
      or jsonb_typeof(item -> 'source_id') is distinct from 'string'
      or jsonb_typeof(item -> 'import_key') is distinct from 'string'
      or length(btrim(item ->> 'import_key')) = 0 then
      raise exception using errcode = '22023', message = 'Every transaction requires a source_id and import_key';
    end if;
    actual_source_id := (source_map ->> (item ->> 'source_id'))::uuid;
    if actual_source_id is null then
      raise exception using errcode = '22023', message = 'Transaction references an unknown source';
    end if;
    insert into public.finance_transactions
      (user_id, source_id, description, tag, amount, occurred_on, import_key)
    values (owner_id, actual_source_id, coalesce(item ->> 'description', ''),
      coalesce(item ->> 'tag', ''), (item ->> 'amount')::numeric,
      nullif(item ->> 'occurred_on', '')::date, item ->> 'import_key')
    on conflict (user_id, import_key) do nothing;
    get diagnostics inserted_count = row_count;
    transactions_added := transactions_added + inserted_count;
  end loop;

  for item in select value from jsonb_array_elements(payload -> 'investments') loop
    if jsonb_typeof(item) is distinct from 'object'
      or jsonb_typeof(item -> 'import_key') is distinct from 'string'
      or length(btrim(item ->> 'import_key')) = 0 then
      raise exception using errcode = '22023', message = 'Every investment requires an import_key';
    end if;
    insert into public.finance_investments
      (user_id, name, investment_type, quantity, principal_amount, purchased_on,
       redeemed_on, rate_value, institution, origin_tag, dividend_per_unit,
       dividend_frequency, import_key)
    values (owner_id, item ->> 'name', item ->> 'investment_type',
      (item ->> 'quantity')::numeric, (item ->> 'principal_amount')::numeric,
      (item ->> 'purchased_on')::date, nullif(item ->> 'redeemed_on', '')::date,
      (item ->> 'rate_value')::numeric, coalesce(item ->> 'institution', ''),
      coalesce(item ->> 'origin_tag', ''), (item ->> 'dividend_per_unit')::numeric,
      coalesce(item ->> 'dividend_frequency', 'monthly'), item ->> 'import_key')
    on conflict (user_id, import_key) do nothing;
    get diagnostics inserted_count = row_count;
    investments_added := investments_added + inserted_count;
  end loop;

  return jsonb_build_object('transactions_added', transactions_added,
    'investments_added', investments_added, 'sources_added', sources_added);
end;
$import$;

revoke all on function public.finance_import_workbook(jsonb) from public, anon, authenticated;
grant execute on function public.finance_import_workbook(jsonb) to authenticated;

commit;
