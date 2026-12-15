-- Perfil: foto (estilo WhatsApp), info y nombre editables por cada uno
alter table public.members add column if not exists avatar_url text;
alter table public.members add column if not exists bio text;

create or replace function public.update_my_profile(p_name text, p_bio text, p_avatar_url text)
returns void language plpgsql security definer set search_path = public as $$
declare v_member int;
begin
  select member_id into v_member from profiles where user_id = auth.uid();
  if v_member is null then raise exception 'Tu cuenta no está vinculada' using errcode = '42501'; end if;
  if p_name is not null then
    if length(trim(p_name)) < 2 or length(trim(p_name)) > 24 then raise exception 'El nombre tiene que tener entre 2 y 24 letras'; end if;
    if exists (select 1 from members where lower(name) = lower(trim(p_name)) and id <> v_member) then raise exception 'Ese nombre ya lo usa otro'; end if;
    update members set name = trim(p_name) where id = v_member;
  end if;
  if p_bio is not null then
    update members set bio = nullif(left(trim(p_bio), 80), '') where id = v_member;
  end if;
  if p_avatar_url is not null then
    update members set avatar_url = nullif(p_avatar_url, '') where id = v_member;
  end if;
end $$;
revoke all on function public.update_my_profile(text, text, text) from public, anon;
grant execute on function public.update_my_profile(text, text, text) to authenticated;

-- Fotos: bucket público "avatars", cada uno escribe solo en su carpeta (<member_id>/...)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 2097152, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public = true, file_size_limit = 2097152, allowed_mime_types = array['image/jpeg','image/png','image/webp'];

drop policy if exists avatars_own_insert on storage.objects;
create policy avatars_own_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select member_id::text from public.profiles where user_id = auth.uid()));
drop policy if exists avatars_own_update on storage.objects;
create policy avatars_own_update on storage.objects for update to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select member_id::text from public.profiles where user_id = auth.uid()));
drop policy if exists avatars_own_delete on storage.objects;
create policy avatars_own_delete on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select member_id::text from public.profiles where user_id = auth.uid()));
drop policy if exists avatars_own_select on storage.objects;
create policy avatars_own_select on storage.objects for select to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select member_id::text from public.profiles where user_id = auth.uid()));

-- Recibidos: título de cada uno (se edita en Admin → Gente)
alter table public.members add column if not exists degree text;
