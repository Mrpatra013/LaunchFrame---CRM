-- LaunchFrame CRM — initial schema
-- Paste this whole file into Supabase → SQL Editor → Run (once, on a fresh project).
--
-- Security model: every table has Row Level Security. Access is decided by
-- the caller's role in the workspace (owner/admin/manager/member/guest) and
-- the per-workspace permission grid stored in workspaces.role_perms.

-------------------------------------------------------------------------------
-- Tables
-------------------------------------------------------------------------------

create table public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  full_name   text not null default '',
  email       text not null,
  created_at  timestamptz not null default now()
);

create table public.workspaces (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(name) between 1 and 80),
  description text not null default '' check (char_length(description) <= 500),
  owner_id    uuid not null references public.profiles(id) on delete cascade,
  role_perms  jsonb not null default '{
    "admin":   {"manageMembers": true,  "manageChannels": true,  "createTasks": true,  "assignTasks": true,  "editAllTasks": true,  "viewTimeline": true},
    "manager": {"manageMembers": false, "manageChannels": true,  "createTasks": true,  "assignTasks": true,  "editAllTasks": true,  "viewTimeline": true},
    "member":  {"manageMembers": false, "manageChannels": false, "createTasks": true,  "assignTasks": false, "editAllTasks": false, "viewTimeline": true},
    "guest":   {"manageMembers": false, "manageChannels": false, "createTasks": false, "assignTasks": false, "editAllTasks": false, "viewTimeline": false}
  }'::jsonb,
  created_at  timestamptz not null default now()
);

create table public.workspace_members (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id      uuid not null references public.profiles(id) on delete cascade,
  role         text not null check (role in ('owner','admin','manager','member','guest')),
  joined_at    timestamptz not null default now(),
  primary key (workspace_id, user_id)
);
create index workspace_members_user_idx on public.workspace_members(user_id);

-- The invite id doubles as the secret token in the join link.
create table public.invites (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  email        text not null check (email = lower(email) and email like '%_@_%'),
  role         text not null check (role in ('admin','manager','member','guest')),
  invited_by   uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  created_at   timestamptz not null default now(),
  accepted_at  timestamptz,
  accepted_by  uuid references public.profiles(id) on delete set null
);
create unique index invites_one_open_per_email on public.invites(workspace_id, email) where accepted_at is null;
create index invites_email_idx on public.invites(email) where accepted_at is null;

create table public.channels (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  name         text not null check (name ~ '^[a-z0-9][a-z0-9-]{0,39}$'),
  topic        text not null default '' check (char_length(topic) <= 200),
  is_private   boolean not null default false,
  created_by   uuid references public.profiles(id) on delete set null,
  created_at   timestamptz not null default now(),
  unique (workspace_id, name)
);

create table public.messages (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  channel_id   uuid not null references public.channels(id) on delete cascade,
  user_id      uuid references public.profiles(id) on delete set null,
  body         text not null check (char_length(body) between 1 and 4000),
  created_at   timestamptz not null default now()
);
create index messages_channel_idx on public.messages(channel_id, created_at);
create index messages_ws_idx on public.messages(workspace_id, created_at desc);

create table public.tasks (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  title        text not null check (char_length(title) between 1 and 200),
  description  text not null default '',
  assignee_id  uuid references public.profiles(id) on delete set null,
  status       text not null default 'todo' check (status in ('todo','doing','review','done')),
  priority     text not null default 'medium' check (priority in ('low','medium','high','urgent')),
  start_date   date,
  due_date     date,
  created_by   uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at   timestamptz not null default now(),
  check (start_date is null or due_date is null or start_date <= due_date)
);
create index tasks_ws_idx on public.tasks(workspace_id);

-------------------------------------------------------------------------------
-- Helper functions (security definer so policies don't recurse)
-------------------------------------------------------------------------------

create function public.member_role(ws uuid) returns text
language sql stable security definer set search_path = '' as $$
  select role from public.workspace_members where workspace_id = ws and user_id = auth.uid()
$$;

create function public.is_member(ws uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.workspace_members where workspace_id = ws and user_id = auth.uid())
$$;

create function public.is_user_member(ws uuid, uid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.workspace_members where workspace_id = ws and user_id = uid)
$$;

create function public.has_perm(ws uuid, perm text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select case when m.role = 'owner' then true
                else coalesce((w.role_perms -> m.role ->> perm)::boolean, false) end
    from public.workspace_members m
    join public.workspaces w on w.id = m.workspace_id
    where m.workspace_id = ws and m.user_id = auth.uid()
  ), false)
$$;

create function public.shares_workspace(other uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.workspace_members a
    join public.workspace_members b on a.workspace_id = b.workspace_id
    where a.user_id = auth.uid() and b.user_id = other
  )
$$;

create function public.can_see_channel(ch uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.channels c
    where c.id = ch
      and public.is_member(c.workspace_id)
      and (not c.is_private or public.has_perm(c.workspace_id, 'manageChannels'))
  )
$$;

-------------------------------------------------------------------------------
-- Triggers
-------------------------------------------------------------------------------

-- New auth user → profile row
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, full_name, email)
  values (new.id,
          coalesce(nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''), split_part(new.email, '@', 1)),
          lower(new.email));
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Member removed → their tasks in that workspace become unassigned
create function public.handle_member_removed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.tasks set assignee_id = null
  where workspace_id = old.workspace_id and assignee_id = old.user_id;
  return old;
end $$;
create trigger on_member_removed after delete on public.workspace_members
  for each row execute function public.handle_member_removed();

-------------------------------------------------------------------------------
-- RPCs
-------------------------------------------------------------------------------

-- Create a workspace: caller becomes owner, #general is created.
create function public.create_workspace(p_name text, p_description text default '') returns uuid
language plpgsql security definer set search_path = '' as $$
declare ws_id uuid;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  insert into public.workspaces (name, description, owner_id)
  values (trim(p_name), coalesce(trim(p_description), ''), auth.uid())
  returning id into ws_id;
  insert into public.workspace_members (workspace_id, user_id, role) values (ws_id, auth.uid(), 'owner');
  insert into public.channels (workspace_id, name, topic, created_by)
  values (ws_id, 'general', 'Workspace-wide updates', auth.uid());
  return ws_id;
end $$;

-- Public details of an invite, for the join page (works before sign-in).
create function public.get_invite(token uuid)
returns table (workspace_name text, email text, role text, inviter_name text, accepted boolean)
language sql stable security definer set search_path = '' as $$
  select w.name, i.email, i.role, p.full_name, i.accepted_at is not null
  from public.invites i
  join public.workspaces w on w.id = i.workspace_id
  join public.profiles p on p.id = i.invited_by
  where i.id = token
$$;

-- Open invites addressed to the signed-in user's email.
create function public.my_invites()
returns table (id uuid, workspace_name text, role text, inviter_name text)
language sql stable security definer set search_path = '' as $$
  select i.id, w.name, i.role, p.full_name
  from public.invites i
  join public.workspaces w on w.id = i.workspace_id
  join public.profiles p on p.id = i.invited_by
  where i.accepted_at is null
    and i.email = (select lower(u.email) from auth.users u where u.id = auth.uid())
    and not public.is_member(i.workspace_id)
  order by i.created_at
$$;

-- Accept an invite: email must match the signed-in account.
create function public.accept_invite(token uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  inv public.invites;
  my_email text;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;

  select * into inv from public.invites where id = token for update;
  if not found then raise exception 'This invite link is not valid or was revoked.'; end if;

  if public.is_user_member(inv.workspace_id, auth.uid()) then
    return inv.workspace_id;
  end if;
  if inv.accepted_at is not null then raise exception 'This invite has already been used.'; end if;

  select lower(email) into my_email from auth.users where id = auth.uid();
  if my_email is distinct from inv.email then
    raise exception 'This invite was sent to %. Sign in with that email to accept it.', inv.email;
  end if;

  insert into public.workspace_members (workspace_id, user_id, role)
  values (inv.workspace_id, auth.uid(), inv.role);
  update public.invites set accepted_at = now(), accepted_by = auth.uid() where id = inv.id;
  return inv.workspace_id;
end $$;

revoke execute on function public.create_workspace(text, text) from public, anon;
revoke execute on function public.accept_invite(uuid) from public, anon;
revoke execute on function public.my_invites() from public, anon;
grant execute on function public.create_workspace(text, text) to authenticated;
grant execute on function public.accept_invite(uuid) to authenticated;
grant execute on function public.my_invites() to authenticated;
grant execute on function public.get_invite(uuid) to anon, authenticated;

-------------------------------------------------------------------------------
-- Row Level Security
-------------------------------------------------------------------------------

alter table public.profiles          enable row level security;
alter table public.workspaces        enable row level security;
alter table public.workspace_members enable row level security;
alter table public.invites           enable row level security;
alter table public.channels          enable row level security;
alter table public.messages          enable row level security;
alter table public.tasks             enable row level security;

-- profiles: yourself + people you share a workspace with
create policy profiles_select on public.profiles for select to authenticated
  using (id = auth.uid() or public.shares_workspace(id));
create policy profiles_update on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- workspaces: members read; only the owner edits or deletes (creation goes through create_workspace)
create policy workspaces_select on public.workspaces for select to authenticated
  using (public.is_member(id));
create policy workspaces_update on public.workspaces for update to authenticated
  using (public.member_role(id) = 'owner') with check (owner_id = auth.uid());
create policy workspaces_delete on public.workspaces for delete to authenticated
  using (public.member_role(id) = 'owner');

-- members: members read; managers of members change roles / remove (never the owner); anyone but the owner may leave
create policy members_select on public.workspace_members for select to authenticated
  using (public.is_member(workspace_id));
create policy members_update on public.workspace_members for update to authenticated
  using (role <> 'owner' and public.has_perm(workspace_id, 'manageMembers'))
  with check (role <> 'owner' and public.has_perm(workspace_id, 'manageMembers'));
create policy members_delete on public.workspace_members for delete to authenticated
  using (role <> 'owner' and (user_id = auth.uid() or public.has_perm(workspace_id, 'manageMembers')));

-- invites: only people who can manage members
create policy invites_select on public.invites for select to authenticated
  using (public.has_perm(workspace_id, 'manageMembers'));
create policy invites_insert on public.invites for insert to authenticated
  with check (public.has_perm(workspace_id, 'manageMembers') and invited_by = auth.uid() and accepted_at is null);
create policy invites_delete on public.invites for delete to authenticated
  using (public.has_perm(workspace_id, 'manageMembers') and accepted_at is null);

-- channels: members read (private ones only if you can manage channels)
create policy channels_select on public.channels for select to authenticated
  using (public.is_member(workspace_id) and (not is_private or public.has_perm(workspace_id, 'manageChannels')));
create policy channels_insert on public.channels for insert to authenticated
  with check (public.has_perm(workspace_id, 'manageChannels') and created_by = auth.uid());
create policy channels_update on public.channels for update to authenticated
  using (public.has_perm(workspace_id, 'manageChannels')) with check (public.has_perm(workspace_id, 'manageChannels'));
create policy channels_delete on public.channels for delete to authenticated
  using (public.has_perm(workspace_id, 'manageChannels'));

-- messages: anyone who can see the channel reads and posts as themselves
create policy messages_select on public.messages for select to authenticated
  using (public.can_see_channel(channel_id));
create policy messages_insert on public.messages for insert to authenticated
  with check (
    user_id = auth.uid()
    and public.can_see_channel(channel_id)
    and workspace_id = (select c.workspace_id from public.channels c where c.id = channel_id)
  );
create policy messages_delete on public.messages for delete to authenticated
  using (user_id = auth.uid());

-- tasks
create policy tasks_select on public.tasks for select to authenticated
  using (public.is_member(workspace_id)
         and (public.has_perm(workspace_id, 'viewTimeline') or assignee_id = auth.uid() or created_by = auth.uid()));
create policy tasks_insert on public.tasks for insert to authenticated
  with check (
    public.has_perm(workspace_id, 'createTasks')
    and created_by = auth.uid()
    and (assignee_id is null or assignee_id = auth.uid() or public.has_perm(workspace_id, 'assignTasks'))
    and (assignee_id is null or public.is_user_member(workspace_id, assignee_id))
  );
create policy tasks_update on public.tasks for update to authenticated
  using (public.is_member(workspace_id)
         and (public.has_perm(workspace_id, 'editAllTasks') or assignee_id = auth.uid() or created_by = auth.uid()))
  with check (
    public.is_member(workspace_id)
    and (assignee_id is null or assignee_id = auth.uid() or public.has_perm(workspace_id, 'assignTasks'))
    and (assignee_id is null or public.is_user_member(workspace_id, assignee_id))
  );
create policy tasks_delete on public.tasks for delete to authenticated
  using (public.has_perm(workspace_id, 'editAllTasks') or created_by = auth.uid());

-------------------------------------------------------------------------------
-- Realtime (live chat, task board, member list)
-------------------------------------------------------------------------------

alter table public.messages          replica identity full;
alter table public.tasks             replica identity full;
alter table public.channels          replica identity full;
alter table public.workspace_members replica identity full;
alter table public.invites           replica identity full;

alter publication supabase_realtime add table
  public.messages, public.tasks, public.channels, public.workspace_members, public.invites, public.workspaces;
