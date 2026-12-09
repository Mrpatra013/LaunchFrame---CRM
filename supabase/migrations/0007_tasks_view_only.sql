-- LaunchFrame CRM: tasks are view-only without "Edit any task & change status".
-- Run once in Supabase → SQL Editor, after 0006.
--
-- Before: teammates could edit/move tasks assigned to them or created by them, and delete
-- tasks they created. Now editing, changing status and deleting all need the editAllTasks
-- permission (the owner always has it). Creating tasks is unchanged (createTasks).

drop policy if exists tasks_update on public.tasks;
create policy tasks_update on public.tasks for update to authenticated
  using (public.is_member(workspace_id) and public.has_perm(workspace_id, 'editAllTasks'))
  with check (
    public.is_member(workspace_id)
    and public.has_perm(workspace_id, 'editAllTasks')
    and (assignee_id is null or public.is_user_member(workspace_id, assignee_id))
  );

-- Re-assigning someone else still needs "Assign tasks", but only when the assignee
-- actually changes (so moving a task assigned to someone else is fine).
create or replace function public.tasks_check_reassign() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.assignee_id is distinct from old.assignee_id
     and new.assignee_id is not null and new.assignee_id <> auth.uid()
     and not public.has_perm(new.workspace_id, 'assignTasks') then
    raise exception 'You don''t have permission to assign tasks to others';
  end if;
  return new;
end $$;
drop trigger if exists tasks_check_reassign on public.tasks;
create trigger tasks_check_reassign before update on public.tasks
  for each row execute function public.tasks_check_reassign();

drop policy if exists tasks_delete on public.tasks;
create policy tasks_delete on public.tasks for delete to authenticated
  using (public.has_perm(workspace_id, 'editAllTasks'));
