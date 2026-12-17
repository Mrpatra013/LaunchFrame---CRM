-- 0025 Credentials: logins for the websites and apps the agency uses (founders only).
--
-- • public.credentials holds the name, website, category, username, email and notes.
--   The password is NOT in that table: it's kept encrypted in Supabase Vault (vault.secrets),
--   and the row only points at it (secret_id).
-- • Only the Founder and co-founders (profiles.is_owner, see is_founder_view() in 0022) can
--   list, add, change, delete or reveal. All writes and every reveal go through the security
--   definer functions below; there are no insert/update/delete policies, so nothing else can write.
-- • Passwords leave the database only when a founder asks for one: reveal_credential(id).

create table if not exists public.credentials (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(btrim(name)) between 1 and 120),
  url         text not null default '' check (char_length(url) <= 500),
  category    text not null default 'other'
              check (category in ('social', 'hosting', 'design', 'email', 'finance', 'ads', 'tools', 'other')),
  username    text not null default '' check (char_length(username) <= 200),
  email       text not null default '' check (char_length(email) <= 254),
  notes       text not null default '' check (char_length(notes) <= 2000),
  secret_id   uuid, -- vault.secrets.id of the encrypted password (null = no password saved)
  created_by  uuid references public.profiles(id) on delete set null default auth.uid(),
  updated_by  uuid references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists credentials_name on public.credentials (lower(name));

alter table public.credentials enable row level security;
drop policy if exists credentials_select on public.credentials;
create policy credentials_select on public.credentials for select to authenticated using (public.is_founder_view());
revoke insert, update, delete, truncate on public.credentials from anon, authenticated;
revoke all on public.credentials from anon;

-- live updates between founders' screens (the row never contains the password)
alter table public.credentials replica identity full;
do $$ begin
  alter publication supabase_realtime add table public.credentials;
exception when duplicate_object then null; end $$;

-- add (p_id null) or change a credential. p_password: null = keep it, '' = remove it.
create or replace function public.save_credential(
  p_id uuid, p_name text, p_url text, p_category text, p_username text, p_email text, p_notes text, p_password text
) returns public.credentials
language plpgsql security definer set search_path = '' as $$
declare c public.credentials;
begin
  if not public.is_founder_view() then raise exception 'Only the founders can manage credentials'; end if;
  if p_password is not null and char_length(p_password) > 500 then raise exception 'That password is too long'; end if;

  if p_id is null then
    insert into public.credentials (name, url, category, username, email, notes, created_by, updated_by)
    values (btrim(coalesce(p_name, '')), btrim(coalesce(p_url, '')), coalesce(nullif(p_category, ''), 'other'),
            btrim(coalesce(p_username, '')), btrim(coalesce(p_email, '')), coalesce(p_notes, ''), auth.uid(), auth.uid())
    returning * into c;
  else
    update public.credentials set
      name = btrim(coalesce(p_name, '')), url = btrim(coalesce(p_url, '')), category = coalesce(nullif(p_category, ''), 'other'),
      username = btrim(coalesce(p_username, '')), email = btrim(coalesce(p_email, '')), notes = coalesce(p_notes, ''),
      updated_by = auth.uid(), updated_at = now()
    where id = p_id
    returning * into c;
    if not found then raise exception 'Credential not found'; end if;
  end if;

  if p_password is not null then
    if p_password = '' then
      if c.secret_id is not null then
        delete from vault.secrets where id = c.secret_id;
        update public.credentials set secret_id = null where id = c.id returning * into c;
      end if;
    elsif c.secret_id is null then
      update public.credentials
        set secret_id = vault.create_secret(p_password, 'credential:' || c.id::text, 'LaunchFrame CRM credential')
        where id = c.id returning * into c;
    else
      perform vault.update_secret(c.secret_id, p_password);
    end if;
  end if;
  return c;
end $$;

-- the password, decrypted, for a founder who clicked "show" or "copy"
create or replace function public.reveal_credential(p_id uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare s uuid; pw text;
begin
  if not public.is_founder_view() then raise exception 'Only the founders can see passwords'; end if;
  select secret_id into s from public.credentials where id = p_id;
  if not found then raise exception 'Credential not found'; end if;
  if s is null then return ''; end if;
  select decrypted_secret into pw from vault.decrypted_secrets where id = s;
  return coalesce(pw, '');
end $$;

create or replace function public.delete_credential(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare s uuid;
begin
  if not public.is_founder_view() then raise exception 'Only the founders can manage credentials'; end if;
  delete from public.credentials where id = p_id returning secret_id into s;
  if not found then raise exception 'Credential not found'; end if;
  if s is not null then delete from vault.secrets where id = s; end if;
end $$;

revoke all on function public.save_credential(uuid, text, text, text, text, text, text, text) from public, anon;
revoke all on function public.reveal_credential(uuid) from public, anon;
revoke all on function public.delete_credential(uuid) from public, anon;
grant execute on function public.save_credential(uuid, text, text, text, text, text, text, text) to authenticated;
grant execute on function public.reveal_credential(uuid) to authenticated;
grant execute on function public.delete_credential(uuid) to authenticated;
