-- Reply to a particular message (like WhatsApp).
--
-- reply_to points at the message being answered. It must be in the same place:
--   • channel messages → a message in the same channel
--   • private messages → a message in the same two-person conversation
-- If the original is deleted later, reply_to becomes empty and the quote disappears.

alter table public.messages
  add column if not exists reply_to uuid references public.messages(id) on delete set null;
alter table public.direct_messages
  add column if not exists reply_to uuid references public.direct_messages(id) on delete set null;

create or replace function private.check_message_reply() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.reply_to is not null and not exists (
    select 1 from public.messages o where o.id = new.reply_to and o.channel_id = new.channel_id
  ) then
    raise exception 'You can only reply to a message in the same channel';
  end if;
  return new;
end $$;
drop trigger if exists messages_check_reply on public.messages;
create trigger messages_check_reply before insert or update of reply_to on public.messages
  for each row execute function private.check_message_reply();

create or replace function private.check_dm_reply() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.reply_to is not null and not exists (
    select 1 from public.direct_messages o where o.id = new.reply_to
      and ((o.sender_id = new.sender_id and o.recipient_id = new.recipient_id)
        or (o.sender_id = new.recipient_id and o.recipient_id = new.sender_id))
  ) then
    raise exception 'You can only reply to a message in the same conversation';
  end if;
  return new;
end $$;
drop trigger if exists direct_messages_check_reply on public.direct_messages;
create trigger direct_messages_check_reply before insert or update of reply_to on public.direct_messages
  for each row execute function private.check_dm_reply();
