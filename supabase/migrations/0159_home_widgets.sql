-- Names only for the home screen. Never accept an employee id or role from the client.
begin;
create or replace function public.mobile_widget_snapshot()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  account jsonb := public.employee_onboarding_state();
  role_name text := account #>> '{profile,role}';
  today date := (now() at time zone 'Asia/Kolkata')::date;
  result jsonb;
begin
  if (account @> '{"onboarded":true,"terms_accepted":true,"must_change_password":false}') is not true
     or (public.is_admin_member() or public.is_staff_member()) is not true then
    return null;
  end if;
  result := jsonb_build_object(
    'role', role_name, 'owner', auth.uid(),
    'total', (select count(*) from public.play_sessions
      where start_time >= today::timestamp at time zone 'Asia/Kolkata'
        and start_time < (today+1)::timestamp at time zone 'Asia/Kolkata'
        and status in ('active','completed','expired')),
    'kids', (select coalesce(jsonb_agg(jsonb_build_object('name', c.name,
      'end', case when role_name = 'staff' then s.end_time end) order by c.name), '[]')
      from public.play_sessions s join public.children c on c.id = s.child_id
      where s.status = 'active'));
  if role_name = 'admin' and public.is_admin_member() then
    return result || jsonb_build_object(
      'staff', (select coalesce(jsonb_agg(e.name order by e.name), '[]') from public.employees e
        where e.role <> 'admin' and exists (select 1 from public.attendance_logs a
          where a.employee_id = e.id and a.punch_out is null)),
      'pending', (select count(*) from public.employee_leave_requests where status = 'pending')
        + (select count(*) from public.staff_registrations where status = 'submitted')
        + jsonb_array_length(public.admin_mobile_pending_registration_list(30,0)::jsonb)
        + least(50,(select count(*) from public.party_bookings where status in ('pending','quoted'))),
      'checks', (select coalesce(jsonb_agg(jsonb_build_object('day', d, 'kind', f->'kind',
        'subject_id', f->'subject_id', 'details', jsonb_build_object(
          'punches', f#>'{details,punches}', 'visits', f#>'{details,visits}', 'price_items', f#>'{details,price_items}'))), '[]')
        from (values(today),(today-1)) days(d)
        cross join lateral jsonb_array_elements(public.admin_daily_checks(d)) findings(f)
        where not (f->>'kind' = 'revenue' and coalesce(f#>>'{details,decision}', '') <> '')));
  elsif role_name = 'staff' then
    return result || jsonb_build_object('onDuty', exists(select 1 from public.attendance_logs
      where employee_id = auth.uid() and punch_out is null));
  end if;
  return null;
end;
$$;
revoke all on function public.mobile_widget_snapshot() from public, anon;
grant execute on function public.mobile_widget_snapshot() to authenticated;
commit;
