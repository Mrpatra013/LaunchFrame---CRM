-- Private messages belong to one workspace.
--
-- Each workspace is a private space: its Inbox shows only conversations had in that
-- workspace, with that workspace's members. Chatting with the same person in another
-- workspace is a separate conversation there.
--
-- Messages sent before this change go to the oldest workspace the two people share
-- (where they were talking before any newer workspace existed).

alter table public.direct_messages
  add column if not exists workspace_id uuid references public.workspaces(id) on delete cascade;

-- is this person a member of that workspace? (security definer: usable inside policies)
create or replace function public.is_ws_member(p_ws uuid, p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.workspace_members where workspace_id = p_ws and user_id = p_user);
$$;
revoke all on function public.is_ws_member(uuid, uuid) from public, anon;
grant execute on function public.is_ws_member(uuid, uuid) to authenticated;

-- old messages → oldest shared workspace
update public.direct_messages d set workspace_id = (
  select w.id from public.workspaces w
  where public.is_ws_member(w.id, d.sender_id) and public.is_ws_member(w.id, d.recipient_id)
  order by w.created_at, w.id limit 1
) where d.workspace_id is null;
-- no shared workspace left (someone was removed): oldest workspace of either person
update public.direct_messages d set workspace_id = (
  select m.workspace_id from public.workspace_members m join public.workspaces w on w.id = m.workspace_id
  where m.user_id in (d.sender_id, d.recipient_id) order by w.created_at, w.id limit 1
) where d.workspace_id is null;
alter table public.direct_messages alter column workspace_id set not null;

create index if not exists direct_messages_ws on public.direct_messages (workspace_id, created_at desc);

-- an older app version that doesn't say which workspace → the oldest one you both share
create or replace function private.dm_default_workspace() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.workspace_id is null then
    new.workspace_id := (
      select w.id from public.workspaces w
      where public.is_ws_member(w.id, new.sender_id) and public.is_ws_member(w.id, new.recipient_id)
      order by w.created_at, w.id limit 1
    );
  end if;
  return new;
end $$;
drop trigger if exists direct_messages_default_ws on public.direct_messages;
create trigger direct_messages_default_ws before insert on public.direct_messages
  for each row execute function private.dm_default_workspace();

-- sending: both of you must be in the workspace it's sent in
drop policy if exists dm_insert on public.direct_messages;
create policy dm_insert on public.direct_messages for insert to authenticated
  with check (
    sender_id = auth.uid() and read_at is null and recipient_id <> auth.uid()
    and public.is_ws_member(workspace_id, auth.uid())
    and public.is_ws_member(workspace_id, recipient_id)
  );

-- reading: per workspace conversation
drop function if exists public.mark_dm_read(uuid);
create or replace function public.mark_dm_read(p_other uuid, p_ws uuid default null) returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  update public.direct_messages set read_at = now()
  where recipient_id = auth.uid() and sender_id = p_other and read_at is null
    and (p_ws is null or workspace_id = p_ws);
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function public.mark_dm_read(uuid, uuid) from public, anon;
grant execute on function public.mark_dm_read(uuid, uuid) to authenticated;

-- replies stay inside the same workspace conversation
create or replace function private.check_dm_reply() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.reply_to is not null and not exists (
    select 1 from public.direct_messages o where o.id = new.reply_to
      and o.workspace_id = new.workspace_id
      and ((o.sender_id = new.sender_id and o.recipient_id = new.recipient_id)
        or (o.sender_id = new.recipient_id and o.recipient_id = new.sender_id))
  ) then
    raise exception 'You can only reply to a message in the same conversation';
  end if;
  return new;
end $$;
