-- 0024 Client portal: clients sign in and get their own workspace.
--
-- • A client is a workspace member with role 'client' (logins are made by the manage-member
--   Edge Function, founders only). clients.user_id / clients.workspace_id link the invoice
--   client record to that login and workspace.
-- • Their workspace has two special channels: 'work' (client, founders, assigned teammates)
--   and 'founders' (client and founders only). Clients see no other channels.
-- • Tasks: clients add To do tasks (unassigned) and approve or send back work in Review via
--   client_review_task(). In a client workspace only founders move tasks to Review or Delivered
--   (status 'review' / 'done'); done_at records when a task was delivered.
-- • Clients read their own issued invoices, and can't send private messages.

-- roles ---------------------------------------------------------------------------------------
alter table public.workspace_members drop constraint if exists workspace_members_role_check;
alter table public.workspace_members add constraint workspace_members_role_check check (role in ('owner', 'member', 'client'));

create or replace function public.is_client_in(ws uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.workspace_members where workspace_id = ws and user_id = auth.uid() and role = 'client')
$$;
create or replace function public.ws_has_client(ws uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.workspace_members where workspace_id = ws and role = 'client')
$$;
create or replace function public.is_client_user() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.workspace_members where user_id = auth.uid() and role = 'client')
$$;
create or replace function public.is_client_account(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.workspace_members where user_id = p_user and role = 'client')
$$;
create or replace function public.is_ws_owner(ws uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.workspace_members where workspace_id = ws and user_id = auth.uid() and role = 'owner')
$$;
revoke all on function public.is_client_in(uuid), public.ws_has_client(uuid), public.is_client_user(), public.is_client_account(uuid), public.is_ws_owner(uuid) from public, anon;
grant execute on function public.is_client_in(uuid), public.ws_has_client(uuid), public.is_client_user(), public.is_client_account(uuid), public.is_ws_owner(uuid) to authenticated;

-- clients ↔ login ↔ workspace ------------------------------------------------------------------
alter table public.clients add column if not exists user_id uuid unique references public.profiles(id) on delete set null;
alter table public.clients add column if not exists workspace_id uuid unique references public.workspaces(id) on delete set null;

-- a client reads their own record and their issued invoices (founders keep full access from 0022)
drop policy if exists clients_self_select on public.clients;
create policy clients_self_select on public.clients for select to authenticated using (user_id = auth.uid());
drop policy if exists invoices_client_select on public.invoices;
create policy invoices_client_select on public.invoices for select to authenticated
  using (status <> 'draft' and client_id is not null
         and exists (select 1 from public.clients c where c.id = client_id and c.user_id = auth.uid()));

-- channels --------------------------------------------------------------------------------------
alter table public.channels add column if not exists kind text not null default 'normal';
alter table public.channels drop constraint if exists channels_kind_check;
alter table public.channels add constraint channels_kind_check check (kind in ('normal', 'work', 'founders'));
create unique index if not exists channels_one_kind on public.channels (workspace_id, kind) where kind <> 'normal';

-- who sees a channel: 'work' every member; 'founders' the founders and the client;
-- normal channels as before, but never the client
create or replace function public.channel_visible(p_ws uuid, p_private boolean, p_kind text) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_member(p_ws) and case
    when p_kind = 'work' then true
    when p_kind = 'founders' then exists (select 1 from public.workspace_members m
      where m.workspace_id = p_ws and m.user_id = auth.uid() and m.role in ('owner', 'client'))
    else not public.is_client_in(p_ws) and (not p_private or public.has_perm(p_ws, 'manageChannels'))
  end
$$;
revoke all on function public.channel_visible(uuid, boolean, text) from public, anon;
grant execute on function public.channel_visible(uuid, boolean, text) to authenticated;

create or replace function public.can_see_channel(ch uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.channels c where c.id = ch and public.channel_visible(c.workspace_id, c.is_private, c.kind))
$$;

drop policy if exists channels_select on public.channels;
create policy channels_select on public.channels for select to authenticated
  using (public.channel_visible(workspace_id, is_private, kind));

-- Work and Founders keep their name and can't be deleted (except with their workspace)
create or replace function private.channels_keep_kind() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    if old.kind <> 'normal' and exists (select 1 from public.workspaces where id = old.workspace_id) then
      raise exception 'The % channel can''t be deleted', old.kind;
    end if;
    return old;
  end if;
  if old.kind <> 'normal' and (new.name is distinct from old.name or new.kind is distinct from old.kind) then
    raise exception 'The % channel can''t be renamed', old.kind;
  end if;
  new.kind := old.kind;
  return new;
end $$;
drop trigger if exists channels_keep_kind on public.channels;
create trigger channels_keep_kind before update or delete on public.channels
  for each row execute function private.channels_keep_kind();

-- tasks -----------------------------------------------------------------------------------------
alter table public.tasks add column if not exists done_at timestamptz;
update public.tasks set done_at = created_at where status = 'done' and done_at is null;
create index if not exists tasks_done_at on public.tasks (workspace_id, done_at) where done_at is not null;

create or replace function private.tasks_client_rules() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- a client adds To do tasks; founders pick who does them
  if tg_op = 'INSERT' and public.is_client_in(new.workspace_id) then
    new.assignee_id := null;
    new.status := 'todo';
  end if;
  -- in a client workspace only founders (or the client's own review) put work in Review or Delivered
  if auth.uid() is not null
     and new.status in ('review', 'done')
     and (tg_op = 'INSERT' or new.status is distinct from old.status)
     and public.ws_has_client(new.workspace_id)
     and not public.is_ws_owner(new.workspace_id)
     and coalesce(current_setting('app.client_review', true), '') <> 'on' then
    raise exception 'Only the founders can move a task to Review or Delivered';
  end if;
  -- when it was delivered
  if new.status = 'done' then
    new.done_at := case when tg_op = 'UPDATE' and old.status = 'done' then coalesce(old.done_at, now()) else now() end;
  else
    new.done_at := null;
  end if;
  return new;
end $$;
drop trigger if exists tasks_client_rules on public.tasks;
create trigger tasks_client_rules before insert or update on public.tasks
  for each row execute function private.tasks_client_rules();

-- the client approves work in Review (→ Delivered) or asks for revisions (→ In progress, with a note in Work)
create or replace function public.client_review_task(p_task uuid, p_approve boolean, p_note text default '') returns text
language plpgsql security definer set search_path = '' as $$
declare t public.tasks; ch uuid; note text := left(btrim(coalesce(p_note, '')), 1500);
begin
  select * into t from public.tasks where id = p_task;
  if not found or not public.is_client_in(t.workspace_id) then raise exception 'Task not found'; end if;
  if t.status <> 'review' then raise exception 'This task isn''t waiting for your review'; end if;
  perform set_config('app.client_review', 'on', true);
  if p_approve then
    update public.tasks set status = 'done' where id = p_task;
    perform set_config('app.client_review', '', true);
    return 'done';
  end if;
  update public.tasks set status = 'doing' where id = p_task;
  perform set_config('app.client_review', '', true);
  select id into ch from public.channels where workspace_id = t.workspace_id and kind = 'work';
  if ch is not null then
    insert into public.messages (workspace_id, channel_id, user_id, body)
    values (t.workspace_id, ch, auth.uid(),
            left('Revisions requested on “' || t.title || '”' || case when note <> '' then E':\n' || note else '' end, 4000));
  end if;
  return 'doing';
end $$;
revoke execute on function public.client_review_task(uuid, boolean, text) from public, anon;
grant execute on function public.client_review_task(uuid, boolean, text) to authenticated;

-- private messages: clients talk to the founders in their Founders channel instead
drop policy if exists dm_insert on public.direct_messages;
create policy dm_insert on public.direct_messages for insert to authenticated
  with check (
    sender_id = auth.uid() and read_at is null and recipient_id <> auth.uid()
    and public.is_ws_member(workspace_id, auth.uid())
    and public.is_ws_member(workspace_id, recipient_id)
    and not public.is_client_user()
    and not public.is_client_account(recipient_id)
  );
