-- LaunchFrame CRM — Inbox: private one-to-one messages.
-- Run once in Supabase → SQL Editor, after 0010_cofounder_view.sql.
--
-- • A direct message is readable ONLY by its sender and its recipient. Nobody else,
--   not the Founder or co-founders either, can see it through the app.
-- • You can message anyone you share a workspace with.
-- • The sender can delete their own message within 5 hours (like channels).
-- • Read receipts: the recipient marks a conversation read with mark_dm_read().

create table public.direct_messages (
  id           uuid primary key default gen_random_uuid(),
  sender_id    uuid not null references public.profiles(id) on delete cascade,
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  body         text not null check (char_length(body) between 1 and 4000),
  created_at   timestamptz not null default now(),
  read_at      timestamptz,
  check (sender_id <> recipient_id)
);
create index direct_messages_pair on public.direct_messages
  (least(sender_id, recipient_id), greatest(sender_id, recipient_id), created_at desc);
create index direct_messages_unread on public.direct_messages (recipient_id) where read_at is null;

alter table public.direct_messages enable row level security;

create policy dm_select on public.direct_messages for select to authenticated
  using (auth.uid() = sender_id or auth.uid() = recipient_id);

create policy dm_insert on public.direct_messages for insert to authenticated
  with check (sender_id = auth.uid() and read_at is null and public.shares_workspace(recipient_id));

create policy dm_delete on public.direct_messages for delete to authenticated
  using (sender_id = auth.uid() and created_at > now() - interval '5 hours');

-- No direct updates; reading goes through mark_dm_read.
revoke update on public.direct_messages from authenticated, anon;
revoke all on public.direct_messages from anon;

create function public.mark_dm_read(p_other uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  update public.direct_messages set read_at = now()
  where recipient_id = auth.uid() and sender_id = p_other and read_at is null;
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function public.mark_dm_read(uuid) from public, anon;
grant execute on function public.mark_dm_read(uuid) to authenticated;

-- You can still see the name of someone you've talked to, even after they leave your workspaces.
create policy profiles_select_dm on public.profiles for select to authenticated
  using (exists (
    select 1 from public.direct_messages d
    where (d.sender_id = auth.uid() and d.recipient_id = profiles.id)
       or (d.recipient_id = auth.uid() and d.sender_id = profiles.id)
  ));

alter publication supabase_realtime add table public.direct_messages;
