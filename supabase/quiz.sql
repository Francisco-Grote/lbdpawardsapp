-- =====================================================================
--  LBDP QUIZ — preguntas en vivo, por tiempo, con puntaje y tablero
--  Idempotente: se puede volver a correr.
--  OJO: el repo es público. Las preguntas NO van acá: se cargan desde Admin → Quiz.
-- =====================================================================

-- Una partida por año. Mientras unlocked = false solo la ve el admin.
create table if not exists public.quiz_game (
  year       int primary key references public.editions(year) on delete cascade,
  unlocked   boolean not null default false,
  phase      text not null default 'lobby' check (phase in ('lobby', 'question', 'reveal', 'board', 'final')),
  q_id       int,
  starts_at  timestamptz,   -- cuándo se habilitan las respuestas (después del "preparate")
  ends_at    timestamptz,
  phase_at   timestamptz not null default now()
);

create table if not exists public.quiz_questions (
  id          serial primary key,
  year        int  not null references public.editions(year) on delete cascade,
  sort_order  int  not null default 100,
  question    text not null check (length(trim(question)) > 0),
  options     text[] not null check (cardinality(options) between 2 and 4),
  correct     int  not null check (correct >= 0),
  seconds     int  not null default 20 check (seconds between 5 and 120),
  points      int  not null default 1000 check (points between 0 and 5000),
  check (correct < cardinality(options))
);

-- Foto opcional (data URL, ya achicada por la app). Solo la lee el admin: se ve en la pantalla proyectada.
-- blur: 0 = nítida, 100 = muy borrosa. fade: se va aclarando mientras corre el tiempo.
alter table public.quiz_questions
  add column if not exists image text check (image is null or (image like 'data:image/%' and length(image) < 2000000)),
  add column if not exists blur int not null default 0 check (blur between 0 and 100),
  add column if not exists fade boolean not null default true,
  add column if not exists has_image boolean generated always as (image is not null) stored;

do $$ begin
  alter table public.quiz_game add constraint quiz_game_q_id_fkey foreign key (q_id) references public.quiz_questions(id);
exception when duplicate_object then null; end $$;

create table if not exists public.quiz_players (
  year       int not null references public.quiz_game(year) on delete cascade,
  member_id  int not null references public.members(id) on delete cascade,
  joined_at  timestamptz not null default now(),
  primary key (year, member_id)
);

create table if not exists public.quiz_answers (
  question_id int not null references public.quiz_questions(id) on delete cascade,
  member_id   int not null references public.members(id) on delete cascade,
  choice      int not null,
  ms          int not null,
  points      int not null,
  primary key (question_id, member_id)
);
create index if not exists quiz_answers_member_idx on public.quiz_answers (member_id);
create index if not exists quiz_players_member_idx on public.quiz_players (member_id);
create index if not exists quiz_questions_year_idx on public.quiz_questions (year, sort_order);
create index if not exists quiz_game_q_idx on public.quiz_game (q_id);

-- ---------------------------------------------------------------------
-- Seguridad. Jugadores y respuestas no se leen directo: todo sale por quiz_state().
-- ---------------------------------------------------------------------
alter table public.quiz_game      enable row level security;
alter table public.quiz_questions enable row level security;
alter table public.quiz_players   enable row level security;
alter table public.quiz_answers   enable row level security;

drop policy if exists quiz_game_read on public.quiz_game;
create policy quiz_game_read on public.quiz_game for select to authenticated
  using ((unlocked and public.has_profile()) or public.is_admin());
drop policy if exists quiz_questions_admin on public.quiz_questions;
create policy quiz_questions_admin on public.quiz_questions for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists quiz_players_admin on public.quiz_players;
create policy quiz_players_admin on public.quiz_players for select to authenticated using (public.is_admin());
drop policy if exists quiz_answers_admin on public.quiz_answers;
create policy quiz_answers_admin on public.quiz_answers for select to authenticated using (public.is_admin());

-- ---------------------------------------------------------------------
-- Interno: muestra la respuesta cuando se acaba el tiempo. Nunca antes, aunque hayan contestado
-- todos los que entraron: siempre puede sumarse alguien más. El admin la puede cortar a mano.
-- ---------------------------------------------------------------------
create or replace function public.quiz_tick(p_year int)
returns void language sql volatile security definer set search_path = public as $$
  update quiz_game g set phase = 'reveal', phase_at = clock_timestamp()
  where g.year = p_year and g.phase = 'question' and clock_timestamp() > g.ends_at + interval '1200 milliseconds';
$$;

-- Devuelve el integrante si puede jugar; si está oculto y no sos admin, es como si no existiera.
create or replace function public.quiz_me(p_year int)
returns int language plpgsql stable security definer set search_path = public as $$
declare v int;
begin
  select p.member_id into v from profiles p
  where p.user_id = auth.uid()
    and exists (select 1 from quiz_game g where g.year = p_year and (g.unlocked or p.is_admin));
  return v;
end $$;

-- ---------------------------------------------------------------------
-- Estado completo para el que pregunta. Nunca manda la correcta antes de tiempo.
-- ---------------------------------------------------------------------
create or replace function public.quiz_state(p_year int)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  me int := public.quiz_me(p_year);
  g quiz_game; q quiz_questions;
  shown boolean; board jsonb;
begin
  if me is null then return null; end if;
  perform public.quiz_tick(p_year);
  select * into g from quiz_game where year = p_year;
  select * into q from quiz_questions where id = g.q_id;
  shown := g.phase <> 'question';

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', t.member_id, 'pts', t.pts, 'ok', t.ok, 'last', t.last, 'rank', t.rk)
         order by t.rk, t.ms, t.joined_at), '[]') into board
  from (
    select s.*, rank() over (order by s.pts desc) rk from (
      select p.member_id, p.joined_at,
             coalesce(sum(a.points), 0)::int pts, coalesce(sum(a.ms), 0)::int ms,
             count(*) filter (where a.choice = aq.correct)::int ok,
             coalesce(sum(a.points) filter (where a.question_id = g.q_id), 0)::int last
      from quiz_players p
      left join (quiz_answers a join quiz_questions aq on aq.id = a.question_id and aq.year = p_year)
        on a.member_id = p.member_id and (shown or a.question_id is distinct from g.q_id)
      where p.year = p_year
      group by p.member_id, p.joined_at) s) t;

  return jsonb_build_object(
    'year', g.year, 'unlocked', g.unlocked, 'phase', g.phase,
    'now', extract(epoch from clock_timestamp()) * 1000,
    'total', (select count(*) from quiz_questions where year = p_year),
    'pos', case when q.id is null then 0 else
      (select count(*) from quiz_questions x where x.year = p_year and (x.sort_order, x.id) <= (q.sort_order, q.id)) end,
    'q', case when q.id is null then null else jsonb_build_object(
      'id', q.id, 'text', q.question, 'options', to_jsonb(q.options), 'seconds', q.seconds, 'points', q.points,
      'image', q.has_image, 'blur', q.blur, 'fade', q.fade,
      'starts', extract(epoch from g.starts_at) * 1000, 'ends', extract(epoch from g.ends_at) * 1000) end,
    'answered', (select count(*) from quiz_answers where question_id = g.q_id),
    'joined', exists (select 1 from quiz_players where year = p_year and member_id = me),
    'mine', (select a.choice from quiz_answers a where a.question_id = g.q_id and a.member_id = me),
    'correct', case when shown then q.correct end,
    'dist', case when shown and q.id is not null then
      (select jsonb_agg((select count(*) from quiz_answers a where a.question_id = q.id and a.choice = i) order by i)
       from generate_series(0, cardinality(q.options) - 1) i) end,
    'board', board);
end $$;

create or replace function public.quiz_join(p_year int)
returns void language plpgsql security definer set search_path = public as $$
declare me int := public.quiz_me(p_year);
begin
  if me is null then raise exception 'El quiz no está habilitado' using errcode = '42501'; end if;
  insert into quiz_players (year, member_id) values (p_year, me) on conflict do nothing;
end $$;

-- Una sola respuesta por pregunta. Puntaje en cascada: el 1° que acierta se lleva todo (1000), el 2° 50 menos (950),
-- el 3° 900… En las que valen doble, 2000, 1900, 1800… Las erradas no cuentan para el orden.
create or replace function public.quiz_answer(p_year int, p_question int, p_choice int)
returns void language plpgsql security definer set search_path = public as $$
declare
  me int := public.quiz_me(p_year);
  g quiz_game; q quiz_questions; t timestamptz := clock_timestamp(); v_ms int; v_pos int;
begin
  if me is null then raise exception 'El quiz no está habilitado' using errcode = '42501'; end if;
  select * into g from quiz_game where year = p_year for share;
  if g.phase <> 'question' or g.q_id is distinct from p_question
     or t < g.starts_at - interval '300 milliseconds' or t > g.ends_at + interval '1 second' then
    raise exception 'Llegaste tarde';
  end if;
  select * into q from quiz_questions where id = g.q_id;
  if p_choice is null or p_choice < 0 or p_choice >= cardinality(q.options) then raise exception 'Opción inválida'; end if;
  v_ms := greatest(0, least(q.seconds * 1000, (extract(epoch from t - g.starts_at) * 1000)::int));
  insert into quiz_players (year, member_id) values (p_year, me) on conflict do nothing;
  perform pg_advisory_xact_lock(7301, q.id); -- de a uno, para que dos clics juntos no queden en el mismo puesto
  select count(*) into v_pos from quiz_answers where question_id = q.id and choice = q.correct;
  insert into quiz_answers (question_id, member_id, choice, ms, points)
  values (q.id, me, p_choice, v_ms, case when p_choice = q.correct then greatest(0, q.points - v_pos * q.points / 20) else 0 end)
  on conflict do nothing;
end $$;

-- Control del juego (solo admin). p_phase / p_q = lo que el admin está viendo:
-- si ya cambió (doble clic, compu + celu a la vez), no hace nada.
create or replace function public.quiz_host(p_year int, p_action text, p_phase text default null, p_q int default null)
returns void language plpgsql security definer set search_path = public as $$
declare g quiz_game; cur quiz_questions; nxt quiz_questions; t timestamptz := clock_timestamp();
begin
  if not public.is_admin() then raise exception 'No autorizado' using errcode = '42501'; end if;
  insert into quiz_game (year) values (p_year) on conflict do nothing;
  select * into g from quiz_game where year = p_year for update;

  if p_action in ('unlock', 'lock', 'reset') then
    if p_action <> 'lock' then
      delete from quiz_answers a using quiz_questions x where x.id = a.question_id and x.year = p_year;
      delete from quiz_players where year = p_year;
      update quiz_game set phase = 'lobby', q_id = null, starts_at = null, ends_at = null, phase_at = t where year = p_year;
    end if;
    if p_action <> 'reset' then update quiz_game set unlocked = (p_action = 'unlock') where year = p_year; end if;
    return;
  end if;

  if p_action <> 'next' then raise exception 'Acción inválida'; end if;
  if g.phase is distinct from p_phase or g.q_id is distinct from p_q then return; end if;

  if g.phase = 'question' then
    update quiz_game set phase = 'reveal', phase_at = t where year = p_year;
    return;
  end if;
  if g.phase = 'final' then return; end if;

  select * into cur from quiz_questions where id = g.q_id;
  select * into nxt from quiz_questions x
  where x.year = p_year and (cur.id is null or (x.sort_order, x.id) > (cur.sort_order, cur.id))
  order by x.sort_order, x.id limit 1;

  if g.phase = 'reveal' and nxt.id is not null then
    update quiz_game set phase = 'board', phase_at = t where year = p_year;
  elsif nxt.id is not null then
    update quiz_game set phase = 'question', q_id = nxt.id, phase_at = t,
      starts_at = t + interval '5 seconds', ends_at = t + interval '5 seconds' + make_interval(secs => nxt.seconds)
    where year = p_year;
  elsif g.phase = 'lobby' then
    raise exception 'No hay preguntas cargadas';
  else
    update quiz_game set phase = 'final', q_id = null, starts_at = null, ends_at = null, phase_at = t where year = p_year;
  end if;
end $$;

revoke execute on function public.quiz_tick(int), public.quiz_me(int), public.quiz_state(int), public.quiz_join(int),
  public.quiz_answer(int, int, int), public.quiz_host(int, text, text, int) from public, anon, authenticated;
grant execute on function public.quiz_state(int), public.quiz_join(int),
  public.quiz_answer(int, int, int), public.quiz_host(int, text, text, int) to authenticated;

do $$ begin
  alter publication supabase_realtime add table public.quiz_game;
exception when duplicate_object then null; end $$;

insert into public.quiz_game (year) values (2026) on conflict do nothing;
