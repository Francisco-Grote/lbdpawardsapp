-- LBDP NEWS: noticias del grupo, guardadas por año. Publica el admin; las leen todos los que tienen cuenta.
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
