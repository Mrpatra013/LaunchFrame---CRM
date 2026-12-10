-- No lost pings when someone's phone loses internet.
--
-- The notify function skips people who look online (they'll see the message in the app).
-- But a phone that loses internet with the app open can't say "I left", so for up to 90 s it
-- still looks online and those pings used to be dropped for good.
--
-- Now those pings wait in push_pending. Every minute the database checks the list:
--   • the person checked in (heartbeat) after the message → they were online and saw it: dropped
--   • the person went quiet without checking in since → the ping is sent then
-- Rows older than a day are dropped.
--
-- When the phone is fully offline, the push service holds the ping until it reconnects (24 h).
-- iPhones keep only the newest one, so every ping also carries the person's other unread
-- conversations, and the phone shows each of them (see notify/index.ts and public/sw.js).

create table if not exists public.push_pending (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  ping       jsonb not null,               -- { threadKey, title, body } as notify built it
  created_at timestamptz not null default now()
);
create index if not exists push_pending_user on public.push_pending(user_id, created_at);
alter table public.push_pending enable row level security; -- no policies: server only
revoke all on public.push_pending from anon, authenticated;

-- Runs every minute: asks notify to sweep only when there's something it may need to send.
create or replace function private.push_sweep() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.push_pending) then -- nothing waiting = no call
    perform private.request_notify('sweep', null, null);
  end if;
end $$;
revoke all on function private.push_sweep() from public, anon, authenticated;

create extension if not exists pg_cron;
select cron.unschedule('push-sweep') where exists (select 1 from cron.job where jobname = 'push-sweep');
select cron.schedule('push-sweep', '* * * * *', 'select private.push_sweep()');
