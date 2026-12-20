alter table public.employees add column joining_date date;

create table public.staff_payroll_results (
  -- Keep historical payroll when a staff account is removed.
  employee_id uuid not null,
  month_start date,
  breakdown jsonb not null,
  finalized_by uuid references public.employees(id) on delete set null,
  finalized_at timestamptz not null default now(),
  primary key (employee_id, month_start)
);
alter table public.staff_payroll_results enable row level security;
revoke all on public.staff_payroll_results from public, anon, authenticated;

create function public.admin_set_staff_joining_date(p_employee_id uuid, p_joining_date date)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin_member() then
    raise exception 'Admin access required.' using errcode = '42501';
  end if;
  if p_joining_date is null then
    raise exception 'Enter a joining date.' using errcode = '22023';
  end if;
  update public.employees set joining_date = p_joining_date where id = p_employee_id;
end;
$$;

create function public.admin_staff_payroll(p_employee_id uuid, p_month_start date, p_finalize boolean default false)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  employee public.employees%rowtype;
  month_end date := (p_month_start + interval '1 month')::date;
  local_today date := (now() at time zone 'Asia/Kolkata')::date;
  monthly_base numeric;
  rate_type text;
  scheduled_hours numeric;
  breakdown jsonb;
  stored public.staff_payroll_results%rowtype;
begin
  if not public.is_admin_member() then
    raise exception 'Admin access required.' using errcode = '42501';
  end if;
  if p_month_start is null or extract(day from p_month_start) <> 1 or p_month_start > local_today then
    raise exception 'Choose a payroll month.' using errcode = '22023';
  end if;
  if p_finalize then
    perform pg_advisory_xact_lock(hashtextextended(p_employee_id::text || p_month_start::text, 0));
  end if;
  select * into stored from public.staff_payroll_results
    where employee_id = p_employee_id and month_start = p_month_start;
  if found then
    return stored.breakdown || jsonb_build_object('finalized_at', stored.finalized_at);
  end if;
  select * into strict employee from public.employees where id = p_employee_id;
  if employee.joining_date is null then
    raise exception 'Set the employee joining date before calculating payroll.';
  end if;
  if employee.joining_date >= month_end then
    raise exception 'The employee had not joined during this month.';
  end if;
  select h.salary_type, h.salary_rate into rate_type, monthly_base
  from public.employee_salary_history h
  where h.employee_id = p_employee_id and h.effective_at < (month_end::timestamp at time zone 'Asia/Kolkata')
  order by h.effective_at desc, h.id desc limit 1;
  if not found then
    rate_type := employee.salary_type;
    monthly_base := employee.salary_rate;
  end if;
  if rate_type is distinct from 'monthly' or monthly_base is null then
    raise exception 'Set a monthly base salary before calculating payroll.';
  end if;
  select extract(epoch from (s.end_time - s.start_time)) / 3600::numeric into scheduled_hours
  from public.shifts s where s.employee_id = p_employee_id;
  if scheduled_hours is null or scheduled_hours <= 0 then
    raise exception 'Set the employee daily shift before calculating payroll.';
  end if;

  with working_days as (
    select d::date as day
    from generate_series(p_month_start::timestamp, (month_end - 1)::timestamp, interval '1 day') d
    where extract(dow from d) <> 2
  ), eligible as (
    select day from working_days where day >= employee.joining_date
  ), punches as (
    select (a.punch_in at time zone 'Asia/Kolkata')::date as day, count(*) entries,
      bool_or(a.punch_out is null or a.punch_out < a.punch_in) incomplete,
      sum(extract(epoch from a.punch_out - a.punch_in)) / 3600::numeric worked_hours
    from public.attendance_logs a
    where a.employee_id = p_employee_id
      and a.punch_in >= (p_month_start::timestamp at time zone 'Asia/Kolkata')
      and a.punch_in < (month_end::timestamp at time zone 'Asia/Kolkata')
    group by 1
  ), completed_days as (
    select d.day, p.entries, p.incomplete, p.worked_hours,
      exists (select 1 from public.employee_leave_requests l
        where l.employee_id = p_employee_id and l.status = 'approved' and d.day between l.start_date and l.end_date
      ) approved_leave
    from eligible d left join punches p using (day)
    where d.day < local_today and (employee.paused_at is null
      or d.day < (employee.paused_at at time zone 'Asia/Kolkata')::date or p.entries is not null)
  ), classified as (
    select *, case
      when entries > 1 or incomplete then 'review'
      when entries = 1 then 'worked'
      when approved_leave and count(*) filter (where entries is null and approved_leave) over (order by day) = 1 then 'paid_leave'
      when approved_leave then 'unpaid_leave'
      else 'absent'
    end status
    from completed_days
  ), totals as (
    select count(*) filter (where status = 'paid_leave') paid_days,
      count(*) filter (where status = 'unpaid_leave') unpaid_days,
      count(*) filter (where status = 'absent') absent_days,
      count(*) filter (where status = 'review') review_days,
      coalesce(sum(greatest(0, scheduled_hours - worked_hours)) filter (where status = 'worked'), 0) undertime,
      coalesce(sum(greatest(0, worked_hours - scheduled_hours)) filter (where status = 'worked'), 0) overtime,
      coalesce(jsonb_agg(jsonb_build_object('date', day, 'status', status, 'worked_hours', worked_hours) order by day), '[]'::jsonb) days
    from classified
  ), base as (
    select (select count(*) from working_days) working, (select count(*) from eligible) eligible
  )
  select jsonb_build_object(
    'employee_name', employee.name, 'month_start', p_month_start, 'monthly_base', monthly_base, 'working_days', working,
    'eligible_days', eligible, 'prorated_base', monthly_base * eligible / working,
    'scheduled_daily_hours', scheduled_hours, 'paid_leave_days', paid_days, 'unpaid_leave_days', unpaid_days,
    'absence_days', absent_days, 'review_days', review_days, 'undertime_hours', undertime, 'overtime_hours', overtime,
    'unpaid_leave_deduction', unpaid_days * scheduled_hours * 50,
    'absence_deduction', absent_days * scheduled_hours * 50,
    'undertime_deduction', undertime * 50, 'overtime_amount', overtime * 50,
    'final_salary', round(monthly_base * eligible / working - (unpaid_days + absent_days) * scheduled_hours * 50 - undertime * 50 + overtime * 50),
    'days', days, 'can_finalize', month_end <= local_today and review_days = 0
  ) into breakdown
  from totals cross join base;

  if p_finalize then
    if not (breakdown->>'can_finalize')::boolean then
      raise exception 'Close the month and resolve flagged punches before finalizing.';
    end if;
    insert into public.staff_payroll_results (employee_id, month_start, breakdown, finalized_by)
    values (p_employee_id, p_month_start, breakdown, auth.uid())
    returning finalized_at into stored.finalized_at;
    return breakdown || jsonb_build_object('finalized_at', stored.finalized_at);
  end if;
  return breakdown;
end;
$$;

revoke all on function public.admin_set_staff_joining_date(uuid, date) from public, anon;
revoke all on function public.admin_staff_payroll(uuid, date, boolean) from public, anon;
grant execute on function public.admin_set_staff_joining_date(uuid, date) to authenticated;
grant execute on function public.admin_staff_payroll(uuid, date, boolean) to authenticated;
notify pgrst, 'reload schema';
