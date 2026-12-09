-- LaunchFrame CRM: no roles. Each teammate has their own permissions,
-- set by the owner per workspace. Run once in Supabase → SQL Editor, after 0002.
--
-- • workspace_members.perms (jsonb) holds that teammate's permissions.
-- • role is now just 'owner' or 'member'. The owner always has every permission.
-- • Only the owner can change a teammate's permissions or remove them.
--   Teammates can still leave a workspace themselves.

alter table public.workspace_members
  add column perms jsonb not null default '{}'::jsonb;

-- Carry over what each existing teammate's role allowed.
update public.workspace_members m
set perms = coalesce(w.role_perms -> m.role, '{}'::jsonb) - 'manageMembers'
from public.workspaces w
where w.id = m.workspace_id and m.role <> 'owner';

update public.workspace_members set role = 'member' where role <> 'owner';
alter table public.workspace_members drop constraint if exists workspace_members_role_check;
alter table public.workspace_members add constraint workspace_members_role_check check (role in ('owner', 'member'));

-- Permission check: the owner can do everything; anyone else only what's in their own perms.
create or replace function public.has_perm(ws uuid, perm text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select case when m.role = 'owner' then true
                else coalesce((m.perms ->> perm)::boolean, false) end
    from public.workspace_members m
    where m.workspace_id = ws and m.user_id = auth.uid()
  ), false)
$$;

-- Only the owner edits or removes teammates; anyone but the owner may leave.
drop policy if exists members_update on public.workspace_members;
create policy members_update on public.workspace_members for update to authenticated
  using (role <> 'owner' and public.member_role(workspace_id) = 'owner')
  with check (role = 'member' and public.member_role(workspace_id) = 'owner');

drop policy if exists members_delete on public.workspace_members;
create policy members_delete on public.workspace_members for delete to authenticated
  using (role <> 'owner' and (user_id = auth.uid() or public.member_role(workspace_id) = 'owner'));

-- The old per-role grid is no longer used.
alter table public.workspaces drop column if exists role_perms;
