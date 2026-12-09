-- LaunchFrame CRM — private use: one owner, teammate logins created by the owner.
-- Run once in Supabase → SQL Editor, after 0001_init.sql.
--
-- • Invites are removed.
-- • profiles get a unique username (teammates) and an is_owner flag.
--   The very first account in the project becomes the owner automatically.
-- • Only the owner can create workspaces.
-- • Teammate accounts are created by the `manage-member` edge function
--   (it needs the service-role key, which never reaches the browser).

-------------------------------------------------------------------------------
-- Drop invites
-------------------------------------------------------------------------------
alter publication supabase_realtime drop table public.invites;
drop function if exists public.accept_invite(uuid);
drop function if exists public.my_invites();
drop function if exists public.get_invite(uuid);
drop table if exists public.invites;

-------------------------------------------------------------------------------
-- Profiles: username + owner flag
-------------------------------------------------------------------------------
alter table public.profiles
  add column username text unique check (username ~ '^[a-z0-9][a-z0-9._-]{2,29}$'),
  add column is_owner boolean not null default false;

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, full_name, email, username, is_owner)
  values (
    new.id,
    coalesce(nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
             nullif(new.raw_user_meta_data ->> 'username', ''),
             split_part(new.email, '@', 1)),
    lower(new.email),
    nullif(lower(new.raw_user_meta_data ->> 'username'), ''),
    -- first account ever = the owner
    not exists (select 1 from public.profiles)
  );
  return new;
end $$;

-- Users may only edit their display name (never is_owner / username / email).
revoke update on public.profiles from authenticated, anon;
grant update (full_name) on public.profiles to authenticated;

create function public.is_app_owner() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select is_owner from public.profiles where id = auth.uid()), false)
$$;

-------------------------------------------------------------------------------
-- Only the owner creates workspaces
-------------------------------------------------------------------------------
create or replace function public.create_workspace(p_name text, p_description text default '') returns uuid
language plpgsql security definer set search_path = '' as $$
declare ws_id uuid;
begin
  if not public.is_app_owner() then raise exception 'Only the owner can create workspaces'; end if;
  insert into public.workspaces (name, description, owner_id)
  values (trim(p_name), coalesce(trim(p_description), ''), auth.uid())
  returning id into ws_id;
  insert into public.workspace_members (workspace_id, user_id, role) values (ws_id, auth.uid(), 'owner');
  insert into public.channels (workspace_id, name, topic, created_by)
  values (ws_id, 'general', 'Workspace-wide updates', auth.uid());
  return ws_id;
end $$;
revoke execute on function public.create_workspace(text, text) from public, anon;
grant execute on function public.create_workspace(text, text) to authenticated;

-- The permission grid's "manageMembers" now means: change roles & remove people.
-- Creating logins is owner-only (enforced in the edge function).
