-- Detail of a run, Strava style. stats: small summary loaded with every run (splits per km,
-- best efforts, D+, max heart rate); track: the curves (pace, heart rate, altitude, GPS trace),
-- loaded only when the run is opened. Both filled from the Strava archive files or Apple Health.
alter table public.run_logs add column if not exists stats jsonb;
alter table public.run_logs add column if not exists track jsonb;
comment on column public.run_logs.stats is 'Run summary from its recording: splits per km, best efforts, D+, max heart rate.';
comment on column public.run_logs.track is 'Run curves resampled to 300 points: time, distance, pace, heart rate, altitude, GPS trace.';
