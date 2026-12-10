-- Edit your own messages, within 15 minutes of sending them.
--
-- Nobody can update messages directly (no UPDATE policy on messages; UPDATE revoked on
-- direct_messages). Edits go only through these two functions, which check:
--   • it's your message
--   • it was sent less than 15 minutes ago
--   • the new text is 1–4000 characters
-- edited_at marks the message as "edited" in the app. Edits don't send notifications.

alter table public.messages        add column if not exists edited_at timestamptz;
alter table public.direct_messages add column if not exists edited_at timestamptz;

-- channel message
create or replace function public.edit_message(p_id uuid, p_body text) returns void
language plpgsql security definer set search_path = '' as $$
declare m public.messages;
begin
  select * into m from public.messages where id = p_id;
  if m.id is null or m.user_id is distinct from auth.uid() or not public.is_member(m.workspace_id) then
    raise exception 'You can only edit your own messages';
  end if;
  if m.created_at < now() - interval '15 minutes' then
    raise exception 'Messages can only be edited for 15 minutes after sending';
  end if;
  p_body := btrim(coalesce(p_body, ''));
  if char_length(p_body) not between 1 and 4000 then raise exception 'Message can’t be empty'; end if;
  if p_body = m.body then return; end if;
  update public.messages set body = p_body, edited_at = now() where id = p_id;
end $$;

-- private message
create or replace function public.edit_dm(p_id uuid, p_body text) returns void
language plpgsql security definer set search_path = '' as $$
declare d public.direct_messages;
begin
  select * into d from public.direct_messages where id = p_id;
  if d.id is null or d.sender_id is distinct from auth.uid() then
    raise exception 'You can only edit your own messages';
  end if;
  if d.created_at < now() - interval '15 minutes' then
    raise exception 'Messages can only be edited for 15 minutes after sending';
  end if;
  p_body := btrim(coalesce(p_body, ''));
  if char_length(p_body) not between 1 and 4000 then raise exception 'Message can’t be empty'; end if;
  if p_body = d.body then return; end if;
  update public.direct_messages set body = p_body, edited_at = now() where id = p_id;
end $$;

revoke all on function public.edit_message(uuid, text) from public, anon;
revoke all on function public.edit_dm(uuid, text) from public, anon;
grant execute on function public.edit_message(uuid, text) to authenticated;
grant execute on function public.edit_dm(uuid, text) to authenticated;
