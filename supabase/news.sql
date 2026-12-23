-- LBDP NEWS: noticias del grupo, guardadas por año. Publican y leen todos los que tienen cuenta (ver "Publican todos" al final).
create table if not exists public.news (
  id           int generated always as identity primary key,
  title        text not null check (length(trim(title)) between 1 and 120),
  body         text check (length(body) <= 4000),
  happened_on  date not null default (now() at time zone 'America/Argentina/Buenos_Aires')::date,
  photos       text[] not null default '{}' check (cardinality(photos) <= 10),  -- rutas en el bucket "news"
  published    boolean not null default false,                                   -- false = borrador (solo admin)
  created_at   timestamptz not null default now()
);
create index if not exists news_happened_idx on public.news (happened_on desc, id desc);

alter table public.news enable row level security;
revoke all on public.news from anon;
grant select, insert, update, delete on public.news to authenticated;
drop policy if exists news_read on public.news;
create policy news_read on public.news for select to authenticated
  using ((published and public.has_profile()) or public.is_admin());
drop policy if exists news_admin_insert on public.news;
create policy news_admin_insert on public.news for insert to authenticated with check (public.is_admin());
drop policy if exists news_admin_update on public.news;
create policy news_admin_update on public.news for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists news_admin_delete on public.news;
create policy news_admin_delete on public.news for delete to authenticated using (public.is_admin());

-- Fotos: bucket PRIVADO (se ven con links firmados que vencen)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('news', 'news', false, 5242880, array['image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = 5242880, allowed_mime_types = array['image/jpeg'];

drop policy if exists news_photos_read on storage.objects;
create policy news_photos_read on storage.objects for select to authenticated
  using (bucket_id = 'news' and (public.is_admin() or (public.has_profile()
    and exists (select 1 from public.news n where n.published and storage.objects.name = any (n.photos)))));
drop policy if exists news_photos_insert on storage.objects;
create policy news_photos_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'news' and public.is_admin());
drop policy if exists news_photos_delete on storage.objects;
create policy news_photos_delete on storage.objects for delete to authenticated
  using (bucket_id = 'news' and public.is_admin());

do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'news') then
    alter publication supabase_realtime add table public.news;
  end if;
end $$;

-- Cumpleaños de cada uno ("MM-DD", sin año). Se avisan arriba de las noticias.
alter table public.members add column if not exists birthday text check (birthday ~ '^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$');

-- Cada noticia se ve 7 días desde que se publica. Después no se borra: queda solo para el admin (Archivo).
alter table public.news add column if not exists published_at timestamptz;
update public.news set published_at = now() where published and published_at is null;
create or replace function public.news_stamp() returns trigger language plpgsql set search_path = public as $$
begin
  if new.published and (tg_op = 'INSERT' or not old.published or new.published_at is null) then new.published_at := now(); end if;
  return new;
end $$;
drop trigger if exists news_stamp on public.news;
create trigger news_stamp before insert or update on public.news for each row execute function public.news_stamp();
drop policy if exists news_read on public.news;
create policy news_read on public.news for select to authenticated
  using ((published and published_at > now() - interval '7 days' and public.has_profile()) or public.is_admin());
-- Las fotos siguen la misma regla: la política lee "news" con los permisos de cada uno.

-- Publican todos (22/12): cada uno sube noticias y edita o borra las suyas mientras se ven; el admin, todas.
create or replace function public.news_me() returns int language sql stable security definer set search_path = public as $$
  select member_id from profiles where user_id = auth.uid();
$$;
revoke all on function public.news_me() from public, anon;
grant execute on function public.news_me() to authenticated;

alter table public.news add column if not exists author_id int references public.members(id) on delete set null;

-- El autor lo pone la base, no la app. Y solo el admin puede estirar la semana de una noticia ya publicada.
create or replace function public.news_stamp() returns trigger language plpgsql set search_path = public as $$
begin
  if auth.uid() is not null then
    if tg_op = 'INSERT' then new.author_id := public.news_me(); else new.author_id := old.author_id; end if;
    if tg_op = 'UPDATE' and not public.is_admin() then new.published_at := old.published_at; end if;
  end if;
  if new.published and (tg_op = 'INSERT' or not old.published or new.published_at is null) then new.published_at := now(); end if;
  return new;
end $$;

drop policy if exists news_read on public.news;
create policy news_read on public.news for select to authenticated
  using ((published and published_at > now() - interval '7 days' and public.has_profile())
    or (not published and author_id = public.news_me()) or public.is_admin());
drop policy if exists news_admin_insert on public.news;
drop policy if exists news_insert on public.news;
create policy news_insert on public.news for insert to authenticated with check (author_id = public.news_me());
drop policy if exists news_admin_update on public.news;
drop policy if exists news_update on public.news;
create policy news_update on public.news for update to authenticated
  using (public.is_admin() or (author_id = public.news_me() and (not published or published_at > now() - interval '7 days')))
  with check (public.is_admin() or author_id = public.news_me());
drop policy if exists news_admin_delete on public.news;
drop policy if exists news_delete on public.news;
create policy news_delete on public.news for delete to authenticated
  using (public.is_admin() or (author_id = public.news_me() and (not published or published_at > now() - interval '7 days')));

-- Fotos: cada uno sube a su carpeta (member_id/…) y solo puede borrar las que no usa ninguna noticia, ni siquiera archivada.
create or replace function public.news_photo_used(p_name text) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from news where p_name = any (photos));
$$;
revoke all on function public.news_photo_used(text) from public, anon;
grant execute on function public.news_photo_used(text) to authenticated;
drop policy if exists news_photos_read on storage.objects;
create policy news_photos_read on storage.objects for select to authenticated
  using (bucket_id = 'news' and (public.is_admin() or (storage.foldername(name))[1] = public.news_me()::text
    or (public.has_profile() and exists (select 1 from public.news n where n.published and storage.objects.name = any (n.photos)))));
drop policy if exists news_photos_insert on storage.objects;
create policy news_photos_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'news' and (storage.foldername(name))[1] = public.news_me()::text);
drop policy if exists news_photos_delete on storage.objects;
create policy news_photos_delete on storage.objects for delete to authenticated
  using (bucket_id = 'news' and (public.is_admin()
    or ((storage.foldername(name))[1] = public.news_me()::text and not public.news_photo_used(name))));

-- Comentarios (22/12): comenta cualquiera mientras la noticia se ve; cada uno borra los suyos y el admin, todos. Quedan guardados con la noticia.
create table if not exists public.news_comments (
  id          int generated always as identity primary key,
  news_id     int  not null references public.news(id) on delete cascade,
  author_id   int  default public.news_me() references public.members(id) on delete set null,
  body        text not null check (length(trim(body)) between 1 and 500),
  created_at  timestamptz not null default now()
);
create index if not exists news_comments_news_idx on public.news_comments (news_id, id);
alter table public.news_comments enable row level security;
revoke all on public.news_comments from anon, authenticated;
grant select, delete on public.news_comments to authenticated;
grant insert (news_id, body) on public.news_comments to authenticated;  -- autor y hora los pone la base
drop policy if exists news_comments_read on public.news_comments;
create policy news_comments_read on public.news_comments for select to authenticated
  using (exists (select 1 from public.news n where n.id = news_id and n.published));  -- "news" ya filtra lo que ve cada uno
drop policy if exists news_comments_insert on public.news_comments;
create policy news_comments_insert on public.news_comments for insert to authenticated
  with check (author_id = public.news_me() and exists (select 1 from public.news n
    where n.id = news_id and n.published and n.published_at > now() - interval '7 days'));
drop policy if exists news_comments_delete on public.news_comments;
create policy news_comments_delete on public.news_comments for delete to authenticated
  using (public.is_admin() or author_id = public.news_me());
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'news_comments') then
    alter publication supabase_realtime add table public.news_comments;
  end if;
end $$;
