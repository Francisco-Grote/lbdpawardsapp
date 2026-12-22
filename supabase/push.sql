-- Notificaciones push: celulares suscriptos, claves y cumpleaños automáticos (función supabase/functions/push)
create extension if not exists pg_cron;
create extension if not exists pg_net;

create table if not exists public.push_subs (
  endpoint   text primary key check (endpoint like 'https://%' and length(endpoint) < 2000),
  user_id    uuid not null references auth.users(id) on delete cascade,
  p256dh     text not null check (length(p256dh) < 200),
  auth       text not null check (length(auth) < 100),
  created_at timestamptz not null default now()
);
create index if not exists push_subs_user_idx on public.push_subs (user_id);
-- Una sola fila. Las claves las genera la función la primera vez; solo las lee ella (sin políticas = nadie desde la app).
create table if not exists public.push_config (
  id          int primary key default 1 check (id = 1),
  public_key  text,
  private_key text,
  cron_secret text not null default encode(extensions.gen_random_bytes(24), 'hex')
);
insert into public.push_config (id) values (1) on conflict do nothing;
alter table public.push_subs enable row level security;
alter table public.push_config enable row level security;
revoke all on public.push_subs, public.push_config from anon, authenticated;
grant select, insert, update, delete on public.push_subs, public.push_config to service_role;

create or replace function public.save_push(p_endpoint text, p_p256dh text, p_auth text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.has_profile() then raise exception 'Tu cuenta no está vinculada' using errcode = '42501'; end if;
  insert into push_subs (endpoint, user_id, p256dh, auth) values (p_endpoint, auth.uid(), p_p256dh, p_auth)
  on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth;
end $$;
create or replace function public.remove_push(p_endpoint text)
returns void language sql security definer set search_path = public as $$
  delete from push_subs where endpoint = p_endpoint and user_id = auth.uid();
$$;
revoke all on function public.save_push(text, text, text), public.remove_push(text) from public, anon;
grant execute on function public.save_push(text, text, text), public.remove_push(text) to authenticated;

-- Todos los días 9:00 (Argentina): si alguien cumple, avisa. Si no, no hace nada.
create or replace function public.push_birthdays()
returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from members where active and birthday = to_char(now() at time zone 'America/Argentina/Buenos_Aires', 'MM-DD')) then return; end if;
  perform net.http_post(
    url := 'https://xdfakoryaejwaugwyocc.supabase.co/functions/v1/push',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select cron_secret from push_config where id = 1)),
    body := '{"action":"birthdays"}'::jsonb, timeout_milliseconds := 30000);
end $$;
revoke all on function public.push_birthdays() from public, anon, authenticated;
select cron.schedule('lbdp-cumples', '0 12 * * *', 'select public.push_birthdays()');
