-- =====================================================================
--  LBDP AWARDS — esquema de base de datos para Supabase
--  Crea tablas, seguridad, funciones e histórico 2021–2025.
--  Se puede volver a correr sin romper nada (es idempotente).
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------
-- 1. TABLAS
-- ---------------------------------------------------------------------

-- Integrantes del grupo. Todos votan y pueden ser votados.
-- active = false: ya no está en el grupo (queda en el histórico).
create table if not exists public.members (
  id          serial primary key,
  name        text not null unique,
  aka         text,                               -- otros nombres (ej. "Martiniano · Coba")
  active      boolean not null default true,
  nominable   boolean not null default true,
  created_at  timestamptz not null default now()
);

-- Cuenta de login -> integrante (una cuenta por integrante).
create table if not exists public.profiles (
  user_id     uuid primary key references auth.users(id) on delete cascade,
  username    text not null unique,
  member_id   int  not null unique references public.members(id),
  is_admin    boolean not null default false,
  created_at  timestamptz not null default now()
);

-- Configuración general (una sola fila).
create table if not exists public.app_settings (
  id                int primary key default 1 check (id = 1),
  group_code        text not null,                -- código que piden al registrarse
  admin_member_ids  int[] not null default '{}'   -- quién es admin al registrarse
);

create table if not exists public.categories (
  id          serial primary key,
  name        text not null unique,
  description text,
  sort_order  int not null default 100
);

create table if not exists public.editions (
  year               int primary key,
  venue              text,
  voting_open        boolean not null default false,
  voting_closes_at   timestamptz,
  results_published  boolean not null default false
);

create table if not exists public.edition_categories (
  year         int not null references public.editions(year) on delete cascade,
  category_id  int not null references public.categories(id) on delete cascade,
  votable      boolean not null default true,
  primary key (year, category_id)
);

-- Presentadores de cada año (por integrante): los únicos que ven resultados en vivo.
create table if not exists public.presenters (
  year       int not null references public.editions(year) on delete cascade,
  member_id  int not null references public.members(id) on delete cascade,
  primary key (year, member_id)
);

create table if not exists public.votes (
  year         int  not null,
  category_id  int  not null,
  voter_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  nominee_id   int  not null references public.members(id),
  updated_at   timestamptz not null default now(),
  primary key (year, category_id, voter_id),
  foreign key (year, category_id) references public.edition_categories(year, category_id) on delete cascade
);

create table if not exists public.winners (
  year         int not null,
  category_id  int not null,
  member_id    int not null references public.members(id),
  primary key (year, category_id, member_id),
  foreign key (year, category_id) references public.edition_categories(year, category_id) on delete cascade
);

-- ---------------------------------------------------------------------
-- 2. FUNCIONES AUXILIARES
-- ---------------------------------------------------------------------
create or replace function public.has_profile()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where user_id = auth.uid());
$$;

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where user_id = auth.uid() and is_admin);
$$;

create or replace function public.is_presenter(p_year int)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from presenters pr join profiles p on p.member_id = pr.member_id
    where pr.year = p_year and p.user_id = auth.uid());
$$;

create or replace function public.voting_is_open(p_year int)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from editions
    where year = p_year and voting_open and not results_published
      and (voting_closes_at is null or now() < voting_closes_at));
$$;

create or replace function public.can_vote(p_year int, p_category int, p_nominee int)
returns boolean language sql stable security definer set search_path = public as $$
  select public.voting_is_open(p_year)
     and public.has_profile()
     and exists (select 1 from edition_categories
                 where year = p_year and category_id = p_category and votable)
     and exists (select 1 from members where id = p_nominee and active and nominable);
$$;

create or replace function public.touch_vote()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  new.voter_id   := auth.uid();
  return new;
end $$;

drop trigger if exists trg_touch_vote on public.votes;
create trigger trg_touch_vote before insert or update on public.votes
for each row execute function public.touch_vote();

-- ---------------------------------------------------------------------
-- 3. SEGURIDAD (Row Level Security): sin cuenta vinculada no se ve nada
-- ---------------------------------------------------------------------
alter table public.members            enable row level security;
alter table public.profiles           enable row level security;
alter table public.app_settings       enable row level security;
alter table public.categories         enable row level security;
alter table public.editions           enable row level security;
alter table public.edition_categories enable row level security;
alter table public.presenters         enable row level security;
alter table public.votes              enable row level security;
alter table public.winners            enable row level security;

do $$
declare t text;
begin
  foreach t in array array['members','categories','editions','edition_categories','presenters','winners'] loop
    execute format('drop policy if exists %I on public.%I', t||'_read', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.has_profile())', t||'_read', t);
    execute format('drop policy if exists %I on public.%I', t||'_admin', t);
    execute format('create policy %I on public.%I for all to authenticated using (public.is_admin()) with check (public.is_admin())', t||'_admin', t);
  end loop;
end $$;

-- Ganadores: además, los presentadores de ese año pueden cargarlos
drop policy if exists winners_presenter on public.winners;
create policy winners_presenter on public.winners for all to authenticated
  using (public.is_presenter(year)) with check (public.is_presenter(year));

-- Perfiles: cada uno ve el suyo; el admin ve y edita todos
drop policy if exists profiles_read on public.profiles;
create policy profiles_read on public.profiles for select to authenticated
  using (user_id = auth.uid() or public.is_admin());
drop policy if exists profiles_admin on public.profiles;
create policy profiles_admin on public.profiles for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- Configuración: solo admin
drop policy if exists settings_admin on public.app_settings;
create policy settings_admin on public.app_settings for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- Votos: SOLO el propio votante los ve y edita, y solo con la votación abierta
drop policy if exists votes_select_own on public.votes;
create policy votes_select_own on public.votes for select to authenticated
  using (voter_id = auth.uid());
drop policy if exists votes_insert_own on public.votes;
create policy votes_insert_own on public.votes for insert to authenticated
  with check (voter_id = auth.uid() and public.can_vote(year, category_id, nominee_id));
drop policy if exists votes_update_own on public.votes;
create policy votes_update_own on public.votes for update to authenticated
  using (voter_id = auth.uid() and public.voting_is_open(year))
  with check (voter_id = auth.uid() and public.can_vote(year, category_id, nominee_id));
drop policy if exists votes_delete_own on public.votes;
create policy votes_delete_own on public.votes for delete to authenticated
  using (voter_id = auth.uid() and public.voting_is_open(year));

-- ---------------------------------------------------------------------
-- 4. REGISTRO: elegir "quién sos" con el código del grupo
-- ---------------------------------------------------------------------

-- Integrantes que todavía no tienen cuenta (solo con el código correcto)
create or replace function public.unclaimed_members(p_code text)
returns table (id int, name text, aka text)
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Iniciá sesión' using errcode = '42501'; end if;
  if not exists (select 1 from app_settings where lower(group_code) = lower(trim(p_code))) then
    raise exception 'Código del grupo incorrecto' using errcode = '42501';
  end if;
  return query
    select m.id, m.name, m.aka from members m
    where m.active and not exists (select 1 from profiles p where p.member_id = m.id)
    order by m.name;
end $$;

-- Vincula la cuenta logueada con un integrante
create or replace function public.claim_member(p_member int, p_code text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_username text;
begin
  if auth.uid() is null then raise exception 'Iniciá sesión' using errcode = '42501'; end if;
  if exists (select 1 from profiles where user_id = auth.uid()) then
    raise exception 'Tu cuenta ya está vinculada';
  end if;
  if not exists (select 1 from app_settings where lower(group_code) = lower(trim(p_code))) then
    raise exception 'Código del grupo incorrecto' using errcode = '42501';
  end if;
  if not exists (select 1 from members where id = p_member and active) then
    raise exception 'Integrante inválido';
  end if;
  if exists (select 1 from profiles where member_id = p_member) then
    raise exception 'Ese integrante ya tiene cuenta. Si sos vos, avisale al admin.';
  end if;
  select split_part(email, '@', 1) into v_username from auth.users where id = auth.uid();
  insert into profiles (user_id, username, member_id, is_admin)
  values (auth.uid(), v_username, p_member,
          p_member = any (coalesce((select admin_member_ids from app_settings where id = 1), '{}')));
end $$;

-- Admin: resetear la contraseña de alguien que se la olvidó
create or replace function public.admin_reset_password(p_user uuid, p_password text)
returns void language plpgsql security definer set search_path = public, extensions as $$
begin
  if not public.is_admin() then raise exception 'No autorizado' using errcode = '42501'; end if;
  if length(p_password) < 6 then raise exception 'Mínimo 6 caracteres'; end if;
  update auth.users
     set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')),
         updated_at = now()
   where id = p_user;
end $$;

-- ---------------------------------------------------------------------
-- 5. RESULTADOS
-- ---------------------------------------------------------------------
create or replace function public.get_results(p_year int)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare res jsonb;
begin
  if not (public.is_presenter(p_year)
          or (public.has_profile() and exists (select 1 from editions where year = p_year and results_published))) then
    raise exception 'Solo los presentadores de % pueden ver los resultados', p_year using errcode = '42501';
  end if;
  select jsonb_build_object(
    'voters',     (select count(distinct voter_id) from votes where year = p_year),
    'eligible',   (select count(*) from members where active),
    'registered', (select count(*) from profiles p join members m on m.id = p.member_id where m.active),
    'counts', coalesce((
       select jsonb_agg(jsonb_build_object('category_id', category_id, 'member_id', nominee_id, 'votes', n))
       from (select category_id, nominee_id, count(*) n from votes
             where year = p_year group by category_id, nominee_id) t), '[]'::jsonb)
  ) into res;
  return res;
end $$;

create or replace function public.publish_results(p_year int)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not (public.is_presenter(p_year) or public.is_admin()) then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  delete from winners w using edition_categories ec
  where w.year = p_year and ec.year = w.year and ec.category_id = w.category_id and ec.votable;
  insert into winners (year, category_id, member_id)
  select year, category_id, nominee_id from (
    select year, category_id, nominee_id,
           rank() over (partition by category_id order by count(*) desc) rk
    from votes where year = p_year group by year, category_id, nominee_id) t
  where rk = 1;
  update editions set results_published = true, voting_open = false where year = p_year;
end $$;

create or replace function public.unpublish_results(p_year int)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not (public.is_presenter(p_year) or public.is_admin()) then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  update editions set results_published = false where year = p_year;
end $$;

revoke execute on function public.has_profile(), public.is_admin(), public.is_presenter(int),
  public.voting_is_open(int), public.can_vote(int, int, int) from public, anon;
grant execute on function public.has_profile(), public.is_admin(), public.is_presenter(int),
  public.voting_is_open(int), public.can_vote(int, int, int) to authenticated;

revoke all on function public.get_results(int), public.publish_results(int), public.unpublish_results(int),
  public.unclaimed_members(text), public.claim_member(int, text), public.admin_reset_password(uuid, text)
  from public, anon;
grant execute on function public.get_results(int), public.publish_results(int), public.unpublish_results(int),
  public.unclaimed_members(text), public.claim_member(int, text), public.admin_reset_password(uuid, text)
  to authenticated;

-- ---------------------------------------------------------------------
-- 6. TIEMPO REAL ('votes' no se publica a propósito)
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['editions','edition_categories','winners','members','categories','presenters'] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null;
    end;
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 7. DATOS: integrantes, premios e histórico 2021–2025
-- ---------------------------------------------------------------------
insert into public.members (name, aka, active, nominable) values
  ('Alejo', null, true, true), ('Aleman', 'Francisco', true, true),
  ('Bauti Reyes', null, true, true), ('Bauti Serrano', null, true, true),
  ('Chino', null, true, true), ('Cobayo', 'Martiniano · Coba', true, true),
  ('Colo', null, true, true), ('Fede', 'Alonso', true, true),
  ('Gabi', null, true, true), ('Juani', null, true, true),
  ('Machi', null, true, true), ('Marcos', null, true, true),
  ('Mateo', null, true, true), ('Nacho', 'Nachito', true, true),
  ('Paipe', null, true, true), ('Waton', null, true, true),
  ('Peño', null, true, true),
  ('Mati De Salas', null, false, false)      -- ya no está en el grupo
on conflict (name) do nothing;

insert into public.app_settings (id, group_code, admin_member_ids)
select 1, 'LBDP2026', array[(select id from public.members where name = 'Aleman')]
on conflict (id) do nothing;

insert into public.categories (name, description, sort_order) values
  ('Rata', null, 1), ('Pollera', null, 2), ('Papelonero', null, 3),
  ('Leches', null, 4), ('Warro', null, 5), ('Fantasma', null, 6),
  ('EVDA', 'El Vago Del Año', 7), ('Decepción', null, 8), ('Revelación', null, 9),
  ('Petardo de Oro', null, 10), ('Copa Andy Perez', null, 11)
on conflict (name) do nothing;

insert into public.editions (year, venue, voting_open, results_published) values
  (2021, 'Paipe', false, true), (2022, 'Peños', false, true),
  (2023, 'Alejo', false, true), (2024, 'MDP', false, true),
  (2025, 'Paipe', false, true), (2026, null, false, false)
on conflict (year) do nothing;

insert into public.edition_categories (year, category_id, votable)
select e.year, c.id, c.name not in ('Petardo de Oro', 'Copa Andy Perez')
from public.editions e cross join public.categories c
on conflict do nothing;

insert into public.presenters (year, member_id)
select 2026, id from public.members where name in ('Aleman', 'Cobayo')
on conflict do nothing;

insert into public.winners (year, category_id, member_id)
select w.year, c.id, m.id
from (values
  (2021,'Rata','Nacho'), (2021,'EVDA','Paipe'),
  (2021,'Petardo de Oro','Fede'), (2021,'Petardo de Oro','Cobayo'),
  (2021,'Copa Andy Perez','Bauti Serrano'), (2021,'Copa Andy Perez','Cobayo'),

  (2022,'Rata','Cobayo'), (2022,'Pollera','Marcos'), (2022,'Papelonero','Aleman'), (2022,'Leches','Colo'),
  (2022,'Warro','Nacho'), (2022,'Fantasma','Alejo'), (2022,'EVDA','Bauti Serrano'),
  (2022,'Decepción','Bauti Reyes'), (2022,'Revelación','Aleman'),
  (2022,'Petardo de Oro','Fede'),
  (2022,'Copa Andy Perez','Aleman'), (2022,'Copa Andy Perez','Cobayo'),

  (2023,'Rata','Nacho'), (2023,'Pollera','Marcos'), (2023,'Papelonero','Chino'),
  (2023,'Leches','Aleman'), (2023,'Warro','Nacho'), (2023,'Fantasma','Mati De Salas'),
  (2023,'EVDA','Nacho'), (2023,'Decepción','Aleman'),
  (2023,'Revelación','Juani'), (2023,'Revelación','Machi'),
  (2023,'Petardo de Oro','Nacho'),
  (2023,'Copa Andy Perez','Nacho'), (2023,'Copa Andy Perez','Juani'),

  (2024,'Rata','Bauti Reyes'), (2024,'Pollera','Paipe'), (2024,'Papelonero','Chino'),
  (2024,'Leches','Bauti Reyes'), (2024,'Warro','Bauti Serrano'), (2024,'Fantasma','Alejo'),
  (2024,'EVDA','Juani'), (2024,'EVDA','Colo'), (2024,'Decepción','Paipe'),
  (2024,'Revelación','Mateo'), (2024,'Petardo de Oro','Bauti Serrano'),
  (2024,'Copa Andy Perez','Mateo'), (2024,'Copa Andy Perez','Paipe'),

  (2025,'Rata','Nacho'), (2025,'Pollera','Chino'),
  (2025,'Papelonero','Nacho'), (2025,'Papelonero','Aleman'),
  (2025,'Leches','Bauti Reyes'), (2025,'Warro','Bauti Serrano'), (2025,'Fantasma','Chino'),
  (2025,'EVDA','Bauti Serrano'), (2025,'Decepción','Chino'), (2025,'Revelación','Waton'),
  (2025,'Petardo de Oro','Mateo'), (2025,'Petardo de Oro','Fede'),
  (2025,'Copa Andy Perez','Fede'), (2025,'Copa Andy Perez','Paipe')
) as w(year, category, member)
join public.categories c on c.name = w.category
join public.members m on m.name = w.member
on conflict do nothing;
