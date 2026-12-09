-- LaunchFrame CRM — co-founders get the founder's view and can create workspaces.
-- Run once in Supabase → SQL Editor, after 0009_co_owners.sql.
--
-- • profiles.is_founder marks the one Founder (the first account).
-- • profiles.is_owner now means "founder view": the Founder, plus anyone who is a
--   co-founder somewhere. It's kept in sync by set_member_owner.
-- • Workspaces a co-founder creates still belong to the Founder (owner_id), with the
--   creator as co-founder, so the Founder stays the only one who picks co-founders
--   and deletes workspaces.

alter table public.profiles add column if not exists is_founder boolean not null default false;

-- The Founder is the first account ever made.
update public.profiles set is_founder = true
where id = (select id from public.profiles order by created_at, id limit 1)
  and not exists (select 1 from public.profiles where is_founder);

create unique index if not exists profiles_one_founder on public.profiles (is_founder) where is_founder;

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare first boolean := not exists (select 1 from public.profiles);
begin
  insert into public.profiles (id, full_name, email, username, is_owner, is_founder)
  values (
    new.id,
    coalesce(nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
             nullif(new.raw_user_meta_data ->> 'username', ''),
             split_part(new.email, '@', 1)),
    lower(new.email),
    nullif(lower(new.raw_user_meta_data ->> 'username'), ''),
    first,
    first
  );
  return new;
end $$;

-- Founder view = the Founder or a co-founder somewhere (fix up existing data).
update public.profiles p set is_owner = (
  p.is_founder or exists (select 1 from public.workspace_members m where m.user_id = p.id and m.role = 'owner')
);

create or replace function public.create_workspace(p_name text, p_description text default '') returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  ws_id uuid;
  founder uuid := (select id from public.profiles where is_founder);
begin
  if not public.is_app_owner() then raise exception 'Only the founder and co-founders can create workspaces'; end if;
  founder := coalesce(founder, auth.uid());
  insert into public.workspaces (name, description, owner_id)
  values (trim(p_name), coalesce(trim(p_description), ''), founder)
  returning id into ws_id;
  insert into public.workspace_members (workspace_id, user_id, role) values (ws_id, founder, 'owner');
  if auth.uid() <> founder then
    insert into public.workspace_members (workspace_id, user_id, role) values (ws_id, auth.uid(), 'owner');
  end if;
  insert into public.channels (workspace_id, name, topic, created_by)
  values (ws_id, 'general', 'Workspace-wide updates', auth.uid());
  return ws_id;
end $$;

create or replace function public.set_member_owner(p_ws uuid, p_user uuid, p_owner boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.workspaces where id = p_ws and owner_id = auth.uid()) then
    raise exception 'Only the founder can choose co-founders';
  end if;
  if p_user = auth.uid() then raise exception 'You''re the founder'; end if;
  update public.workspace_members set role = case when p_owner then 'owner' else 'member' end
  where workspace_id = p_ws and user_id = p_user;
  if not found then raise exception 'They''re not in this workspace'; end if;
  update public.profiles p set is_owner = (
    p.is_founder or exists (select 1 from public.workspace_members m where m.user_id = p.id and m.role = 'owner')
  ) where p.id = p_user;
end $$;

-- Someone removed from a workspace may lose their last co-founder seat.
create or replace function public.handle_member_removed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.tasks set assignee_id = null
  where workspace_id = old.workspace_id and assignee_id = old.user_id;
  update public.profiles p set is_owner = (
    p.is_founder or exists (select 1 from public.workspace_members m where m.user_id = p.id and m.role = 'owner')
  ) where p.id = old.user_id;
  return old;
end $$;
