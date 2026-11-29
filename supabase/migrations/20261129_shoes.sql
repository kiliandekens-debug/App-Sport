-- Running shoes: each run can be tied to a pair, the app adds up the km and warns near the end of
-- its life. Additive only (new table, new nullable column, trigger on insert).
create table if not exists public.shoes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  start_km numeric not null default 0 check (start_km >= 0 and start_km < 5000),
  max_km numeric not null default 700 check (max_km >= 100 and max_km <= 3000),
  since_on date not null default current_date,
  is_default boolean not null default false,
  retired_at timestamptz,
  created_at timestamptz not null default now()
);
comment on table public.shoes is 'Running shoes: km = start_km + runs tied to the pair; warning near max_km.';
create index if not exists shoes_user_idx on public.shoes (user_id);
create unique index if not exists shoes_one_default on public.shoes (user_id) where is_default;

alter table public.shoes enable row level security;
drop policy if exists "own shoes" on public.shoes;
create policy "own shoes" on public.shoes for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

alter table public.run_logs add column if not exists shoe_id uuid references public.shoes (id) on delete set null;
create index if not exists run_logs_shoe_idx on public.run_logs (shoe_id);

-- New runs (watch, Strava, Apple Health, by hand) get the default pair, if it was already in use
-- that day. Walks are left out.
create or replace function public.run_logs_default_shoe() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if new.shoe_id is null and coalesce(new.activity, '') not in ('walk', 'incline_walk') then
    select s.id into new.shoe_id from public.shoes s
    where s.user_id = new.user_id and s.is_default and s.retired_at is null
      and new.done_at::date >= s.since_on
    limit 1;
  end if;
  return new;
end $$;
revoke execute on function public.run_logs_default_shoe() from public, anon;

drop trigger if exists run_logs_default_shoe on public.run_logs;
create trigger run_logs_default_shoe before insert on public.run_logs
  for each row execute function public.run_logs_default_shoe();
