-- =====================================================================
--  LBDP DAY — Torneo de beer pong + MVP (vasos embocados por jugador)
--  Idempotente: se puede volver a correr.
-- =====================================================================

-- Partidos del torneo. team_a / team_b = ids de integrantes (vacío hasta que se define).
create table if not exists public.bp_matches (
  id          serial primary key,
  year        int  not null references public.editions(year) on delete cascade,
  sort_order  int  not null,
  stage       text not null,                 -- 'Grupo A', 'Grupo B', 'Repechaje', 'Semi 1', 'Semi 2', 'Final'
  starts_at   text,                          -- hora estimada, ej. '15:30'
  label_a     text,                          -- ej. 'A1' o 'Peor 2°' (mientras no hay equipo)
  label_b     text,
  team_a      int[] not null default '{}',
  team_b      int[] not null default '{}',
  winner      text check (winner in ('a', 'b')),
  unique (year, sort_order)
);

-- Vasos embocados por jugador en cada partido (suma para el MVP).
create table if not exists public.bp_shots (
  match_id   int not null references public.bp_matches(id) on delete cascade,
  member_id  int not null references public.members(id),
  cups       int not null default 0 check (cups >= 0 and cups <= 20),
  updated_at timestamptz not null default now(),
  primary key (match_id, member_id)
);

-- Quiénes pueden cargar vasos además del admin y los presentadores (ej. el comodín).
create table if not exists public.bp_scorers (
  year       int not null references public.editions(year) on delete cascade,
  member_id  int not null references public.members(id) on delete cascade,
  primary key (year, member_id)
);

create or replace function public.bp_can_score(p_year int)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_admin() or public.is_presenter(p_year) or exists (
    select 1 from bp_scorers s join profiles p on p.member_id = s.member_id
    where s.year = p_year and p.user_id = auth.uid());
$$;

create or replace function public.bp_match_year(p_match int)
returns int language sql stable security definer set search_path = public as $$
  select year from bp_matches where id = p_match;
$$;

revoke execute on function public.bp_can_score(int), public.bp_match_year(int) from public, anon;
grant execute on function public.bp_can_score(int), public.bp_match_year(int) to authenticated;

alter table public.bp_matches enable row level security;
alter table public.bp_shots   enable row level security;
alter table public.bp_scorers enable row level security;

-- Todos los del grupo ven; cargan admin, presentadores y anotadores.
drop policy if exists bp_matches_read on public.bp_matches;
create policy bp_matches_read on public.bp_matches for select to authenticated using (public.has_profile());
drop policy if exists bp_matches_write on public.bp_matches;
create policy bp_matches_write on public.bp_matches for update to authenticated
  using (public.bp_can_score(year)) with check (public.bp_can_score(year));
drop policy if exists bp_matches_admin on public.bp_matches;
create policy bp_matches_admin on public.bp_matches for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists bp_shots_read on public.bp_shots;
create policy bp_shots_read on public.bp_shots for select to authenticated using (public.has_profile());
drop policy if exists bp_shots_write on public.bp_shots;
create policy bp_shots_write on public.bp_shots for all to authenticated
  using (public.bp_can_score(public.bp_match_year(match_id)))
  with check (public.bp_can_score(public.bp_match_year(match_id)));

drop policy if exists bp_scorers_read on public.bp_scorers;
create policy bp_scorers_read on public.bp_scorers for select to authenticated using (public.has_profile());
drop policy if exists bp_scorers_admin on public.bp_scorers;
create policy bp_scorers_admin on public.bp_scorers for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

do $$
declare t text;
begin
  foreach t in array array['bp_matches','bp_shots','bp_scorers'] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null;
    end;
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- Fixture LBDP Day 2026 (19/12). Comodín: Alejo (anota los vasos).
-- ---------------------------------------------------------------------
insert into public.bp_matches (year, sort_order, stage, starts_at, label_a, label_b, team_a, team_b) values
  (2026, 1, 'Grupo A', '15:30', 'A1', 'A2', array(select id from public.members where name in ('Gabi','Paipe') order by id),   array(select id from public.members where name in ('Fede','Peño') order by id)),
  (2026, 2, 'Grupo B', '15:42', 'B1', 'B2', array(select id from public.members where name in ('Marcos','Chino') order by id), array(select id from public.members where name in ('Aleman','Colo') order by id)),
  (2026, 3, 'Grupo A', '15:54', 'A1', 'A3', array(select id from public.members where name in ('Gabi','Paipe') order by id),   array(select id from public.members where name in ('Waton','Cobayo') order by id)),
  (2026, 4, 'Grupo B', '16:06', 'B1', 'B3', array(select id from public.members where name in ('Marcos','Chino') order by id), array(select id from public.members where name in ('Juani','Mateo') order by id)),
  (2026, 5, 'Grupo A', '16:18', 'A2', 'A3', array(select id from public.members where name in ('Fede','Peño') order by id),    array(select id from public.members where name in ('Waton','Cobayo') order by id)),
  (2026, 6, 'Grupo B', '16:30', 'B2', 'B3', array(select id from public.members where name in ('Aleman','Colo') order by id),  array(select id from public.members where name in ('Juani','Mateo') order by id)),
  (2026, 7, 'Repechaje', '16:42', 'Peor 2°', 'Comodín + elegido', '{}', '{}'),
  (2026, 8, 'Semi 1', '16:54', 'Mejor 1°', 'Gan. repechaje', '{}', '{}'),
  (2026, 9, 'Semi 2', '17:06', 'Otro 1°', 'Mejor 2°', '{}', '{}'),
  (2026, 10, 'Final', '17:18', 'Gan. Semi 1', 'Gan. Semi 2', '{}', '{}')
on conflict (year, sort_order) do nothing;

insert into public.bp_scorers (year, member_id)
select 2026, id from public.members where name = 'Alejo'
on conflict do nothing;

-- ---------------------------------------------------------------------
-- Comodín del torneo y compañero que elige para el repechaje (llave automática)
-- ---------------------------------------------------------------------
create table if not exists public.bp_config (
  year        int primary key references public.editions(year) on delete cascade,
  comodin_id  int references public.members(id),
  partner_id  int references public.members(id)
);
alter table public.bp_config enable row level security;
drop policy if exists bp_config_read on public.bp_config;
create policy bp_config_read on public.bp_config for select to authenticated using (public.has_profile());
drop policy if exists bp_config_write on public.bp_config;
create policy bp_config_write on public.bp_config for update to authenticated
  using (public.bp_can_score(year)) with check (public.bp_can_score(year));
drop policy if exists bp_config_admin on public.bp_config;
create policy bp_config_admin on public.bp_config for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
do $$ begin
  alter publication supabase_realtime add table public.bp_config;
exception when duplicate_object then null; end $$;
insert into public.bp_config (year, comodin_id)
select 2026, id from public.members where name = 'Alejo'
on conflict (year) do nothing;
update public.bp_matches set label_b = 'Comodín + compañero' where year = 2026 and stage = 'Repechaje';

-- ---------------------------------------------------------------------
-- Torneo oculto hasta que el admin lo habilita (Admin → Ediciones)
-- ---------------------------------------------------------------------
alter table public.editions add column if not exists bp_open boolean not null default false;
