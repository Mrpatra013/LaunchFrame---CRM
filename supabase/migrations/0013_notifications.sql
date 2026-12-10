-- LaunchFrame CRM — online/offline status + email notifications for people who are offline.
-- Run once in Supabase → SQL Editor, after 0012_start_task.sql.
--
-- • profiles.last_seen_at: stamped every minute by the app (heartbeat()) while someone has it open.
--   Offline = not seen for 3 minutes. The green/grey dots themselves use Realtime presence.
-- • New channel message, new private message, or a task assigned to someone → the database asks
--   the `notify` Edge Function (via pg_net) to email the people concerned who are offline.
--   The function re-reads everything itself, so the request carries only the row id.
-- • private.settings holds the function URL and the project's public (anon) key. It's in a
--   schema the API doesn't expose, so the app can't read or change it.
-- • notification_log stops inbox spam: at most one email per person per conversation every 15 min.

-------------------------------------------------------------------------------
-- Online / last seen
-------------------------------------------------------------------------------
alter table public.profiles add column if not exists last_seen_at timestamptz;

create function public.heartbeat() returns void
language sql security definer set search_path = '' as $$
  update public.profiles set last_seen_at = now() where id = auth.uid();
$$;
revoke execute on function public.heartbeat() from public, anon;
grant execute on function public.heartbeat() to authenticated;

-------------------------------------------------------------------------------
-- Settings + spam guard (server-only)
-------------------------------------------------------------------------------
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table if not exists private.settings (key text primary key, value text not null);
alter table private.settings enable row level security; -- no policies: server-only
-- filled in once, outside this file:
--   insert into private.settings values
--     ('notify_url', 'https://<project-ref>.supabase.co/functions/v1/notify'),
--     ('anon_key',   '<the project''s publishable/anon key>');

create table if not exists public.notification_log (
  user_id    uuid not null references public.profiles(id) on delete cascade,
  thread_key text not null,          -- 'ch:<channel id>', 'dm:<sender id>' or 'task:<task id>'
  sent_at    timestamptz not null default now(),
  primary key (user_id, thread_key)
);
alter table public.notification_log enable row level security; -- no policies: only the server uses it
revoke all on public.notification_log from anon, authenticated;

-------------------------------------------------------------------------------
-- Triggers → Edge Function
-------------------------------------------------------------------------------
create extension if not exists pg_net with schema extensions;

create function private.request_notify(p_type text, p_id uuid, p_actor uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  url text := (select value from private.settings where key = 'notify_url');
  key text := (select value from private.settings where key = 'anon_key');
begin
  if url is null or key is null then return; end if; -- not set up yet: skip quietly
  perform net.http_post(
    url := url,
    body := jsonb_build_object('type', p_type, 'id', p_id, 'actor', p_actor),
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || key, 'apikey', key),
    timeout_milliseconds := 30000
  );
exception when others then
  null; -- never block the message or task because of a notification problem
end $$;

create function private.on_message_notify() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.request_notify('message', new.id, new.user_id);
  return null;
end $$;
create trigger messages_notify after insert on public.messages
  for each row execute function private.on_message_notify();

create function private.on_dm_notify() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.request_notify('dm', new.id, new.sender_id);
  return null;
end $$;
create trigger direct_messages_notify after insert on public.direct_messages
  for each row execute function private.on_dm_notify();

create function private.on_task_notify() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.assignee_id is not null
     and (tg_op = 'INSERT' or new.assignee_id is distinct from old.assignee_id)
     and new.assignee_id is distinct from auth.uid() then
    perform private.request_notify('task', new.id, coalesce(auth.uid(), new.created_by));
  end if;
  return null;
end $$;
create trigger tasks_notify after insert or update of assignee_id on public.tasks
  for each row execute function private.on_task_notify();
