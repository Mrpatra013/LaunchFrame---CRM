-- Phone push notifications.
--
-- push_subscriptions: one row per device that tapped "Turn on" (phone, laptop browser…).
--   People never touch the table directly: they save/remove their own device through the two
--   functions below, so a shared device always belongs to whoever turned it on last.
-- push_config: the app's single VAPID key pair. Created by the notify Edge Function on first
--   use; only the server (service role) can read it.

create table public.push_subscriptions (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles(id) on delete cascade,
  endpoint   text not null unique check (endpoint like 'https://%' and length(endpoint) < 1000),
  p256dh     text not null check (length(p256dh) between 80 and 100),
  auth       text not null check (length(auth) between 16 and 30),
  user_agent text check (length(user_agent) < 400),
  created_at timestamptz not null default now()
);
create index push_subscriptions_user_idx on public.push_subscriptions(user_id);
alter table public.push_subscriptions enable row level security; -- no policies: server only
revoke all on public.push_subscriptions from anon, authenticated;

create table public.push_config (
  id          int primary key default 1 check (id = 1),
  public_key  text not null,
  private_jwk jsonb not null,
  created_at  timestamptz not null default now()
);
alter table public.push_config enable row level security; -- no policies: server only
revoke all on public.push_config from anon, authenticated;

-- Save this device for the signed-in person (replaces whoever had it before).
create or replace function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_user_agent text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  delete from public.push_subscriptions where endpoint = p_endpoint;
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, user_agent)
  values (auth.uid(), p_endpoint, p_p256dh, p_auth, left(p_user_agent, 399));
end $$;

-- Forget this device (only if it's yours). Called on "Turn off" and on sign-out.
create or replace function public.remove_push_subscription(p_endpoint text)
returns void language sql security definer set search_path = '' as $$
  delete from public.push_subscriptions where endpoint = p_endpoint and user_id = auth.uid();
$$;

revoke all on function public.save_push_subscription(text, text, text, text) from public, anon;
revoke all on function public.remove_push_subscription(text) from public, anon;
grant execute on function public.save_push_subscription(text, text, text, text) to authenticated;
grant execute on function public.remove_push_subscription(text) to authenticated;
