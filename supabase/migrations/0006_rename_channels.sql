-- LaunchFrame CRM: "Rename channels" permission. Run once in Supabase → SQL Editor, after 0005.
--
-- • New per-teammate permission key: renameChannels.
-- • rename_channel() renames a channel the caller can see, if they're the owner or have
--   renameChannels or manageChannels. It changes only the name, nothing else.

create function public.rename_channel(p_channel uuid, p_name text) returns text
language plpgsql security definer set search_path = '' as $$
declare ws uuid; clean text;
begin
  select workspace_id into ws from public.channels where id = p_channel;
  if ws is null or not public.can_see_channel(p_channel) then
    raise exception 'Channel not found';
  end if;
  if not (public.has_perm(ws, 'renameChannels') or public.has_perm(ws, 'manageChannels')) then
    raise exception 'You don''t have permission to rename channels';
  end if;
  clean := trim(both '-' from regexp_replace(lower(trim(p_name)), '[^a-z0-9]+', '-', 'g'));
  if clean !~ '^[a-z0-9][a-z0-9-]{0,39}$' then
    raise exception 'Channel names: 1–40 lowercase letters, numbers or dashes';
  end if;
  if exists (select 1 from public.channels where workspace_id = ws and name = clean and id <> p_channel) then
    raise exception 'A channel called #% already exists', clean;
  end if;
  update public.channels set name = clean where id = p_channel;
  return clean;
end $$;
revoke execute on function public.rename_channel(uuid, text) from public, anon;
grant execute on function public.rename_channel(uuid, text) to authenticated;
