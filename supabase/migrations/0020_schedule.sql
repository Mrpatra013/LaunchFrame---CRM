-- Schedule: a shared calendar for meetings and other plans (like Google Calendar).
--
-- • Not tied to a workspace. An event is seen only by the person who made it and the
--   people they invited (guests). Guests can be anyone you share a workspace with.
-- • Only the creator can change or delete an event and its guest list.
-- • Guests answer Going / Maybe / Not going (set_rsvp).
-- • Phone pings: guests get one when invited; everyone going gets a reminder 10 minutes
--   before a timed event (pg_cron every minute → notify function).

create table if not exists public.events (
  id          uuid primary key default gen_random_uuid(),
  created_by  uuid not null references public.profiles(id) on delete cascade,
  title       text not null check (char_length(btrim(title)) between 1 and 200),
  description text not null default '' check (char_length(description) <= 4000),
  location    text not null default '' check (char_length(location) <= 500), -- a place or a meeting link
  starts_at   timestamptz not null,
  ends_at     timestamptz not null,
  all_day     boolean not null default false,
  color       text not null default 'blue' check (color in ('blue', 'ink', 'green', 'red', 'amber', 'violet')),
  tz          text not null default 'Asia/Kolkata', -- creator's time zone, for times in pings
  reminder_sent_at timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  check (ends_at > starts_at),
  check (ends_at - starts_at <= interval '62 days')
);
create index if not exists events_time on public.events (starts_at, ends_at);
create index if not exists events_creator on public.events (created_by);

create table if not exists public.event_guests (
  event_id   uuid not null references public.events(id) on delete cascade,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  status     text not null default 'pending' check (status in ('pending', 'yes', 'maybe', 'no')),
  invited_at timestamptz not null default now(),
  primary key (event_id, user_id)
);
create index if not exists event_guests_user on public.event_guests (user_id);

-- helpers (security definer, so the two tables' rules don't loop into each other)
create or replace function public.is_event_owner(p_event uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.events where id = p_event and created_by = auth.uid());
$$;
create or replace function public.is_event_guest(p_event uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.event_guests where event_id = p_event and user_id = auth.uid());
$$;
revoke all on function public.is_event_owner(uuid) from public, anon;
revoke all on function public.is_event_guest(uuid) from public, anon;
grant execute on function public.is_event_owner(uuid) to authenticated;
grant execute on function public.is_event_guest(uuid) to authenticated;

alter table public.events enable row level security;
alter table public.event_guests enable row level security;
revoke all on public.events, public.event_guests from anon;

drop policy if exists events_select on public.events;
create policy events_select on public.events for select to authenticated
  using (created_by = auth.uid() or public.is_event_guest(id));
drop policy if exists events_insert on public.events;
create policy events_insert on public.events for insert to authenticated
  with check (created_by = auth.uid() and reminder_sent_at is null);
drop policy if exists events_update on public.events;
create policy events_update on public.events for update to authenticated
  using (created_by = auth.uid()) with check (created_by = auth.uid());
drop policy if exists events_delete on public.events;
create policy events_delete on public.events for delete to authenticated
  using (created_by = auth.uid());

-- guests see who else is invited; only the creator manages the list
drop policy if exists event_guests_select on public.event_guests;
create policy event_guests_select on public.event_guests for select to authenticated
  using (user_id = auth.uid() or public.is_event_owner(event_id) or public.is_event_guest(event_id));
drop policy if exists event_guests_insert on public.event_guests;
create policy event_guests_insert on public.event_guests for insert to authenticated
  with check (public.is_event_owner(event_id) and user_id <> auth.uid()
              and public.shares_workspace(user_id) and status = 'pending');
drop policy if exists event_guests_delete on public.event_guests;
create policy event_guests_delete on public.event_guests for delete to authenticated
  using (public.is_event_owner(event_id));
revoke update on public.event_guests from authenticated; -- answers go through set_rsvp

-- moving an event: stamp it, and let the 10-minute reminder go out again for the new time
create or replace function private.on_event_update() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.updated_at := now();
  if auth.uid() is not null then -- people (not the server) can't change these
    new.created_by := old.created_by;
    new.created_at := old.created_at;
    new.reminder_sent_at := old.reminder_sent_at;
  end if;
  if new.starts_at is distinct from old.starts_at then new.reminder_sent_at := null; end if;
  return new;
end $$;
drop trigger if exists events_on_update on public.events;
create trigger events_on_update before update on public.events
  for each row execute function private.on_event_update();

-- a guest answers the invite
create or replace function public.set_rsvp(p_event uuid, p_status text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_status not in ('yes', 'maybe', 'no') then raise exception 'Unknown answer'; end if;
  update public.event_guests set status = p_status where event_id = p_event and user_id = auth.uid();
  if not found then raise exception 'You’re not invited to this event'; end if;
end $$;
revoke all on function public.set_rsvp(uuid, text) from public, anon;
grant execute on function public.set_rsvp(uuid, text) to authenticated;

-- live updates in the app
alter table public.events replica identity full;
alter table public.event_guests replica identity full;
do $$ begin
  alter publication supabase_realtime add table public.events, public.event_guests;
exception when duplicate_object then null; end $$;

-- ping a guest when they're invited
create or replace function private.on_event_guest_notify() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.request_notify('invite', new.event_id, new.user_id);
  return null;
end $$;
drop trigger if exists event_guests_notify on public.event_guests;
create trigger event_guests_notify after insert on public.event_guests
  for each row execute function private.on_event_guest_notify();

-- every minute: ask notify to send 10-minute reminders, only when one is due
create or replace function private.event_reminder_sweep() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if exists (
    select 1 from public.events
    where not all_day and reminder_sent_at is null
      and starts_at > now() and starts_at <= now() + interval '10 minutes'
  ) then
    perform private.request_notify('reminders', null, null);
  end if;
end $$;
revoke all on function private.event_reminder_sweep() from public, anon, authenticated;

select cron.unschedule('event-reminders') where exists (select 1 from cron.job where jobname = 'event-reminders');
select cron.schedule('event-reminders', '* * * * *', 'select private.event_reminder_sweep()');
