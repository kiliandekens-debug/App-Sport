-- App Store (règle 1.2, contenu publié par les utilisateurs) : chaque signalement doit être traité
-- sous 24 h. Un signalement envoie tout de suite une notification au superadmin, qui le traite
-- dans le back-office (onglet « Signalements »).
create or replace function public.notify_report()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.scheduled_pushes (user_id, send_at, tag, title, body, url)
  select r.user_id, now(), 'report', 'Signalement à traiter',
    case when new.comment_id is not null then 'Un commentaire' else 'Une publication' end
      || ' a été signalé. À traiter sous 24 h dans le back-office (admin.kadeon.be).',
    '/'
  from public.app_roles r
  where r.role = 'superadmin';
  return new;
end;
$$;

revoke execute on function public.notify_report() from public, anon, authenticated;

drop trigger if exists reports_notify on public.reports;
create trigger reports_notify after insert on public.reports
  for each row execute function public.notify_report();
