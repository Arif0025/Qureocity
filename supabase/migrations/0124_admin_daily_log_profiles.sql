-- Include profile IDs and age on the visit date for Daily Log navigation.
create or replace function admin_day_detail(p_day date)
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  result json;
begin
  if not is_admin_member() then
    raise exception 'Not authorized.' using errcode = 'P0001';
  end if;

  select json_build_object(
    'checkins', coalesce((
      select json_agg(row_data order by (row_data->>'checked_in_at'))
      from (
        select json_build_object(
          'session_id', ps.id,
          'child_id', ch.id,
          'customer_id', cu.id,
          'child_name', ch.name,
          'child_age', extract(year from age(p_day, ch.date_of_birth))::int,
          'parent_name', cu.name,
          'parent_phone', cu.phone,
          'checked_in_at', ps.start_time,
          'checked_out_at', coalesce(ps.ended_at, ps.end_time),
          'status', ps.status::text
        ) as row_data
        from play_sessions ps
        join children ch on ch.id = ps.child_id
        join customers cu on cu.id = ch.customer_id
        where (ps.start_time at time zone 'Asia/Kolkata')::date = p_day
      ) sub
    ), '[]'::json),
    'staff', coalesce((
      select json_agg(row_data order by (row_data->>'punch_in'))
      from (
        select json_build_object(
          'attendance_log_id', al.id,
          'employee_id', e.id,
          'employee_name', e.name,
          'punch_in', al.punch_in,
          'punch_out', al.punch_out,
          'auto_punched_out', al.auto_punched_out
        ) as row_data
        from attendance_logs al
        join employees e on e.id = al.employee_id
        where (al.punch_in at time zone 'Asia/Kolkata')::date = p_day
      ) sub
    ), '[]'::json)
  ) into result;

  return result;
end;
$$;

revoke all on function admin_day_detail(date) from public, anon;
grant execute on function admin_day_detail(date) to authenticated;
