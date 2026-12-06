-- Notification de signalement : accord du participe (« Une publication a été signalée »).
create or replace function public.notify_report()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.scheduled_pushes (user_id, send_at, tag, title, body, url)
  select r.user_id, now(), 'report', 'Signalement à traiter',
    case when new.comment_id is not null then 'Un commentaire a été signalé' else 'Une publication a été signalée' end
      || '. À traiter sous 24 h dans le back-office (admin.kadeon.be).',
    '/'
  from public.app_roles r
  where r.role = 'superadmin';
  return new;
end;
$$;

revoke execute on function public.notify_report() from public, anon, authenticated;
