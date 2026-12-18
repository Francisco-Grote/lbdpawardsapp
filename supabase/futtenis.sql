-- =====================================================================
--  LBDP DAY — Torneo de fútbol tenis (parejas, puntos, llave automática)
--  Idempotente. Requiere beerpong.sql (usa bp_can_score: cargan los mismos anotadores).
-- =====================================================================
create table if not exists public.ft_matches (
  id          serial primary key,
  year        int  not null references public.editions(year) on delete cascade,
  sort_order  int  not null,
  stage       text not null,
  starts_at   text,
  label_a     text,
  label_b     text,
  team_a      int[] not null default '{}',
  team_b      int[] not null default '{}',
  score_a     int  not null default 0 check (score_a between 0 and 99),
  score_b     int  not null default 0 check (score_b between 0 and 99),
  winner      text check (winner in ('a', 'b')),
  unique (year, sort_order)
);
create table if not exists public.ft_config (
  year        int primary key references public.editions(year) on delete cascade,
  comodin_id  int references public.members(id),
  partner_id  int references public.members(id)
);
create index if not exists ft_config_comodin_idx on public.ft_config (comodin_id);
create index if not exists ft_config_partner_idx on public.ft_config (partner_id);
alter table public.editions add column if not exists ft_open boolean not null default false;

alter table public.ft_matches enable row level security;
alter table public.ft_config  enable row level security;
drop policy if exists ft_matches_read on public.ft_matches;
create policy ft_matches_read on public.ft_matches for select to authenticated using (public.has_profile());
drop policy if exists ft_matches_write on public.ft_matches;
create policy ft_matches_write on public.ft_matches for update to authenticated
  using (public.bp_can_score(year)) with check (public.bp_can_score(year));
drop policy if exists ft_config_read on public.ft_config;
create policy ft_config_read on public.ft_config for select to authenticated using (public.has_profile());
drop policy if exists ft_config_write on public.ft_config;
create policy ft_config_write on public.ft_config for update to authenticated
  using (public.bp_can_score(year)) with check (public.bp_can_score(year));

-- Suma o resta un punto en la base: si dos anotan a la vez, no se pisan.
create or replace function public.ft_point(p_match int, p_side text, p_delta int)
returns void language plpgsql security invoker set search_path = public as $$
begin
  if p_side not in ('a', 'b') or p_delta not in (-1, 1) then raise exception 'Punto inválido'; end if;
  update ft_matches set
    score_a = case when p_side = 'a' then greatest(0, score_a + p_delta) else score_a end,
    score_b = case when p_side = 'b' then greatest(0, score_b + p_delta) else score_b end
  where id = p_match and winner is null;
  if not found then raise exception 'El partido ya terminó o no podés anotar'; end if;
end $$;
revoke execute on function public.ft_point(int, text, int) from public, anon;
grant execute on function public.ft_point(int, text, int) to authenticated;

do $$
declare t text;
begin
  foreach t in array array['ft_matches', 'ft_config'] loop
    begin execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null; end;
  end loop;
end $$;

-- Fixture 2026 (19/12). Marcos y Colo no juegan fútbol tenis (sí beer pong).
-- 5 parejas: Grupo A de 3 y Grupo B de 2 (ida y vuelta). Comodín: Gabi, elige compañero
-- entre los del 3° del Grupo A y juega el repechaje contra el peor 2°.
with p(label, n1, n2) as (values
  ('A1', 'Waton', 'Alejo'), ('A2', 'Cobayo', 'Juani'), ('A3', 'Mateo', 'Peño'),
  ('B1', 'Fede', 'Chino'), ('B2', 'Aleman', 'Paipe')),
t as (select label, array[(select id from public.members where name = n1), (select id from public.members where name = n2)] ids from p),
f(n, stage, hora, a, b) as (values
  (1, 'Grupo A', '15:30', 'A1', 'A2'), (2, 'Grupo B', '15:39', 'B1', 'B2'),
  (3, 'Grupo A', '15:48', 'A1', 'A3'), (4, 'Grupo B', '15:57', 'B2', 'B1'),
  (5, 'Grupo A', '16:06', 'A2', 'A3'),
  (6, 'Repechaje', '16:15', 'Peor 2°', 'Comodín + elegido'),
  (7, 'Semi 1', '16:24', 'Mejor 1°', 'Gan. Repechaje'),
  (8, 'Semi 2', '16:33', 'Otro 1°', 'Mejor 2°'),
  (9, 'Final', '16:42', 'Gan. Semi 1', 'Gan. Semi 2'))
insert into public.ft_matches (year, sort_order, stage, starts_at, label_a, label_b, team_a, team_b)
select 2026, n, stage, hora, a, b,
  coalesce((select ids from t where label = a), '{}'), coalesce((select ids from t where label = b), '{}')
from f on conflict (year, sort_order) do nothing;
insert into public.ft_config (year, comodin_id)
select 2026, id from public.members where name = 'Gabi' on conflict (year) do nothing;
