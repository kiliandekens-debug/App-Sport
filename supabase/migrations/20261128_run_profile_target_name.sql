-- Name of the goal race at the end of the plan (optional), shown on the "Jour J" session.
alter table public.run_profile add column if not exists target_name text;
comment on column public.run_profile.target_name is 'Name of the goal race at the end of the plan (optional), e.g. "20 km de Bruxelles".';
