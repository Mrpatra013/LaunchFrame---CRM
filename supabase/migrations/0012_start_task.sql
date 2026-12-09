-- LaunchFrame CRM — "Start" button: the assigned teammate moves their own task
-- from To do to In progress, and the time they started is recorded.
-- Run once in Supabase → SQL Editor, after 0011_direct_messages.sql.
--
-- • Only the task's assignee can start it, even without the "Edit any task" permission.
-- • Nobody else can press Start for them (the founder still moves tasks to Review/Done as usual).
-- • Moving a task back to To do clears the start time.

alter table public.tasks add column if not exists started_at timestamptz;

create function public.start_task(p_task uuid) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare t public.tasks;
begin
  select * into t from public.tasks where id = p_task;
  if not found or not public.is_member(t.workspace_id) then raise exception 'Task not found'; end if;
  if t.assignee_id is distinct from auth.uid() then raise exception 'Only the assigned teammate can start this task'; end if;
  if t.status <> 'todo' then raise exception 'This task has already been started'; end if;
  perform set_config('app.starting_task', 'on', true);
  update public.tasks set status = 'doing', started_at = now() where id = p_task returning started_at into t.started_at;
  return t.started_at;
end $$;
revoke execute on function public.start_task(uuid) from public, anon;
grant execute on function public.start_task(uuid) to authenticated;

-- started_at is only set by start_task (it can't be faked through a normal edit);
-- moving a task back to To do clears it.
create function public.tasks_keep_started() returns trigger
language plpgsql set search_path = '' as $$
begin
  if coalesce(current_setting('app.starting_task', true), '') <> 'on' then
    new.started_at := case when tg_op = 'UPDATE' then old.started_at end;
  end if;
  if new.status = 'todo' then new.started_at := null; end if;
  return new;
end $$;
create trigger tasks_keep_started before insert or update on public.tasks
  for each row execute function public.tasks_keep_started();
