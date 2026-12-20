-- 0155: payroll fixes, shift history and registration joining date.
-- Run after 0151-0154. Safe to run once; it runs in one transaction.
begin;

-- 1. Shift history ---------------------------------------------------------
-- Each row is the standing shift from effective_from onwards (null times =
-- no shift). Past days keep the shift that was in force on that day.
create table public.employee_shift_history (
  id bigint generated always as identity primary key,
  employee_id uuid not null references public.employees(id) on delete cascade,
  start_time time,
  end_time time,
  effective_from date not null,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  unique (employee_id, effective_from)
);
alter table public.employee_shift_history enable row level security;
revoke all on public.employee_shift_history from public, anon, authenticated;
grant select on public.employee_shift_history to authenticated;
create policy shift_history_read on public.employee_shift_history for select to authenticated
  using (employee_id = (select auth.uid()) or (select public.is_admin_member()));

-- Existing shifts start from the joining date if set, otherwise from the day
-- the shift was first assigned (earlier changes were never recorded).
insert into public.employee_shift_history (employee_id, start_time, end_time, effective_from, created_by)
select s.employee_id, s.start_time, s.end_time,
  coalesce(e.joining_date, (s.created_at at time zone 'Asia/Kolkata')::date), null
from public.shifts s join public.employees e on e.id = s.employee_id;

-- Saving or removing a shift records it from today (India time).
create function public.record_shift_history()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_day date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if tg_op = 'DELETE' then
    insert into public.employee_shift_history (employee_id, start_time, end_time, effective_from)
    values (old.employee_id, null, null, v_day)
    on conflict (employee_id, effective_from) do update set start_time = null, end_time = null, created_at = now(), created_by = auth.uid();
    return old;
  end if;
  if tg_op = 'UPDATE' and new.start_time = old.start_time and new.end_time = old.end_time
    and new.employee_id = old.employee_id then
    return new;
  end if;
  insert into public.employee_shift_history (employee_id, start_time, end_time, effective_from)
  values (new.employee_id, new.start_time, new.end_time, v_day)
  on conflict (employee_id, effective_from) do update
    set start_time = excluded.start_time, end_time = excluded.end_time, created_at = now(), created_by = auth.uid();
  return new;
end;
$$;
revoke all on function public.record_shift_history() from public, anon, authenticated;
create trigger trg_record_shift_history after insert or update or delete on public.shifts
  for each row execute function public.record_shift_history();

-- Scheduled hours for one employee on one day (null = no shift that day).
create function public.employee_shift_hours_on(p_employee_id uuid, p_day date)
returns numeric
language sql stable set search_path = ''
as $$
  select case when h.start_time is null or h.end_time is null or h.end_time <= h.start_time then null
    else extract(epoch from (h.end_time - h.start_time)) / 3600::numeric end
  from public.employee_shift_history h
  where h.employee_id = p_employee_id and h.effective_from <= p_day
  order by h.effective_from desc limit 1;
$$;
revoke all on function public.employee_shift_hours_on(uuid, date) from public, anon, authenticated;

-- 2. Payroll rate setting ---------------------------------------------------
alter table public.app_settings
  add column payroll_hourly_rate numeric not null default 50 check (payroll_hourly_rate >= 0 and payroll_hourly_rate <= 100000);

create function public.admin_set_payroll_hourly_rate(p_rate numeric)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin_member() then
    raise exception 'Admin access required.' using errcode = '42501';
  end if;
  if p_rate is null or p_rate < 0 or p_rate > 100000 then
    raise exception 'Enter an hourly amount between 0 and 1,00,000.' using errcode = '22023';
  end if;
  update public.app_settings set payroll_hourly_rate = round(p_rate, 2);
end;
$$;

-- 3. Payroll ------------------------------------------------------------------
-- Fixes: paused days are not paid; paid leave follows the days the admin
-- marked paid; hourly staff are paid for hours worked; each day uses the
-- shift in force that day and days with no shift are not counted; small
-- differences inside the attendance grace period are ignored; several
-- complete punches in a day are added together; the rate is a setting.
create or replace function public.admin_staff_payroll(p_employee_id uuid, p_month_start date, p_finalize boolean default false)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  employee public.employees%rowtype;
  month_end date := (p_month_start + interval '1 month')::date;
  local_today date := (now() at time zone 'Asia/Kolkata')::date;
  pause_day date;
  base_rate numeric;
  rate_type text;
  hourly_rate numeric;
  grace_hours numeric;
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
  select * into employee from public.employees where id = p_employee_id;
  if not found then
    raise exception 'Employee not found.' using errcode = '22023';
  end if;
  if employee.joining_date is null then
    raise exception 'Set the employee joining date before calculating payroll.';
  end if;
  if employee.joining_date >= month_end then
    raise exception 'The employee had not joined during this month.';
  end if;
  pause_day := (employee.paused_at at time zone 'Asia/Kolkata')::date;

  select h.salary_type, h.salary_rate into rate_type, base_rate
  from public.employee_salary_history h
  where h.employee_id = p_employee_id and h.effective_at < (month_end::timestamp at time zone 'Asia/Kolkata')
  order by h.effective_at desc, h.id desc limit 1;
  if not found then
    rate_type := employee.salary_type;
    base_rate := employee.salary_rate;
  end if;
  if rate_type not in ('monthly', 'hourly') or base_rate is null then
    raise exception 'Set a monthly or hourly salary before calculating payroll.';
  end if;

  select coalesce(s.payroll_hourly_rate, 50), greatest(coalesce(s.attendance_variance_threshold_mins, 30), 0) / 60.0
    into hourly_rate, grace_hours
  from public.app_settings s limit 1;
  hourly_rate := coalesce(hourly_rate, 50);
  grace_hours := coalesce(grace_hours, 0.5);

  with working_days as (
    select d::date as day
    from generate_series(p_month_start::timestamp, (month_end - 1)::timestamp, interval '1 day') d
    where extract(dow from d) <> 2
  ), punches as (
    select (a.punch_in at time zone 'Asia/Kolkata')::date as day, count(*) entries,
      bool_or(a.punch_out is null or a.punch_out < a.punch_in) incomplete,
      sum(extract(epoch from a.punch_out - a.punch_in)) filter (where a.punch_out >= a.punch_in) / 3600::numeric worked_hours
    from public.attendance_logs a
    where a.employee_id = p_employee_id
      and a.punch_in >= (p_month_start::timestamp at time zone 'Asia/Kolkata')
      and a.punch_in < (month_end::timestamp at time zone 'Asia/Kolkata')
    group by 1
  ), scheduled as (
    select w.day, public.employee_shift_hours_on(p_employee_id, w.day) shift_hours, p.entries, p.incomplete, p.worked_hours
    from working_days w left join punches p using (day)
    where w.day >= employee.joining_date
  ), eligible as (
    -- A day counts when a shift was scheduled for it and the employee was not
    -- paused (a day they still punched in on counts even after a pause).
    select * from scheduled
    where shift_hours is not null and (pause_day is null or day < pause_day or entries is not null)
  ), completed_days as (
    select e.*,
      exists (select 1 from public.employee_leave_requests l
        where l.employee_id = p_employee_id and l.status = 'approved' and e.day between l.start_date and l.end_date) approved_leave,
      exists (select 1 from public.employee_leave_requests l
        where l.employee_id = p_employee_id and l.status = 'approved' and e.day = any(l.paid_dates)) paid_day
    from eligible e
    where e.day < local_today
  ), classified as (
    select *, case
      when incomplete then 'review'
      when entries >= 1 then 'worked'
      when paid_day then 'paid_leave'
      when approved_leave then 'unpaid_leave'
      else 'absent'
    end status
    from completed_days
  ), measured as (
    select *,
      case when status = 'worked' and shift_hours - worked_hours >= grace_hours then shift_hours - worked_hours else 0 end undertime,
      case when status = 'worked' and worked_hours - shift_hours >= grace_hours then worked_hours - shift_hours else 0 end overtime
    from classified
  ), totals as (
    select count(*) filter (where status = 'paid_leave') paid_days,
      count(*) filter (where status = 'unpaid_leave') unpaid_days,
      count(*) filter (where status = 'absent') absent_days,
      count(*) filter (where status = 'review') review_days,
      coalesce(sum(shift_hours) filter (where status = 'paid_leave'), 0) paid_leave_hours,
      coalesce(sum(shift_hours) filter (where status = 'unpaid_leave'), 0) unpaid_hours,
      coalesce(sum(shift_hours) filter (where status = 'absent'), 0) absent_hours,
      coalesce(sum(worked_hours) filter (where status = 'worked'), 0) worked_total,
      coalesce(sum(undertime), 0) undertime,
      coalesce(sum(overtime), 0) overtime,
      coalesce(jsonb_agg(jsonb_build_object('date', day, 'status', status, 'worked_hours', round(worked_hours, 2),
        'scheduled_hours', round(shift_hours, 2)) order by day), '[]'::jsonb) days
    from measured
  ), base as (
    select (select count(*) from working_days) working, (select count(*) from eligible) eligible_count
  )
  select jsonb_build_object(
    'employee_name', employee.name, 'month_start', p_month_start, 'salary_type', rate_type,
    'monthly_base', case when rate_type = 'monthly' then base_rate end,
    'hourly_salary', case when rate_type = 'hourly' then base_rate end,
    'working_days', working, 'eligible_days', eligible_count,
    'prorated_base', case when rate_type = 'monthly' then round(base_rate * eligible_count / nullif(working, 0), 2) else 0 end,
    'payroll_hourly_rate', hourly_rate, 'grace_minutes', round(grace_hours * 60),
    'paid_leave_days', paid_days, 'paid_leave_hours', round(paid_leave_hours, 2),
    'unpaid_leave_days', unpaid_days, 'absence_days', absent_days, 'review_days', review_days,
    'worked_hours', round(worked_total, 2),
    'undertime_hours', round(undertime, 2), 'overtime_hours', round(overtime, 2),
    'unpaid_leave_deduction', case when rate_type = 'monthly' then round(unpaid_hours * hourly_rate, 2) else 0 end,
    'absence_deduction', case when rate_type = 'monthly' then round(absent_hours * hourly_rate, 2) else 0 end,
    'undertime_deduction', case when rate_type = 'monthly' then round(undertime * hourly_rate, 2) else 0 end,
    'overtime_amount', case when rate_type = 'monthly' then round(overtime * hourly_rate, 2) else 0 end,
    'final_salary', greatest(0, round(case when rate_type = 'monthly'
      then base_rate * eligible_count / nullif(working, 0) - (unpaid_hours + absent_hours + undertime) * hourly_rate + overtime * hourly_rate
      else base_rate * (worked_total + paid_leave_hours) end)),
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

-- 4. Attendance summary uses the shift of each day and the joining date. ------
create or replace function public.admin_staff_attendance_summary(p_month_start date DEFAULT (date_trunc('month'::text, (now() AT TIME ZONE 'Asia/Kolkata'::text)))::date, p_employee_id uuid DEFAULT NULL::uuid)
 RETURNS json
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
with requested as (select case when is_admin_member() then p_employee_id else auth.uid() end employee_id),
bounds as (select p_month_start month_start,(p_month_start+interval '1 month')::date month_end_excl,
  least((p_month_start+interval '1 month')::date,((now() at time zone 'Asia/Kolkata')::date+1)) to_date_excl),
open_days as (select count(*) open_day_count from bounds,generate_series(bounds.month_start,bounds.to_date_excl-1,interval '1 day') d where extract(dow from d)<>2)
select coalesce(json_agg(row_data order by(row_data->>'employee_name')),'[]'::json) from (
 select json_build_object('employee_id',e.id,'employee_name',e.name,'role',e.role,
  'actual_working_days',(select count(distinct((al.punch_in at time zone 'Asia/Kolkata')::date)) from attendance_logs al,bounds
    where al.employee_id=e.id and al.punch_in >= (bounds.month_start::timestamp at time zone 'Asia/Kolkata') and al.punch_in < (bounds.month_end_excl::timestamp at time zone 'Asia/Kolkata') and extract(dow from(al.punch_in at time zone 'Asia/Kolkata'))<>2),
  'total_hours_this_month',(select coalesce(sum(round(extract(epoch from(coalesce(al.punch_out,now())-al.punch_in))/1800)*0.5),0) from attendance_logs al,bounds
    where al.employee_id=e.id and al.punch_in >= (bounds.month_start::timestamp at time zone 'Asia/Kolkata') and al.punch_in < (bounds.month_end_excl::timestamp at time zone 'Asia/Kolkata') and extract(dow from(al.punch_in at time zone 'Asia/Kolkata'))<>2),
  'paid_leave_hours_this_month',(select coalesce(sum(coalesce(r.paid_shift_hours,0)),0) from employee_leave_requests r cross join lateral unnest(r.paid_dates) paid(day)
    where r.employee_id=e.id and r.status='approved' and paid.day >= (select month_start from bounds) and paid.day < (select to_date_excl from bounds)
    and extract(dow from paid.day)<>2 and not exists(select 1 from attendance_logs al where al.employee_id=e.id and (al.punch_in at time zone 'Asia/Kolkata')::date=paid.day)),
  'paid_leave_days_this_month',(select count(*) from employee_leave_requests r cross join lateral unnest(r.paid_dates) paid(day)
    where r.employee_id=e.id and r.status='approved' and paid.day >= (select month_start from bounds) and paid.day < (select to_date_excl from bounds)
    and extract(dow from paid.day)<>2 and not exists(select 1 from attendance_logs al where al.employee_id=e.id and (al.punch_in at time zone 'Asia/Kolkata')::date=paid.day)),
  'scheduled_hours_this_month',(select round(sum(h),1) from (select public.employee_shift_hours_on(e.id, d::date) h
      from bounds, generate_series(bounds.month_start, bounds.to_date_excl-1, interval '1 day') d
      where extract(dow from d)<>2 and (e.joining_date is null or d::date >= e.joining_date)) x),
  'working_days_this_month',(select open_day_count from open_days)) row_data
 from employees e,requested where requested.employee_id is null or e.id=requested.employee_id
) results
$function$;

-- 5. Registration approval keeps an admin-set joining date. ------------------
create or replace function public.admin_review_staff_registration(
  p_employee_id uuid, p_revision integer, p_approve boolean, p_note text,
  p_verified text[], p_signature text
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  registration public.staff_registrations%rowtype;
begin
  if not public.is_admin_member() then
    raise exception 'Admin access required.' using errcode = '42501';
  end if;
  select * into registration from public.staff_registrations where employee_id = p_employee_id for update;
  if not found or registration.status <> 'submitted' or registration.revision <> p_revision then
    raise exception 'This submission has changed. Reopen it before reviewing.';
  end if;
  if p_approve then
    if exists (select 1 from jsonb_object_keys(registration.documents) slot where not slot = any(coalesce(p_verified,'{}')))
      or coalesce(p_signature,'') !~ '^M[0-9 .ML]+L[0-9 .ML]+$' or length(p_signature) > 80000 then
      raise exception 'Verify each document and sign before approving.';
    end if;
    update public.employees set name = registration.profile->>'name',
      joining_date = coalesce(joining_date, (registration.profile->>'joining_date')::date),
      phone = registration.profile->>'mobile'
    where id = p_employee_id;
  elsif length(btrim(coalesce(p_note,''))) not between 1 and 2000 then
    raise exception 'Enter a correction note between 1 and 2,000 characters.';
  end if;
  update public.staff_registrations
    set status = case when p_approve then 'approved' else 'changes_requested' end,
      review_note = case when p_approve then null else btrim(p_note) end,
      verified_documents = case when p_approve then p_verified end,
      employer_signature = case when p_approve then p_signature else '' end,
      reviewed_at = now(), reviewed_by = auth.uid(), revision = revision + 1, updated_at = now()
    where employee_id = p_employee_id;
  insert into public.employee_notifications (user_id, category, title, body, target_url)
    values (p_employee_id, 'admin', case when p_approve then 'Registration approved' else 'Registration changes requested' end,
      case when p_approve then 'Your registration is approved.' else 'Open your registration to see the requested changes.' end,
      '/employee?tab=home');
end;
$$;

-- 6. Security tidy-ups ---------------------------------------------------------
-- Staff upload only into their own slot folders (photo/identity/address).
drop policy staff_documents_upload on storage.objects;
create policy staff_documents_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'staff-documents' and (storage.foldername(name))[1] = (select auth.uid())::text
    and (storage.foldername(name))[2] in ('photo', 'identity', 'address')
    and exists (select 1 from public.employees where id = (select auth.uid()) and role = 'staff' and paused_at is null)
    and not exists (select 1 from public.staff_registrations where employee_id = (select auth.uid())
      and status in ('submitted', 'approved')));

revoke all on function public.admin_set_payroll_hourly_rate(numeric) from public, anon;
grant execute on function public.admin_set_payroll_hourly_rate(numeric) to authenticated;
revoke all on function public.admin_staff_payroll(uuid, date, boolean) from public, anon;
grant execute on function public.admin_staff_payroll(uuid, date, boolean) to authenticated;
revoke all on function public.admin_review_staff_registration(uuid, integer, boolean, text, text[], text) from public, anon;
grant execute on function public.admin_review_staff_registration(uuid, integer, boolean, text, text[], text) to authenticated;

commit;
notify pgrst, 'reload schema';
