-- GASTOS (tipo Splitwise): grupos/viajes, gastos divididos y pagos. Montos en centavos.
-- Cada grupo lo ven y editan solo sus integrantes. Todo se escribe por funciones que validan que las cuentas cierren.
create table if not exists public.split_groups (
  id         int generated always as identity primary key,
  name       text not null check (length(trim(name)) between 1 and 60),
  currency   text not null default 'ARS' check (currency in ('ARS','USD','BRL','EUR','UYU','CLP')),
  archived   boolean not null default false,
  created_by int not null references public.members(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.split_group_members (
  group_id  int not null references public.split_groups(id) on delete cascade,
  member_id int not null references public.members(id),
  primary key (group_id, member_id)
);
create index if not exists split_gm_member_idx on public.split_group_members (member_id);
create table if not exists public.split_expenses (
  id          int generated always as identity primary key,
  group_id    int not null references public.split_groups(id) on delete cascade,
  kind        text not null default 'expense' check (kind in ('expense','payment')),
  description text not null check (length(trim(description)) between 1 and 80),
  cents       bigint not null check (cents > 0 and cents <= 10000000000000),
  currency    text not null check (currency in ('ARS','USD','BRL','EUR','UYU','CLP')),
  paid_by     int not null references public.members(id),
  spent_on    date not null,
  mode        text not null default 'equal' check (mode in ('equal','exact','percent','shares')),
  created_by  int not null references public.members(id),
  updated_by  int not null references public.members(id),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  deleted_at  timestamptz
);
create index if not exists split_exp_group_idx on public.split_expenses (group_id, spent_on desc);
create table if not exists public.split_shares (
  expense_id int not null references public.split_expenses(id) on delete cascade,
  member_id  int not null references public.members(id),
  cents      bigint not null check (cents >= 0),
  weight     numeric,                                   -- lo que se cargó en modo % o partes
  primary key (expense_id, member_id)
);

create or replace function public.in_split_group(p_group int) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from split_group_members g join profiles p on p.member_id = g.member_id
                 where g.group_id = p_group and p.user_id = auth.uid());
$$;
create or replace function public.in_split_expense(p_expense int) returns boolean
language sql stable security definer set search_path = public as $$
  select public.in_split_group((select group_id from split_expenses where id = p_expense));
$$;

alter table public.split_groups enable row level security;
alter table public.split_group_members enable row level security;
alter table public.split_expenses enable row level security;
alter table public.split_shares enable row level security;
revoke all on public.split_groups, public.split_group_members, public.split_expenses, public.split_shares from anon, authenticated;
grant select on public.split_groups, public.split_group_members, public.split_expenses, public.split_shares to authenticated;
drop policy if exists split_groups_read on public.split_groups;
create policy split_groups_read on public.split_groups for select to authenticated using (public.in_split_group(id));
drop policy if exists split_gm_read on public.split_group_members;
create policy split_gm_read on public.split_group_members for select to authenticated using (public.in_split_group(group_id));
drop policy if exists split_exp_read on public.split_expenses;
create policy split_exp_read on public.split_expenses for select to authenticated using (public.in_split_group(group_id));
drop policy if exists split_shares_read on public.split_shares;
create policy split_shares_read on public.split_shares for select to authenticated using (public.in_split_expense(expense_id));

create or replace function public.split_save_group(p_id int, p_name text, p_currency text, p_members int[], p_archived boolean default false)
returns int language plpgsql security definer set search_path = public as $$
declare v_me int; v_id int := p_id; v_ids int[];
begin
  select member_id into v_me from profiles where user_id = auth.uid();
  if v_me is null then raise exception 'Tu cuenta no está vinculada' using errcode = '42501'; end if;
  select array_agg(distinct x) into v_ids from unnest(p_members) x;
  if coalesce(cardinality(v_ids), 0) < 2 then raise exception 'El grupo necesita al menos 2 personas'; end if;
  if (select count(*) from members where id = any (v_ids)) <> cardinality(v_ids) then raise exception 'Hay alguien que no existe'; end if;
  if v_id is null then
    if not v_me = any (v_ids) then raise exception 'Tenés que estar en el grupo'; end if;
    insert into split_groups (name, currency, created_by) values (trim(p_name), p_currency, v_me) returning id into v_id;
  else
    if not in_split_group(v_id) then raise exception 'No estás en ese grupo' using errcode = '42501'; end if;
    perform 1 from split_groups where id = v_id for update;
    if exists (select 1 from split_expenses e left join split_shares s on s.expense_id = e.id
               where e.group_id = v_id and e.deleted_at is null and (not e.paid_by = any (v_ids) or not s.member_id = any (v_ids))) then
      raise exception 'No podés sacar a alguien que tiene gastos en el grupo'; end if;
    delete from split_group_members where group_id = v_id and not member_id = any (v_ids);
  end if;
  insert into split_group_members (group_id, member_id) select v_id, x from unnest(v_ids) x on conflict do nothing;
  update split_groups set name = trim(p_name), currency = p_currency, archived = p_archived, updated_at = now() where id = v_id;
  return v_id;
end $$;

-- p_shares: [{"m": member_id, "c": centavos, "w": peso o null}, ...]
create or replace function public.split_save_expense(p_id int, p_group int, p_kind text, p_description text, p_cents bigint,
  p_currency text, p_paid_by int, p_spent_on date, p_mode text, p_shares jsonb)
returns int language plpgsql security definer set search_path = public as $$
declare v_me int; v_id int := p_id;
begin
  select member_id into v_me from profiles where user_id = auth.uid();
  if v_me is null or not in_split_group(p_group) then raise exception 'No estás en ese grupo' using errcode = '42501'; end if;
  perform 1 from split_groups where id = p_group for update;  -- que nadie saque a un integrante mientras se guarda
  if not exists (select 1 from split_group_members where group_id = p_group and member_id = p_paid_by) then raise exception 'El que pagó no está en el grupo'; end if;
  if exists (select 1 from jsonb_array_elements(p_shares) x where not exists
      (select 1 from split_group_members where group_id = p_group and member_id = (x->>'m')::int)) then raise exception 'Hay alguien que no está en el grupo'; end if;
  if coalesce((select sum((x->>'c')::bigint) from jsonb_array_elements(p_shares) x), 0) <> p_cents then raise exception 'Las partes no suman el total'; end if;
  if p_kind = 'payment' and (jsonb_array_length(p_shares) <> 1 or (p_shares->0->>'m')::int = p_paid_by) then raise exception 'El pago tiene que ser de una persona a otra'; end if;
  if v_id is null then
    insert into split_expenses (group_id, kind, description, cents, currency, paid_by, spent_on, mode, created_by, updated_by)
    values (p_group, p_kind, trim(p_description), p_cents, p_currency, p_paid_by, p_spent_on, p_mode, v_me, v_me) returning id into v_id;
  else
    update split_expenses set description = trim(p_description), cents = p_cents, currency = p_currency, paid_by = p_paid_by,
      spent_on = p_spent_on, mode = p_mode, updated_by = v_me, updated_at = now()
    where id = v_id and group_id = p_group and kind = p_kind and deleted_at is null;
    if not found then raise exception 'Ese gasto ya no existe'; end if;
    delete from split_shares where expense_id = v_id;
  end if;
  insert into split_shares (expense_id, member_id, cents, weight)
  select v_id, (x->>'m')::int, (x->>'c')::bigint, (x->>'w')::numeric from jsonb_array_elements(p_shares) x;
  return v_id;
end $$;

create or replace function public.split_delete_expense(p_id int)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not coalesce(in_split_expense(p_id), false) then raise exception 'No estás en ese grupo' using errcode = '42501'; end if;
  update split_expenses set deleted_at = now(), updated_at = now(), updated_by = (select member_id from profiles where user_id = auth.uid())
  where id = p_id and deleted_at is null;
end $$;

revoke all on function public.in_split_group(int), public.in_split_expense(int), public.split_save_group(int, text, text, int[], boolean),
  public.split_save_expense(int, int, text, text, bigint, text, int, date, text, jsonb), public.split_delete_expense(int) from public, anon;
grant execute on function public.in_split_group(int), public.in_split_expense(int), public.split_save_group(int, text, text, int[], boolean),
  public.split_save_expense(int, int, text, text, bigint, text, int, date, text, jsonb), public.split_delete_expense(int) to authenticated;

do $$ declare t text; begin
  foreach t in array array['split_groups', 'split_expenses'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
