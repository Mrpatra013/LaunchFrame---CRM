-- Clients: clients, invoices and the business profile, with an AI invoice generator
-- (the ai-invoice Edge Function writes drafts with Gemini; nothing is saved until a founder saves it).
--
-- • Only the Founder and co-founders (profiles.is_owner) can see or change any of it.
--   Everyone in the founder view shares one list of clients and invoices.
-- • Logo, stamp and signature are small PNG/JPEG data URLs (≤ 400 KB), shrunk in the browser.
-- • Totals are worked out here from the line items, so they can't be faked.
-- • "Overdue" isn't stored: an unpaid invoice past its due date is shown as overdue.

-- Founder view, usable from row-level security (private.is_founder_view isn't callable there)
create or replace function public.is_founder_view() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select is_owner from public.profiles where id = auth.uid()), false);
$$;
revoke all on function public.is_founder_view() from public, anon;
grant execute on function public.is_founder_view() to authenticated;

create table if not exists public.business_profile (
  id              int primary key default 1 check (id = 1),
  name            text not null default '' check (char_length(name) <= 200),
  email           text not null default '' check (char_length(email) <= 200),
  phone           text not null default '' check (char_length(phone) <= 60),
  address         text not null default '' check (char_length(address) <= 1000),
  gstin           text not null default '' check (char_length(gstin) <= 30),
  logo            text check (logo is null or (logo ~ '^data:image/(png|jpeg|webp);base64,' and octet_length(logo) <= 400000)),
  stamp           text check (stamp is null or (stamp ~ '^data:image/(png|jpeg|webp);base64,' and octet_length(stamp) <= 400000)),
  signature       text check (signature is null or (signature ~ '^data:image/(png|jpeg|webp);base64,' and octet_length(signature) <= 400000)),
  signature_name  text not null default '' check (char_length(signature_name) <= 120),
  signature_title text not null default '' check (char_length(signature_title) <= 120),
  currency        text not null default 'INR' check (currency ~ '^[A-Z]{3}$'),
  tax_percent     numeric(5,2) not null default 18 check (tax_percent between 0 and 100),
  invoice_prefix  text not null default 'INV' check (invoice_prefix ~ '^[A-Za-z0-9]{1,10}$'),
  payment_info    text not null default '' check (char_length(payment_info) <= 2000),
  default_notes   text not null default '' check (char_length(default_notes) <= 2000),
  updated_at      timestamptz not null default now()
);
insert into public.business_profile (id) values (1) on conflict do nothing;

create table if not exists public.clients (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(btrim(name)) between 1 and 200),
  company     text not null default '' check (char_length(company) <= 200),
  email       text not null default '' check (char_length(email) <= 200),
  phone       text not null default '' check (char_length(phone) <= 60),
  address     text not null default '' check (char_length(address) <= 1000),
  gstin       text not null default '' check (char_length(gstin) <= 30),
  notes       text not null default '' check (char_length(notes) <= 2000),
  created_by  uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists clients_name on public.clients (lower(name));

create table if not exists public.invoices (
  id           uuid primary key default gen_random_uuid(),
  number       text not null unique check (char_length(number) between 1 and 40),
  client_id    uuid references public.clients(id) on delete set null,
  bill_to      jsonb not null default '{}'::jsonb check (jsonb_typeof(bill_to) = 'object'),
  bill_from    jsonb not null default '{}'::jsonb check (jsonb_typeof(bill_from) = 'object'),
  issue_date   date not null default current_date,
  due_date     date,
  currency     text not null default 'INR' check (currency ~ '^[A-Z]{3}$'),
  items        jsonb not null default '[]'::jsonb check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) <= 100),
  tax_percent  numeric(5,2) not null default 0 check (tax_percent between 0 and 100),
  discount     numeric(14,2) not null default 0 check (discount >= 0),
  notes        text not null default '' check (char_length(notes) <= 4000),
  status       text not null default 'draft' check (status in ('draft', 'unpaid', 'paid')),
  paid_at      timestamptz,
  subtotal     numeric(14,2) not null default 0,
  tax          numeric(14,2) not null default 0,
  total        numeric(14,2) not null default 0,
  created_by   uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  check (due_date is null or due_date >= issue_date),
  check (octet_length(bill_from::text) <= 1300000) -- the profile snapshot may carry its images
);
create index if not exists invoices_client on public.invoices (client_id);
create index if not exists invoices_issue on public.invoices (issue_date desc);

-- totals from the items; paid_at when paid; timestamps
create or replace function private.on_invoice_write() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  it jsonb;
  q numeric;
  p numeric;
  sub numeric := 0;
  clean jsonb := '[]'::jsonb;
begin
  for it in select * from jsonb_array_elements(new.items) loop
    if jsonb_typeof(it) <> 'object' then raise exception 'Each line item must be an object'; end if;
    q := coalesce(nullif(it->>'qty', '')::numeric, 0);
    p := coalesce(nullif(it->>'unit_price', '')::numeric, 0);
    if q < 0 or p < 0 then raise exception 'Quantities and prices can’t be negative'; end if;
    if char_length(coalesce(it->>'description', '')) > 500 then raise exception 'A line item description is too long'; end if;
    clean := clean || jsonb_build_object('description', coalesce(it->>'description', ''), 'qty', q, 'unit_price', p);
    sub := sub + round(q * p, 2);
  end loop;
  new.items := clean;
  new.subtotal := round(sub, 2);
  new.discount := least(new.discount, new.subtotal);
  new.tax := round((new.subtotal - new.discount) * new.tax_percent / 100, 2);
  new.total := new.subtotal - new.discount + new.tax;
  if new.status = 'paid' then
    if tg_op = 'INSERT' or old.status is distinct from 'paid' or new.paid_at is null then new.paid_at := coalesce(new.paid_at, now()); end if;
  else
    new.paid_at := null;
  end if;
  if tg_op = 'UPDATE' then
    new.created_by := old.created_by;
    new.created_at := old.created_at;
    new.updated_at := now();
  end if;
  return new;
end $$;
drop trigger if exists invoices_on_write on public.invoices;
create trigger invoices_on_write before insert or update on public.invoices
  for each row execute function private.on_invoice_write();

create or replace function private.on_touch() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  if tg_op = 'UPDATE' and to_jsonb(old) ? 'created_by' then
    new.created_by := old.created_by;
    new.created_at := old.created_at;
  end if;
  return new;
end $$;
drop trigger if exists clients_touch on public.clients;
create trigger clients_touch before update on public.clients for each row execute function private.on_touch();
drop trigger if exists business_profile_touch on public.business_profile;
create trigger business_profile_touch before update on public.business_profile for each row execute function private.on_touch();

-- the next free number: PREFIX-YEAR-0001, counting up within the year
create or replace function public.next_invoice_number() returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  pre text := coalesce((select invoice_prefix from public.business_profile where id = 1), 'INV');
  head text;
  n int;
begin
  if not public.is_founder_view() then raise exception 'Only the founder and co-founders can make invoices'; end if;
  head := pre || '-' || to_char(current_date, 'YYYY') || '-';
  select coalesce(max(substring(number from char_length(head) + 1)::int), 0) + 1 into n
  from public.invoices where number like head || '%' and substring(number from char_length(head) + 1) ~ '^[0-9]{1,9}$';
  return head || lpad(n::text, 4, '0');
end $$;
revoke all on function public.next_invoice_number() from public, anon;
grant execute on function public.next_invoice_number() to authenticated;

-- founders only
alter table public.business_profile enable row level security;
alter table public.clients enable row level security;
alter table public.invoices enable row level security;
revoke all on public.business_profile, public.clients, public.invoices from anon;
revoke insert, delete on public.business_profile from authenticated; -- one row, edited only

drop policy if exists business_profile_select on public.business_profile;
create policy business_profile_select on public.business_profile for select to authenticated using (public.is_founder_view());
drop policy if exists business_profile_update on public.business_profile;
create policy business_profile_update on public.business_profile for update to authenticated
  using (public.is_founder_view()) with check (public.is_founder_view());

drop policy if exists clients_all on public.clients;
create policy clients_all on public.clients for all to authenticated
  using (public.is_founder_view()) with check (public.is_founder_view());
drop policy if exists invoices_all on public.invoices;
create policy invoices_all on public.invoices for all to authenticated
  using (public.is_founder_view()) with check (public.is_founder_view());

-- live updates in the app
alter table public.clients replica identity full;
alter table public.invoices replica identity full;
alter table public.business_profile replica identity full;
do $$ begin
  alter publication supabase_realtime add table public.clients, public.invoices, public.business_profile;
exception when duplicate_object then null; end $$;
