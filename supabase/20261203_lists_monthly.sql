-- Incremental migration after schema.sql. No existing movement is rewritten.
-- Apply only to the explicitly selected ControleFinanceiro project.
begin;

create table public.finance_options (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  kind text not null check (kind in ('transaction_tag', 'institution', 'origin_tag')),
  name text not null check (name = btrim(name)
    and length(name) between 1 and (case when kind = 'institution' then 120 else 80 end)),
  constraint finance_options_user_kind_name_key unique (user_id, kind, name)
);

create table public.finance_monthly_expenses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  description text not null check (length(btrim(description)) > 0),
  source_id uuid not null,
  tag varchar(80) not null default '',
  amount numeric(18,2) not null check (amount > 0 and amount <> 'NaN'::numeric),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  constraint finance_monthly_expenses_id_user_key unique (id, user_id),
  constraint finance_monthly_expenses_source_owner_fkey
    foreign key (source_id, user_id) references public.finance_sources(id, user_id)
    on delete restrict
);

alter table public.finance_transactions
  add column monthly_expense_id uuid,
  add column competence_month date,
  add constraint finance_transactions_monthly_pair_check check (
    (monthly_expense_id is null and competence_month is null)
    or (monthly_expense_id is not null and competence_month is not null
      and extract(day from competence_month) = 1 and amount < 0)
  ),
  add constraint finance_transactions_monthly_owner_fkey
    foreign key (monthly_expense_id, user_id)
    references public.finance_monthly_expenses(id, user_id) on delete restrict,
  add constraint finance_transactions_user_monthly_month_key
    unique (user_id, monthly_expense_id, competence_month);

create index finance_monthly_expenses_owner_active_idx
  on public.finance_monthly_expenses (user_id, active);
create index finance_monthly_expenses_source_owner_idx
  on public.finance_monthly_expenses (source_id, user_id);
create index finance_transactions_monthly_owner_idx
  on public.finance_transactions (monthly_expense_id, user_id);

alter table public.finance_options enable row level security;
alter table public.finance_options force row level security;
alter table public.finance_monthly_expenses enable row level security;
alter table public.finance_monthly_expenses force row level security;

create policy finance_own_rows on public.finance_options for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy finance_own_rows on public.finance_monthly_expenses for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

revoke all on table public.finance_options, public.finance_monthly_expenses
  from public, anon, authenticated;
grant select, insert, update, delete on table
  public.finance_options, public.finance_monthly_expenses to authenticated;

-- Trim only the option label. Original imported text remains untouched.
insert into public.finance_options (user_id, kind, name)
select user_id, 'transaction_tag', btrim(tag)
from public.finance_transactions where length(btrim(tag)) > 0
union
select user_id, 'institution', btrim(institution)
from public.finance_investments where length(btrim(institution)) > 0
union
select user_id, 'origin_tag', btrim(origin_tag)
from public.finance_investments where length(btrim(origin_tag)) > 0
on conflict (user_id, kind, name) do nothing;

insert into public.finance_options (user_id, kind, name)
select id, 'transaction_tag', 'Gastos Mensais' from auth.users
on conflict (user_id, kind, name) do nothing;

-- Invoker triggers also cover the existing atomic workbook import RPC.
create function public.finance_capture_options()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $capture$
begin
  if tg_table_name in ('finance_transactions', 'finance_monthly_expenses') then
    if length(btrim(new.tag)) > 0 then
      insert into public.finance_options (user_id, kind, name)
      values (new.user_id, 'transaction_tag', btrim(new.tag))
      on conflict (user_id, kind, name) do nothing;
    end if;
  elsif tg_table_name = 'finance_investments' then
    if length(btrim(new.institution)) > 0 then
      insert into public.finance_options (user_id, kind, name)
      values (new.user_id, 'institution', btrim(new.institution))
      on conflict (user_id, kind, name) do nothing;
    end if;
    if length(btrim(new.origin_tag)) > 0 then
      insert into public.finance_options (user_id, kind, name)
      values (new.user_id, 'origin_tag', btrim(new.origin_tag))
      on conflict (user_id, kind, name) do nothing;
    end if;
  end if;
  return new;
end;
$capture$;

create trigger finance_transactions_capture_options
  after insert or update of tag on public.finance_transactions
  for each row execute function public.finance_capture_options();
create trigger finance_monthly_expenses_capture_options
  after insert or update of tag on public.finance_monthly_expenses
  for each row execute function public.finance_capture_options();
create trigger finance_investments_capture_options
  after insert or update of institution, origin_tag on public.finance_investments
  for each row execute function public.finance_capture_options();

create function public.finance_save_option(option_id uuid, option_kind text, option_name text)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $save$
declare
  owner_id uuid := auth.uid();
  old_option public.finance_options%rowtype;
  saved public.finance_options%rowtype;
  normalized_name text := btrim(option_name);
begin
  if owner_id is null then
    raise exception using errcode = '28000', message = 'Entre na sua conta para continuar';
  end if;
  if option_kind is null or option_kind not in ('transaction_tag', 'institution', 'origin_tag')
    or normalized_name is null or length(normalized_name) not between 1
      and (case when option_kind = 'institution' then 120 else 80 end) then
    raise exception using errcode = '22023',
      message = 'Escolha uma lista válida e um nome com 1 a '
        || (case when option_kind = 'institution' then '120' else '80' end) || ' caracteres';
  end if;
  if option_id is null then
    insert into public.finance_options (user_id, kind, name)
      values (owner_id, option_kind, normalized_name) returning * into saved;
  else
    select * into old_option from public.finance_options
      where id = option_id and user_id = owner_id for update;
    if not found or old_option.kind <> option_kind then
      raise exception using errcode = '42501', message = 'Esta opção não pertence à lista ou à sua conta';
    end if;
    update public.finance_options set name = normalized_name
      where id = old_option.id and user_id = owner_id returning * into saved;
    if old_option.name <> normalized_name then
      if option_kind = 'transaction_tag' then
        update public.finance_transactions set tag = normalized_name
          where user_id = owner_id and btrim(tag) = old_option.name;
        update public.finance_monthly_expenses set tag = normalized_name
          where user_id = owner_id and btrim(tag) = old_option.name;
      elsif option_kind = 'institution' then
        update public.finance_investments set institution = normalized_name
          where user_id = owner_id and btrim(institution) = old_option.name;
      else
        update public.finance_investments set origin_tag = normalized_name
          where user_id = owner_id and btrim(origin_tag) = old_option.name;
      end if;
    end if;
  end if;
  return to_jsonb(saved);
end;
$save$;

create function public.finance_delete_option(option_id uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $delete$
declare
  owner_id uuid := auth.uid();
  selected public.finance_options%rowtype;
  is_used boolean;
begin
  if owner_id is null then
    raise exception using errcode = '28000', message = 'Entre na sua conta para continuar';
  end if;
  select * into selected from public.finance_options
    where id = option_id and user_id = owner_id for update;
  if not found then
    raise exception using errcode = '42501', message = 'Esta opção não pertence à sua conta';
  end if;
  if selected.kind = 'transaction_tag' then
    is_used := exists (select 1 from public.finance_transactions
      where user_id = owner_id and btrim(tag) = selected.name)
      or exists (select 1 from public.finance_monthly_expenses
      where user_id = owner_id and btrim(tag) = selected.name);
  elsif selected.kind = 'institution' then
    is_used := exists (select 1 from public.finance_investments
      where user_id = owner_id and btrim(institution) = selected.name);
  else
    is_used := exists (select 1 from public.finance_investments
      where user_id = owner_id and btrim(origin_tag) = selected.name);
  end if;
  if is_used then
    raise exception using errcode = '23503', message = 'Esta opção está em uso. Renomeie ou altere os registros antes de excluir';
  end if;
  delete from public.finance_options where id = selected.id and user_id = owner_id;
end;
$delete$;

create function public.finance_pay_monthly_expense(expense_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $pay$
declare
  owner_id uuid := auth.uid();
  expense public.finance_monthly_expenses%rowtype;
  paid_date date;
  target_month date;
  movement_id uuid;
  existing_date date;
  was_paid boolean := false;
begin
  if owner_id is null then
    raise exception using errcode = '28000', message = 'Entre na sua conta para continuar';
  end if;
  -- Serializes tabs and edits of the same template. The UNIQUE key is the final
  -- safeguard, including concurrent direct inserts of a linked transaction.
  select * into expense from public.finance_monthly_expenses
    where id = expense_id and user_id = owner_id for update;
  if not found then
    raise exception using errcode = '42501', message = 'Este gasto mensal não pertence à sua conta';
  end if;
  if not expense.active then
    raise exception using errcode = '22023', message = 'Este gasto mensal está pausado';
  end if;
  paid_date := (clock_timestamp() at time zone 'America/Sao_Paulo')::date;
  target_month := date_trunc('month', paid_date)::date;
  insert into public.finance_transactions
    (user_id, source_id, description, tag, amount, occurred_on, monthly_expense_id, competence_month)
  values (owner_id, expense.source_id, expense.description, expense.tag,
    -expense.amount, paid_date, expense.id, target_month)
  on conflict (user_id, monthly_expense_id, competence_month) do nothing
  returning id into movement_id;
  if movement_id is null then
    was_paid := true;
    select id, occurred_on into movement_id, existing_date from public.finance_transactions
      where user_id = owner_id and monthly_expense_id = expense.id and competence_month = target_month;
    if movement_id is null then
      raise exception using errcode = '40001', message = 'A baixa mudou durante a operação. Tente novamente';
    end if;
    paid_date := existing_date;
  end if;
  return jsonb_build_object('transaction_id', movement_id, 'already_paid', was_paid, 'paid_on', paid_date);
end;
$pay$;

-- Trigger functions are not RPC endpoints. Triggers run under their invoker.
revoke all on function public.finance_capture_options() from public, anon, authenticated;
revoke all on function public.finance_save_option(uuid, text, text) from public, anon, authenticated;
revoke all on function public.finance_delete_option(uuid) from public, anon, authenticated;
revoke all on function public.finance_pay_monthly_expense(uuid) from public, anon, authenticated;
grant execute on function public.finance_save_option(uuid, text, text),
  public.finance_delete_option(uuid), public.finance_pay_monthly_expense(uuid) to authenticated;

commit;
