-- 0156: editable payroll. Admins can change a day's status (and its undertime/
-- overtime), add bonus/deduction/advance lines, confirm (finalize) a month,
-- mark it paid, and reopen it. Admins also get a phone notification when a
-- staff member submits their registration. Run after 0155.
begin;

create table if not exists public.staff_payroll_day_overrides (
  employee_id uuid not null references public.employees(id) on delete cascade,
  day date not null,
  status text not null check (status in ('worked', 'paid_leave', 'unpaid_leave', 'absent')),
  undertime_hours numeric(5,2) check (undertime_hours between 0 and 24),
  overtime_hours numeric(5,2) check (overtime_hours between 0 and 24),
  note text check (char_length(note) <= 500),
  updated_by uuid references public.employees(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (employee_id, day)
);
alter table public.staff_payroll_day_overrides enable row level security;
revoke all on public.staff_payroll_day_overrides from public, anon, authenticated;

create table if not exists public.staff_payroll_adjustments (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  month_start date not null check (extract(day from month_start) = 1),
  kind text not null check (kind in ('bonus', 'deduction', 'advance')),
  amount numeric(10,2) not null check (amount > 0 and amount <= 1000000),
  note text not null default '' check (char_length(note) <= 500),
  created_by uuid references public.employees(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists staff_payroll_adjustments_month_idx on public.staff_payroll_adjustments (employee_id, month_start);
alter table public.staff_payroll_adjustments enable row level security;
revoke all on public.staff_payroll_adjustments from public, anon, authenticated;

alter table public.staff_payroll_results
  add column if not exists paid_on date,
  add column if not exists paid_method text check (paid_method in ('cash', 'upi', 'bank', 'other')),
  add column if not exists paid_note text check (char_length(paid_note) <= 500),
  add column if not exists paid_by uuid references public.employees(id) on delete set null,
  add column if not exists paid_recorded_at timestamptz;

-- Refuses changes once a month is confirmed; reopen it first.
create or replace function public.payroll_month_is_open(p_employee_id uuid, p_month_start date)
returns void
language plpgsql stable security definer set search_path = ''
as $$
begin
  if exists (select 1 from public.staff_payroll_results where employee_id = p_employee_id and month_start = p_month_start) then
    raise exception 'This month''s salary is confirmed. Reopen it before making changes.';
  end if;
end;
$$;
revoke all on function public.payroll_month_is_open(uuid, date) from public, anon, authenticated;

create or replace function public.admin_set_payroll_day(
  p_employee_id uuid, p_day date, p_status text, p_undertime_hours numeric default null,
  p_overtime_hours numeric default null, p_note text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin_member() then
    raise exception 'Admin access required.' using errcode = '42501';
  end if;
  if p_day is null or p_day >= (now() at time zone 'Asia/Kolkata')::date then
    raise exception 'Only past days can be changed.' using errcode = '22023';
  end if;
  perform public.payroll_month_is_open(p_employee_id, date_trunc('month', p_day)::date);
  if p_status is null then
    delete from public.staff_payroll_day_overrides where employee_id = p_employee_id and day = p_day;
    return;
  end if;
  if p_status not in ('worked', 'paid_leave', 'unpaid_leave', 'absent') then
    raise exception 'Choose worked, paid leave, unpaid leave or absent.' using errcode = '22023';
  end if;
  if coalesce(p_undertime_hours, 0) not between 0 and 24 or coalesce(p_overtime_hours, 0) not between 0 and 24 then
    raise exception 'Hours must be between 0 and 24.' using errcode = '22023';
  end if;
  insert into public.staff_payroll_day_overrides as o
    (employee_id, day, status, undertime_hours, overtime_hours, note, updated_by)
  values (p_employee_id, p_day, p_status,
    case when p_status = 'worked' then p_undertime_hours end,
    case when p_status = 'worked' then p_overtime_hours end,
    nullif(left(trim(coalesce(p_note, '')), 500), ''), auth.uid())
  on conflict (employee_id, day) do update set status = excluded.status,
    undertime_hours = excluded.undertime_hours, overtime_hours = excluded.overtime_hours,
    note = excluded.note, updated_by = excluded.updated_by, updated_at = now();
end;
$$;

create or replace function public.admin_add_payroll_adjustment(
  p_employee_id uuid, p_month_start date, p_kind text, p_amount numeric, p_note text default '')
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  new_id uuid;
begin
  if not public.is_admin_member() then
    raise exception 'Admin access required.' using errcode = '42501';
  end if;
  if p_month_start is null or extract(day from p_month_start) <> 1 then
    raise exception 'Choose a payroll month.' using errcode = '22023';
  end if;
  if p_kind not in ('bonus', 'deduction', 'advance') then
    raise exception 'Choose bonus, deduction or advance.' using errcode = '22023';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount > 1000000 then
    raise exception 'Enter an amount between 1 and 10,00,000.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.employees where id = p_employee_id) then
    raise exception 'Employee not found.' using errcode = '22023';
  end if;
  perform public.payroll_month_is_open(p_employee_id, p_month_start);
  insert into public.staff_payroll_adjustments (employee_id, month_start, kind, amount, note, created_by)
  values (p_employee_id, p_month_start, p_kind, round(p_amount, 2), left(trim(coalesce(p_note, '')), 500), auth.uid())
  returning id into new_id;
  return new_id;
end;
$$;

create or replace function public.admin_remove_payroll_adjustment(p_adjustment_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  row public.staff_payroll_adjustments%rowtype;
begin
  if not public.is_admin_member() then
    raise exception 'Admin access required.' using errcode = '42501';
  end if;
  select * into row from public.staff_payroll_adjustments where id = p_adjustment_id;
  if not found then return; end if;
  perform public.payroll_month_is_open(row.employee_id, row.month_start);
  delete from public.staff_payroll_adjustments where id = p_adjustment_id;
end;
$$;

-- Record (or, with p_paid false, undo) the payment of a confirmed month.
create or replace function public.admin_mark_payroll_paid(
  p_employee_id uuid, p_month_start date, p_paid boolean, p_paid_on date default null,
  p_method text default null, p_note text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin_member() then
    raise exception 'Admin access required.' using errcode = '42501';
  end if;
  if p_paid and (p_paid_on is null or p_paid_on > (now() at time zone 'Asia/Kolkata')::date) then
    raise exception 'Choose the date the salary was paid.' using errcode = '22023';
  end if;
  if p_paid and coalesce(p_method, '') not in ('cash', 'upi', 'bank', 'other') then
    raise exception 'Choose how the salary was paid.' using errcode = '22023';
  end if;
  update public.staff_payroll_results set
    paid_on = case when p_paid then p_paid_on end,
    paid_method = case when p_paid then p_method end,
    paid_note = case when p_paid then nullif(left(trim(coalesce(p_note, '')), 500), '') end,
    paid_by = case when p_paid then auth.uid() end,
    paid_recorded_at = case when p_paid then now() end
  where employee_id = p_employee_id and month_start = p_month_start;
  if not found then
    raise exception 'Confirm the salary for this month first.';
  end if;
end;
$$;

-- Reopen a confirmed month so it can be edited again. A paid month must have
-- its payment undone first.
create or replace function public.admin_reopen_payroll(p_employee_id uuid, p_month_start date)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  result public.staff_payroll_results%rowtype;
begin
  if not public.is_admin_member() then
    raise exception 'Admin access required.' using errcode = '42501';
  end if;
  select * into result from public.staff_payroll_results where employee_id = p_employee_id and month_start = p_month_start for update;
  if not found then return; end if;
  if result.paid_on is not null then
    raise exception 'This salary is marked as paid. Undo the payment before reopening.';
  end if;
  delete from public.staff_payroll_results where employee_id = p_employee_id and month_start = p_month_start;
end;
$$;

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
    return stored.breakdown || jsonb_build_object('finalized_at', stored.finalized_at,
      'paid_on', stored.paid_on, 'paid_method', stored.paid_method, 'paid_note', stored.paid_note);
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
  ), computed as (
    select c.*, case
      when c.incomplete then 'review'
      when c.entries >= 1 then 'worked'
      when c.paid_day then 'paid_leave'
      when c.approved_leave then 'unpaid_leave'
      else 'absent'
    end computed_status,
    o.status override_status, o.undertime_hours override_undertime, o.overtime_hours override_overtime, o.note override_note
    from completed_days c
    left join public.staff_payroll_day_overrides o on o.employee_id = p_employee_id and o.day = c.day
  ), classified as (
    -- An admin's change for a day wins over the calculated status. A day marked
    -- worked without punches counts as a full shift.
    select day, shift_hours, entries, computed_status, override_status, override_undertime, override_overtime, override_note,
      coalesce(override_status, computed_status) status,
      case when coalesce(override_status, computed_status) = 'worked' then coalesce(worked_hours, shift_hours) end worked_hours
    from computed
  ), measured as (
    select *,
      case when status <> 'worked' then 0
        when override_undertime is not null then override_undertime
        when override_status is not null and entries is null then 0
        when shift_hours - worked_hours >= grace_hours then shift_hours - worked_hours else 0 end undertime,
      case when status <> 'worked' then 0
        when override_overtime is not null then override_overtime
        when override_status is not null and entries is null then 0
        when worked_hours - shift_hours >= grace_hours then worked_hours - shift_hours else 0 end overtime
    from classified
  ), extras as (
    select coalesce(sum(a.amount) filter (where a.kind = 'bonus'), 0) bonus_total,
      coalesce(sum(a.amount) filter (where a.kind <> 'bonus'), 0) deduction_total,
      coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'kind', a.kind, 'amount', a.amount, 'note', a.note) order by a.created_at), '[]'::jsonb) items
    from public.staff_payroll_adjustments a
    where a.employee_id = p_employee_id and a.month_start = p_month_start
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
        'scheduled_hours', round(shift_hours, 2), 'calculated_status', computed_status,
        'edited', override_status is not null, 'note', override_note,
        'undertime_hours', round(undertime, 2), 'overtime_hours', round(overtime, 2)) order by day), '[]'::jsonb) days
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
      else base_rate * (worked_total + paid_leave_hours) end + extras.bonus_total - extras.deduction_total)),
    'adjustments', extras.items, 'bonus_total', extras.bonus_total, 'deduction_total', extras.deduction_total,
    'days', days, 'can_finalize', month_end <= local_today and review_days = 0
  ) into breakdown
  from totals cross join base cross join extras;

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

-- Tell admins on their phones when a staff member submits their registration.
create or replace function public.trg_notify_staff_registration_submitted()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_messages jsonb;
begin
  if new.status <> 'submitted' or (tg_op = 'UPDATE' and old.status = 'submitted') then
    return null;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'to', d.expo_push_token,
           'title', 'Staff registration to review',
           'body', coalesce(nullif(new.profile->>'name', ''), 'A staff member') || ' submitted their registration.',
           'sound', 'default',
           'channelId', 'staff-updates',
           'data', jsonb_build_object('event', 'staff_registration', 'employee_id', new.employee_id))), '[]'::jsonb)
    into v_messages
  from public.mobile_push_devices d
  join public.employees e on e.id = d.user_id
  where e.role::text = 'admin' and e.paused_at is null;
  if jsonb_array_length(v_messages) > 0 then
    perform net.http_post(
      url := 'https://exp.host/--/api/v2/push/send',
      headers := jsonb_build_object('Content-Type', 'application/json', 'Accept', 'application/json'),
      body := v_messages
    );
  end if;
  return null;
exception when others then
  raise warning 'staff registration notification skipped: %', sqlerrm;
  return null;
end;
$$;
revoke all on function public.trg_notify_staff_registration_submitted() from public, anon, authenticated;
drop trigger if exists notify_staff_registration_submitted on public.staff_registrations;
create trigger notify_staff_registration_submitted
  after insert or update of status on public.staff_registrations
  for each row execute function public.trg_notify_staff_registration_submitted();


revoke all on function public.admin_set_payroll_day(uuid, date, text, numeric, numeric, text) from public, anon;
grant execute on function public.admin_set_payroll_day(uuid, date, text, numeric, numeric, text) to authenticated;
revoke all on function public.admin_add_payroll_adjustment(uuid, date, text, numeric, text) from public, anon;
grant execute on function public.admin_add_payroll_adjustment(uuid, date, text, numeric, text) to authenticated;
revoke all on function public.admin_remove_payroll_adjustment(uuid) from public, anon;
grant execute on function public.admin_remove_payroll_adjustment(uuid) to authenticated;
revoke all on function public.admin_mark_payroll_paid(uuid, date, boolean, date, text, text) from public, anon;
grant execute on function public.admin_mark_payroll_paid(uuid, date, boolean, date, text, text) to authenticated;
revoke all on function public.admin_reopen_payroll(uuid, date) from public, anon;
grant execute on function public.admin_reopen_payroll(uuid, date) to authenticated;
revoke all on function public.admin_staff_payroll(uuid, date, boolean) from public, anon;
grant execute on function public.admin_staff_payroll(uuid, date, boolean) to authenticated;

commit;
notify pgrst, 'reload schema';
