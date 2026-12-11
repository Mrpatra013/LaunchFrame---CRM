-- Meetings: live voice and video calls (carried by LiveKit Cloud).
--
-- • Only the Founder and co-founders (profiles.is_owner) can start a meeting, add people to
--   it and end it for everyone. Everyone else can only answer, decline, join and leave.
-- • People you add are rung: the notify function pings their phone every few seconds until
--   they answer, decline or ~45 s pass (then "Missed call"). Ringing someone again (adding a
--   person who declined or left) rings them again.
-- • All changes go through the functions below; nobody writes the tables directly.
-- • The app checks in every 20 s while you're in a call. A minute-by-minute sweep marks people
--   who vanished (closed the app) as left, stops stale ringing, and ends meetings nobody is in.
-- • The livekit-token function hands out a pass to the call room only to people who joined here.

create table if not exists public.meetings (
  id          uuid primary key default gen_random_uuid(),
  created_by  uuid not null references public.profiles(id) on delete cascade,
  title       text not null check (char_length(btrim(title)) between 1 and 120),
  kind        text not null default 'video' check (kind in ('voice', 'video')),
  status      text not null default 'live' check (status in ('live', 'ended')),
  started_at  timestamptz not null default now(),
  ended_at    timestamptz,
  ended_by    uuid references public.profiles(id) on delete set null
);
create index if not exists meetings_live on public.meetings (status) where status = 'live';

create table if not exists public.meeting_members (
  meeting_id  uuid not null references public.meetings(id) on delete cascade,
  user_id     uuid not null references public.profiles(id) on delete cascade,
  status      text not null default 'ringing' check (status in ('ringing', 'joined', 'declined', 'missed', 'left')),
  invited_by  uuid references public.profiles(id) on delete set null,
  invited_at  timestamptz not null default now(),
  joined_at   timestamptz,           -- start of the current stretch in the call
  seen_at     timestamptz,           -- last check-in while in the call
  seconds     integer not null default 0, -- total time spent in the call (for usage)
  primary key (meeting_id, user_id)
);
create index if not exists meeting_members_user on public.meeting_members (user_id);

create or replace function public.is_meeting_member(p_meeting uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.meeting_members where meeting_id = p_meeting and user_id = auth.uid());
$$;
revoke all on function public.is_meeting_member(uuid) from public, anon;
grant execute on function public.is_meeting_member(uuid) to authenticated;

-- Founder view: the Founder and co-founders
create or replace function private.is_founder_view() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select is_owner from public.profiles where id = auth.uid()), false);
$$;
revoke all on function private.is_founder_view() from public, anon;

alter table public.meetings enable row level security;
alter table public.meeting_members enable row level security;
revoke all on public.meetings, public.meeting_members from anon;
revoke insert, update, delete on public.meetings, public.meeting_members from authenticated; -- functions only

drop policy if exists meetings_select on public.meetings;
create policy meetings_select on public.meetings for select to authenticated
  using (public.is_meeting_member(id));
drop policy if exists meeting_members_select on public.meeting_members;
create policy meeting_members_select on public.meeting_members for select to authenticated
  using (user_id = auth.uid() or public.is_meeting_member(meeting_id));

-- the time someone spent in the call so far, added up when they leave
create or replace function private.close_stretch(m public.meeting_members) returns integer
language sql immutable as $$
  select m.seconds + case when m.status = 'joined' and m.joined_at is not null
    then greatest(0, extract(epoch from (coalesce(m.seen_at, m.joined_at) - m.joined_at))::int) else 0 end;
$$;

-- ring people: new rows, or people who declined / missed / left get rung again
create or replace function private.ring_members(p_meeting uuid, p_members uuid[]) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  n integer := 0;
  u uuid;
begin
  foreach u in array coalesce(p_members, '{}') loop
    continue when u is null or u = me;
    if not public.shares_workspace(u) then raise exception 'You can only add people from your workspaces'; end if;
    insert into public.meeting_members (meeting_id, user_id, status, invited_by, invited_at)
    values (p_meeting, u, 'ringing', me, now())
    on conflict (meeting_id, user_id) do update
      set status = 'ringing', invited_by = me, invited_at = now()
      where public.meeting_members.status in ('declined', 'missed', 'left');
    if found then n := n + 1; end if;
  end loop;
  return n;
end $$;
revoke all on function private.ring_members(uuid, uuid[]) from public, anon, authenticated;

-- start a meeting (Founder / co-founders only); you're in it straight away
create or replace function public.start_meeting(p_title text, p_kind text, p_members uuid[]) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  id uuid;
begin
  if me is null or not private.is_founder_view() then raise exception 'Only the founder and co-founders can start a meeting'; end if;
  if p_kind not in ('voice', 'video') then raise exception 'Pick voice or video'; end if;
  if coalesce(array_length(array_remove(array_remove(p_members, null), me), 1), 0) = 0 then raise exception 'Add at least one person'; end if;
  insert into public.meetings (created_by, title, kind) values (me, btrim(coalesce(nullif(btrim(p_title), ''), 'Meeting')), p_kind)
  returning meetings.id into id;
  insert into public.meeting_members (meeting_id, user_id, status, invited_by, joined_at, seen_at)
  values (id, me, 'joined', me, now(), now());
  perform private.ring_members(id, p_members);
  return id;
end $$;
revoke all on function public.start_meeting(text, text, uuid[]) from public, anon;
grant execute on function public.start_meeting(text, text, uuid[]) to authenticated;

-- add people to a live meeting you're in (Founder / co-founders only)
create or replace function public.add_meeting_members(p_meeting uuid, p_members uuid[]) returns integer
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_founder_view() then raise exception 'Only the founder and co-founders can add people'; end if;
  if not exists (select 1 from public.meetings m join public.meeting_members mm on mm.meeting_id = m.id
                 where m.id = p_meeting and m.status = 'live' and mm.user_id = auth.uid()) then
    raise exception 'This meeting has ended';
  end if;
  return private.ring_members(p_meeting, p_members);
end $$;
revoke all on function public.add_meeting_members(uuid, uuid[]) from public, anon;
grant execute on function public.add_meeting_members(uuid, uuid[]) to authenticated;

-- answer, decline, join (again) or leave: only your own row
create or replace function public.set_meeting_status(p_meeting uuid, p_status text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  m public.meeting_members;
  live boolean := exists (select 1 from public.meetings where id = p_meeting and status = 'live');
begin
  select * into m from public.meeting_members where meeting_id = p_meeting and user_id = auth.uid() for update;
  if not found then raise exception 'You’re not in this meeting'; end if;
  if p_status = 'joined' then
    if not live then raise exception 'This meeting has ended'; end if;
    if m.status = 'joined' then
      update public.meeting_members set seen_at = now() where meeting_id = p_meeting and user_id = m.user_id;
    else
      update public.meeting_members set status = 'joined', joined_at = now(), seen_at = now()
      where meeting_id = p_meeting and user_id = m.user_id;
    end if;
  elsif p_status = 'declined' then
    if m.status = 'ringing' then
      update public.meeting_members set status = 'declined' where meeting_id = p_meeting and user_id = m.user_id;
    end if;
  elsif p_status = 'left' then
    if m.status = 'joined' then
      m.seen_at := now();
      update public.meeting_members set status = 'left', seconds = private.close_stretch(m), joined_at = null, seen_at = now()
      where meeting_id = p_meeting and user_id = m.user_id;
    end if;
    perform private.end_if_empty(p_meeting);
  else
    raise exception 'Unknown status';
  end if;
end $$;
revoke all on function public.set_meeting_status(uuid, text) from public, anon;
grant execute on function public.set_meeting_status(uuid, text) to authenticated;

-- still here (every 20 s while in a call)
create or replace function public.meeting_heartbeat(p_meeting uuid) returns boolean
language sql security definer set search_path = '' as $$
  update public.meeting_members set seen_at = now()
  where meeting_id = p_meeting and user_id = auth.uid() and status = 'joined'
    and exists (select 1 from public.meetings where id = p_meeting and status = 'live')
  returning true;
$$;
revoke all on function public.meeting_heartbeat(uuid) from public, anon;
grant execute on function public.meeting_heartbeat(uuid) to authenticated;

-- close a meeting: whoever is still ringing missed it, whoever is in it has left
create or replace function private.close_meeting(p_meeting uuid, p_by uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.meetings set status = 'ended', ended_at = now(), ended_by = p_by
  where id = p_meeting and status = 'live';
  if not found then return; end if;
  update public.meeting_members mm set
    status = case when mm.status = 'ringing' then 'missed' else 'left' end,
    seconds = case when mm.status = 'joined' then private.close_stretch(mm) else mm.seconds end,
    joined_at = null
  where mm.meeting_id = p_meeting and mm.status in ('ringing', 'joined');
end $$;
revoke all on function private.close_meeting(uuid, uuid) from public, anon, authenticated;

-- nobody in it and nobody being rung → it's over
create or replace function private.end_if_empty(p_meeting uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.meeting_members where meeting_id = p_meeting and status in ('joined', 'ringing')) then
    perform private.close_meeting(p_meeting, null);
  end if;
end $$;
revoke all on function private.end_if_empty(uuid) from public, anon, authenticated;

-- end the meeting for everyone (Founder / co-founders in the meeting)
create or replace function public.end_meeting(p_meeting uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_founder_view() or not public.is_meeting_member(p_meeting) then
    raise exception 'Only the founder and co-founders can end a meeting for everyone';
  end if;
  perform private.close_meeting(p_meeting, auth.uid());
end $$;
revoke all on function public.end_meeting(uuid) from public, anon;
grant execute on function public.end_meeting(uuid) to authenticated;

-- the notify function gives up ringing after ~45 s: mark it missed (server only)
create or replace function public.mark_call_missed(p_meeting uuid, p_user uuid, p_invited_at timestamptz) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  update public.meeting_members set status = 'missed'
  where meeting_id = p_meeting and user_id = p_user and status = 'ringing' and invited_at = p_invited_at;
  if not found then return false; end if;
  perform private.end_if_empty(p_meeting);
  return true;
end $$;
revoke all on function public.mark_call_missed(uuid, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.mark_call_missed(uuid, uuid, timestamptz) to service_role;

-- live updates in the app
alter table public.meetings replica identity full;
alter table public.meeting_members replica identity full;
do $$ begin
  alter publication supabase_realtime add table public.meetings, public.meeting_members;
exception when duplicate_object then null; end $$;

-- ring their phone whenever someone starts ringing
create or replace function private.on_meeting_ring() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'ringing' and (tg_op = 'INSERT' or old.status is distinct from 'ringing' or old.invited_at is distinct from new.invited_at) then
    perform private.request_notify('ring', new.meeting_id, new.user_id);
  end if;
  return null;
end $$;
drop trigger if exists meeting_members_ring on public.meeting_members;
create trigger meeting_members_ring after insert or update of status, invited_at on public.meeting_members
  for each row execute function private.on_meeting_ring();

-- every minute: people who vanished have left, stale ringing is missed, empty meetings end
create or replace function private.meeting_sweep() returns void
language plpgsql security definer set search_path = '' as $$
declare
  r record;
begin
  update public.meeting_members mm set status = 'left', seconds = private.close_stretch(mm), joined_at = null
  where mm.status = 'joined' and coalesce(mm.seen_at, mm.joined_at, mm.invited_at) < now() - interval '75 seconds';
  update public.meeting_members set status = 'missed'
  where status = 'ringing' and invited_at < now() - interval '90 seconds';
  for r in select id from public.meetings where status = 'live' and started_at < now() - interval '1 minute' loop
    perform private.end_if_empty(r.id);
  end loop;
end $$;
revoke all on function private.meeting_sweep() from public, anon, authenticated;

select cron.unschedule('meeting-sweep') where exists (select 1 from cron.job where jobname = 'meeting-sweep');
select cron.schedule('meeting-sweep', '* * * * *', 'select private.meeting_sweep()');
