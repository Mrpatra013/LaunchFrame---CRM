-- Instant "away": notifications go out as soon as someone leaves the app, not minutes later.
--
-- The app now calls:
--   heartbeat()  every 20 s while the app is open and on screen → away = false
--   go_away()    the moment the app is closed or switched away from → away = true
-- The notify function treats a person as offline when away = true, or when no heartbeat
-- arrived for 90 s (the app was killed before it could say goodbye, or lost its network).

alter table public.profiles add column if not exists away boolean not null default true;

create or replace function public.heartbeat() returns void
language sql security definer set search_path = '' as $$
  update public.profiles set last_seen_at = now(), away = false where id = auth.uid();
$$;

create or replace function public.go_away() returns void
language sql security definer set search_path = '' as $$
  update public.profiles set last_seen_at = now(), away = true where id = auth.uid();
$$;
revoke execute on function public.go_away() from public, anon;
grant execute on function public.go_away() to authenticated;
