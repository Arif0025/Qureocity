-- Notification history is scoped to the account receiving the push.
create or replace function public.mobile_my_notification_history(p_limit int default 30)
returns json
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(json_agg(entry order by entry.created_at desc, entry.id desc), '[]'::json)
  from (
    select log.id, log.event_type, log.is_test, log.created_at
    from public.push_send_log log
    where log.user_id = auth.uid()
      and log.result = 'sent'
    order by log.created_at desc, log.id desc
    limit least(greatest(coalesce(p_limit, 30), 1), 200)
  ) entry;
$$;

revoke all on function public.mobile_my_notification_history(int) from public, anon;
grant execute on function public.mobile_my_notification_history(int) to authenticated;
notify pgrst, 'reload schema';
