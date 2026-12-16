-- 0023 Finance tracker: expenses (founder and co-founders only, like 0022_clients.sql).
--
-- Revenue / MRR is not stored: the app works it out from paid invoices (invoices.paid_at, total - tax).
-- Profit for a month = revenue that month - expenses that count in that month.
--
-- An expense is either one-off (counts in the month of spent_on) or recurring (counts every month
-- from spent_on's month until ends_on's month, or for good while ends_on is null), e.g. salaries,
-- subscriptions, a monthly marketing budget.

create table if not exists public.expenses (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(btrim(name)) between 1 and 200),
  category    text not null default 'other'
              check (category in ('salaries', 'subscriptions', 'marketing', 'office', 'freelancers', 'other')),
  amount      numeric(14, 2) not null check (amount >= 0 and amount < 1000000000000),
  currency    text not null default 'INR' check (currency ~ '^[A-Z]{3}$'),
  spent_on    date not null default current_date,
  recurring   boolean not null default false,
  ends_on     date,
  notes       text not null default '' check (char_length(notes) <= 2000),
  created_by  uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint expenses_ends_check check (ends_on is null or (recurring and ends_on >= spent_on))
);

create index if not exists expenses_spent_on_idx on public.expenses (spent_on desc);

-- updated_at, and keep who added it (private.on_touch is from 0022)
drop trigger if exists expenses_touch on public.expenses;
create trigger expenses_touch before update on public.expenses for each row execute function private.on_touch();

alter table public.expenses enable row level security;
revoke all on public.expenses from anon;

drop policy if exists expenses_all on public.expenses;
create policy expenses_all on public.expenses for all to authenticated
  using (public.is_founder_view()) with check (public.is_founder_view());

-- live updates for the other founders
alter table public.expenses replica identity full;
do $$ begin
  alter publication supabase_realtime add table public.expenses;
exception when duplicate_object then null; end $$;
