-- Pause a staff member's roster entry without removing the account or its history.
alter table public.employees add column paused_at timestamptz;

create function public.admin_set_staff_paused(p_employee_id uuid, p_paused boolean)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_paused_at timestamptz;
begin
  if not public.is_admin_member() then
    raise exception 'Admin access required.' using errcode = '42501';
  end if;
  if p_employee_id is null or p_paused is null then
    raise exception 'Choose a staff member and pause status.' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtext(p_employee_id::text));
  if p_paused and exists (
    select 1 from public.attendance_logs where employee_id = p_employee_id and punch_out is null
  ) then
    raise exception 'Punch this staff member out before pausing them.' using errcode = '22023';
  end if;

  update public.employees
  set paused_at = case when p_paused then coalesce(paused_at, now()) end
  where id = p_employee_id and role = 'staff'
  returning paused_at into v_paused_at;
  if not found then
    raise exception 'Only staff accounts can be paused.' using errcode = '22023';
  end if;
  return v_paused_at;
end;
$$;

revoke all on function public.admin_set_staff_paused(uuid, boolean) from public, anon;
grant execute on function public.admin_set_staff_paused(uuid, boolean) to authenticated;

-- Keep recorded attendance visible and skip absent rows on or after the pause date.
create or replace function public.dashboard_list_team_on_day(p_day date)
returns json
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  result json;
begin
  if not is_admin_member() then
    raise exception 'Only admins can view staff attendance.' using errcode = 'P0001';
  end if;

  select coalesce(json_agg(row_data order by
    case (row_data->>'status') when 'present' then 0 when 'left' then 1 when 'absent' then 2 else 3 end,
    row_data->>'employee_name'
  ), '[]'::json)
  into result
  from (
    select json_build_object(
      'employee_id', e.id,
      'employee_name', e.name,
      'role', e.role,
      'status', case
        when latest.punch_in is null and assigned_shift.employee_id is not null then 'absent'
        when latest.punch_in is null then 'off'
        when latest.punch_out is null and p_day = (now() at time zone 'Asia/Kolkata')::date then 'present'
        else 'left'
      end,
      'punch_in', latest.punch_in,
      'punch_out', latest.punch_out,
      'attendance_log_id', latest.id,
      'shift_start', assigned_shift.start_time,
      'shift_end', assigned_shift.end_time,
      'scheduled', assigned_shift.employee_id is not null
    ) as row_data
    from public.employees e
    left join lateral (
      select al.id, al.punch_in, al.punch_out
      from public.attendance_logs al
      where al.employee_id = e.id
        and (al.punch_in at time zone 'Asia/Kolkata')::date = p_day
      order by al.punch_in desc
      limit 1
    ) latest on true
    left join public.shifts assigned_shift on assigned_shift.employee_id = e.id
    where e.role <> 'admin'
      and (
        e.paused_at is null
        or p_day < (e.paused_at at time zone 'Asia/Kolkata')::date
        or latest.punch_in is not null
      )
  ) rows_for_day;

  return result;
end;
$$;

revoke all on function public.dashboard_list_team_on_day(date) from public, anon;
grant execute on function public.dashboard_list_team_on_day(date) to authenticated;

notify pgrst, 'reload schema';
