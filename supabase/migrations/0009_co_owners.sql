-- LaunchFrame CRM: co-owners. Run once in Supabase → SQL Editor, after 0008.
--
-- • The workspace's creator (workspaces.owner_id) is the MAIN owner.
-- • The main owner can make any teammate a co-owner (role 'owner') or take it away.
-- • Co-owners have every permission in that workspace and can manage teammates,
--   but can't change or remove owners, change who the main owner is, or delete the workspace.
-- • Nobody can remove or demote the main owner.

-- Main owner only: make someone a co-owner, or turn a co-owner back into a teammate.
create function public.set_member_owner(p_ws uuid, p_user uuid, p_owner boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.workspaces where id = p_ws and owner_id = auth.uid()) then
    raise exception 'Only the main owner can change who is an owner';
  end if;
  if p_user = auth.uid() then raise exception 'You''re the main owner'; end if;
  update public.workspace_members set role = case when p_owner then 'owner' else 'member' end
  where workspace_id = p_ws and user_id = p_user;
  if not found then raise exception 'They''re not in this workspace'; end if;
end $$;
revoke execute on function public.set_member_owner(uuid, uuid, boolean) from public, anon;
grant execute on function public.set_member_owner(uuid, uuid, boolean) to authenticated;

-- Owners (main or co-) edit teammates; nobody edits an owner row directly.
drop policy if exists members_update on public.workspace_members;
create policy members_update on public.workspace_members for update to authenticated
  using (role <> 'owner' and public.member_role(workspace_id) = 'owner')
  with check (role = 'member' and public.member_role(workspace_id) = 'owner');

-- Owners remove teammates; anyone except the main owner may leave.
drop policy if exists members_delete on public.workspace_members;
create policy members_delete on public.workspace_members for delete to authenticated
  using (
    (role <> 'owner' and public.member_role(workspace_id) = 'owner')
    or (user_id = auth.uid()
        and not exists (select 1 from public.workspaces w where w.id = workspace_id and w.owner_id = auth.uid()))
  );

-- Any owner can rename / describe the workspace; the main owner can never be changed.
drop policy if exists workspaces_update on public.workspaces;
create policy workspaces_update on public.workspaces for update to authenticated
  using (public.member_role(id) = 'owner') with check (public.member_role(id) = 'owner');

create or replace function public.workspaces_keep_owner() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.owner_id is distinct from old.owner_id then
    raise exception 'The main owner of a workspace can''t be changed';
  end if;
  return new;
end $$;
drop trigger if exists workspaces_keep_owner on public.workspaces;
create trigger workspaces_keep_owner before update on public.workspaces
  for each row execute function public.workspaces_keep_owner();

-- Only the main owner deletes the workspace.
drop policy if exists workspaces_delete on public.workspaces;
create policy workspaces_delete on public.workspaces for delete to authenticated
  using (owner_id = auth.uid());
