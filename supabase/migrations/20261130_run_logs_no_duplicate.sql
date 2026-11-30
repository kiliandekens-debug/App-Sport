-- No run logged twice: an insert that starts within 3 minutes of a run already logged by the
-- same person is skipped (the watch run and the Apple Health import used to both save it).
-- The per-person advisory lock makes two simultaneous inserts wait for each other, so the
-- second one sees the first.
create or replace function public.run_logs_skip_duplicate()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  perform pg_advisory_xact_lock(hashtext('run_logs:' || new.user_id::text));
  if exists (
    select 1 from public.run_logs r
    where r.user_id = new.user_id
      and r.done_at > new.done_at - interval '3 minutes'
      and r.done_at < new.done_at + interval '3 minutes'
  ) then
    return null;
  end if;
  return new;
end;
$$;

create trigger run_logs_skip_duplicate
  before insert on public.run_logs
  for each row execute function public.run_logs_skip_duplicate();
