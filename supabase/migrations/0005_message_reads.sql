-- LaunchFrame CRM: "seen" receipts for chat messages (like WhatsApp's message info).
-- Run once in Supabase → SQL Editor, after 0004.
--
-- • message_reads has one row per (message, person who saw it), with the time they first saw it.
-- • Rows are written only by mark_channel_read(), which marks every message in a channel
--   (except your own) as seen by you. Nobody can write or fake rows directly.
-- • Anyone who can see the channel can see who has read its messages.

create table public.message_reads (
  message_id   uuid not null references public.messages(id) on delete cascade,
  user_id      uuid not null references public.profiles(id) on delete cascade,
  channel_id   uuid not null references public.channels(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  seen_at      timestamptz not null default now(),
  primary key (message_id, user_id)
);
create index message_reads_ws_idx on public.message_reads(workspace_id);
create index message_reads_channel_user_idx on public.message_reads(channel_id, user_id);

alter table public.message_reads enable row level security;
create policy message_reads_select on public.message_reads for select to authenticated
  using (public.can_see_channel(channel_id));
-- no insert / update / delete policies: writes go through mark_channel_read only
revoke insert, update, delete on public.message_reads from authenticated, anon;

create function public.mark_channel_read(p_channel uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  if auth.uid() is null or not public.can_see_channel(p_channel) then return 0; end if;
  insert into public.message_reads (message_id, user_id, channel_id, workspace_id)
  select m.id, auth.uid(), m.channel_id, m.workspace_id
  from public.messages m
  where m.channel_id = p_channel and m.user_id is distinct from auth.uid()
  on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function public.mark_channel_read(uuid) from public, anon;
grant execute on function public.mark_channel_read(uuid) to authenticated;

alter table public.message_reads replica identity full;
alter publication supabase_realtime add table public.message_reads;
