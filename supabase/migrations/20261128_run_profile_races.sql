-- Tune-up races inside the plan: [{ ymd, km, name }]. The race replaces the session of that day,
-- the days around are adjusted (see withRaces() in src/lib/running.js).
alter table public.run_profile add column if not exists races jsonb;
comment on column public.run_profile.races is 'Tune-up races inside the plan: [{ ymd, km, name }]. The race replaces the session of that day, the days around are adjusted.';
