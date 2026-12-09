-- LaunchFrame CRM: emoji reactions on chat messages (like WhatsApp).
-- Run once in Supabase → SQL Editor, after 0007.
--
-- • One reaction per person per message. Picking the same emoji again removes it;
--   picking a different one replaces it.
-- • Rows are written only by react_to_message(), so nobody can react as someone else.
-- • Anyone who can see the channel can see the reactions.

create table public.message_reactions (
  message_id   uuid not null references public.messages(id) on delete cascade,
  user_id      uuid not null references public.profiles(id) on delete cascade,
  channel_id   uuid not null references public.channels(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  emoji        text not null check (char_length(emoji) between 1 and 8 and emoji !~ '[[:alnum:][:space:]<>&"'']'),
  created_at   timestamptz not null default now(),
  primary key (message_id, user_id)
);
create index message_reactions_ws_idx on public.message_reactions(workspace_id);

alter table public.message_reactions enable row level security;
create policy message_reactions_select on public.message_reactions for select to authenticated
  using (public.can_see_channel(channel_id));
revoke insert, update, delete on public.message_reactions from authenticated, anon;

-- Returns the caller's reaction after the change (null = removed).
create function public.react_to_message(p_message uuid, p_emoji text) returns text
language plpgsql security definer set search_path = '' as $$
declare m record; cur text;
begin
  select id, channel_id, workspace_id into m from public.messages where id = p_message;
  if m.id is null or auth.uid() is null or not public.can_see_channel(m.channel_id) then
    raise exception 'Message not found';
  end if;
  select emoji into cur from public.message_reactions where message_id = p_message and user_id = auth.uid();
  if p_emoji is null or p_emoji = '' or p_emoji = cur then
    delete from public.message_reactions where message_id = p_message and user_id = auth.uid();
    return null;
  end if;
  insert into public.message_reactions (message_id, user_id, channel_id, workspace_id, emoji)
  values (p_message, auth.uid(), m.channel_id, m.workspace_id, p_emoji)
  on conflict (message_id, user_id) do update set emoji = excluded.emoji, created_at = now();
  return p_emoji;
end $$;
revoke execute on function public.react_to_message(uuid, text) from public, anon;
grant execute on function public.react_to_message(uuid, text) to authenticated;

alter table public.message_reactions replica identity full;
alter publication supabase_realtime add table public.message_reactions;
