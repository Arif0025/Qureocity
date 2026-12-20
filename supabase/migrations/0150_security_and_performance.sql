-- Security and performance hardening (2026-12-10)
--
-- 1. Hide the kiosk password hash from the public API. Only the server
--    (service role) reads it; the apps only read the other settings columns.
-- 2. Admin-only reports (customer subscription list with medical details,
--    WhatsApp broadcast list, team today) now refuse non-admin callers.
-- 3. The public check-in page can no longer record backdated ("past walk-in")
--    visits. Signed-in staff and admins still can.
-- 4. used_qr_tokens is locked down: only the punch function writes to it.
-- 5. Access rules call is_staff_member() / is_admin_member() / auth.uid()
--    once per query instead of once per row (same rules, faster lists).
-- 6. Indexes for foreign keys that had none, and for the staff Today feed.
-- 7. Paused staff lose access (data, sign-in, punching) until unpaused.
--
-- Runs in one transaction: if any step fails, nothing changes.

begin;

-- 1. app_settings: column-level read access without kiosk_password_hash ----
revoke select on public.app_settings from anon, authenticated;
grant select (
  id, qr_mode, attendance_variance_threshold_mins, auto_punch_out_time,
  party_booking_open_time, party_booking_close_time, party_booking_slot_minutes,
  party_booking_gap_minutes, leave_reminder_days, walkin_rate_60, walkin_rate_120,
  party_staff_reminders_enabled
) on public.app_settings to anon, authenticated;

-- 2. Admin-only report functions ----------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_list_child_subscriptions()
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.is_admin_member() then
    raise exception 'Admin access required.' using errcode = '42501';
  end if;
  return (
  select coalesce(json_agg(row_data order by (row_data->>'expires_on')), '[]'::json)
  from (
    select json_build_object(
      'child_id', ch.id,
      'child_name', ch.name,
      'date_of_birth', ch.date_of_birth,
      'gender', ch.gender,
      'school', ch.school,
      'interests', ch.interests,
      'allergies', ch.allergies,
      'medical_conditions', ch.medical_conditions,
      'special_instructions', ch.special_instructions,
      'parent_name', c.name,
      'phone', c.phone,
      'secondary_phone', c.secondary_phone,
      'address', c.address,
      'how_heard', c.how_heard,
      'photo_consent', c.photo_consent,
      'whatsapp_consent', c.whatsapp_consent,
      'active', cs.active,
      'started_on', cs.started_on,
      'expires_on', cs.expires_on,
      'plan_name', p.name,
      'plan_description', p.description,
      'max_visits', cs.max_visits,
      'visits_used', cs.visits_used,
      'receipt_number', (
        select r.receipt_number
        from membership_registrations r
        where r.child_id = ch.id and r.status = 'confirmed'
        order by r.reviewed_at desc nulls last, r.submitted_at desc
        limit 1
      )
    ) as row_data
    from child_subscriptions cs
    join children ch on ch.id = cs.child_id
    join customers c on c.id = ch.customer_id
    left join membership_plans p on p.id = cs.plan_id
  ) results
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.broadcast_candidates(p_subscription_status text DEFAULT NULL::text, p_expiring_within_days integer DEFAULT NULL::integer, p_visit_recency text DEFAULT NULL::text, p_visit_recency_days integer DEFAULT NULL::integer, p_min_age integer DEFAULT NULL::integer, p_max_age integer DEFAULT NULL::integer, p_min_visits integer DEFAULT NULL::integer, p_max_visits integer DEFAULT NULL::integer, p_birthday_within_days integer DEFAULT NULL::integer, p_plan_id uuid DEFAULT NULL::uuid)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.is_admin_member() then
    raise exception 'Admin access required.' using errcode = '42501';
  end if;
  return (
  with base as (
    select
      cu.id as customer_id,
      cu.name as parent_name,
      cu.phone,
      ch.id as child_id,
      ch.name as child_name,
      ch.date_of_birth,
      date_part('year', age(current_date, ch.date_of_birth))::int as age,
      cs.active as subscription_active,
      cs.expires_on as subscription_expires_on,
      cs.plan_id as recurring_plan_id,
      (select max(ps.start_time) from play_sessions ps where ps.child_id = ch.id)::date as last_visit_date,
      (select count(*) from play_sessions ps where ps.child_id = ch.id) as visit_count,
      least(
        (make_date(
          extract(year from current_date)::int,
          extract(month from ch.date_of_birth)::int,
          extract(day from ch.date_of_birth)::int
        ) - current_date),
        (make_date(
          extract(year from current_date)::int + 1,
          extract(month from ch.date_of_birth)::int,
          extract(day from ch.date_of_birth)::int
        ) - current_date)
      ) as days_until_birthday,
      exists (
        select 1 from child_special_passes csp
        where csp.child_id = ch.id and csp.plan_id = p_plan_id
      ) as has_special_pass
    from customers cu
    join children ch on ch.customer_id = cu.id
    left join child_subscriptions cs on cs.child_id = ch.id
  )
  select coalesce(json_agg(row_data), '[]'::json)
  from (
    select json_build_object(
      'customer_id', b.customer_id,
      'parent_name', b.parent_name,
      'phone', b.phone,
      'child_id', b.child_id,
      'child_name', b.child_name,
      'age', b.age,
      'subscription_active', coalesce(b.subscription_active, false),
      'subscription_expires_on', b.subscription_expires_on,
      'last_visit_date', b.last_visit_date,
      'visit_count', b.visit_count,
      'days_until_birthday', b.days_until_birthday
    ) as row_data
    from base b
    where
      (p_subscription_status is null or (
        case p_subscription_status
          when 'active' then
            b.subscription_active = true
            and (b.subscription_expires_on is null or b.subscription_expires_on >= current_date)
          when 'expired' then
            b.subscription_active = true
            and b.subscription_expires_on is not null
            and b.subscription_expires_on < current_date
          when 'expiring_soon' then
            b.subscription_active = true
            and b.subscription_expires_on is not null
            and b.subscription_expires_on >= current_date
            and b.subscription_expires_on <= current_date + coalesce(p_expiring_within_days, 7)
          when 'never' then
            b.subscription_active is null
          else true
        end
      ))
      and (p_visit_recency is null or (
        case p_visit_recency
          when 'no_visit_in' then
            b.last_visit_date is null
            or b.last_visit_date < current_date - coalesce(p_visit_recency_days, 30)
          when 'visited_in' then
            b.last_visit_date is not null
            and b.last_visit_date >= current_date - coalesce(p_visit_recency_days, 30)
          else true
        end
      ))
      and (p_min_age is null or b.age >= p_min_age)
      and (p_max_age is null or b.age <= p_max_age)
      and (p_min_visits is null or b.visit_count >= p_min_visits)
      and (p_max_visits is null or b.visit_count <= p_max_visits)
      and (p_birthday_within_days is null or b.days_until_birthday <= p_birthday_within_days)
      and (p_plan_id is null or b.recurring_plan_id = p_plan_id or b.has_special_pass)
  ) results
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.dashboard_list_team_today()
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.is_admin_member() then
    raise exception 'Admin access required.' using errcode = '42501';
  end if;
  return (
  select coalesce(json_agg(row_data order by
    case (row_data->>'status') when 'present' then 0 when 'left' then 1 else 2 end,
    (row_data->>'employee_name')
  ), '[]'::json)
  from (
    select json_build_object(
      'employee_id', e.id,
      'employee_name', e.name,
      'role', e.role,
      'status', case
        when latest.punch_in is null then 'absent'
        when latest.punch_out is null then 'present'
        else 'left'
      end,
      'punch_in', latest.punch_in,
      'punch_out', latest.punch_out,
      'attendance_log_id', latest.id
    ) as row_data
    from employees e
    left join lateral (
      select al.id, al.punch_in, al.punch_out
      from attendance_logs al
      where al.employee_id = e.id
        and al.punch_in >= (
          (now() at time zone 'Asia/Kolkata')::date
        )::timestamp at time zone 'Asia/Kolkata'
      order by al.punch_in desc
      limit 1
    ) latest on true
    where e.role <> 'admin'
  ) results
  );
end;
$function$;

-- Older broadcast_candidates overloads are no longer called by any app.
revoke execute on function public.broadcast_candidates(text, integer, text, integer, integer, integer, integer, integer) from public, anon, authenticated;
revoke execute on function public.broadcast_candidates(text, integer, text, integer, integer, integer, integer, integer, integer) from public, anon, authenticated;

-- 3. No backdated check-ins from the public page ------------------------------
revoke execute on function public.checkin_create_historical_session(uuid, uuid[], timestamptz, timestamptz, text) from public, anon;
grant execute on function public.checkin_create_historical_session(uuid, uuid[], timestamptz, timestamptz, text) to authenticated;

-- 4. used_qr_tokens -------------------------------------------------------------
alter table public.used_qr_tokens enable row level security;
revoke all on public.used_qr_tokens from anon, authenticated;

-- 5. Access rules evaluated once per query --------------------------------------
alter policy "admin can update qr mode" on public.app_settings
  using ((select public.is_admin_member()));
alter policy "admins can add attendance" on public.attendance_logs
  with check ((select public.is_admin_member()));
alter policy "admins can edit attendance" on public.attendance_logs
  using ((select public.is_admin_member()))
  with check ((select public.is_admin_member()));
alter policy "staff read own attendance, admin reads all" on public.attendance_logs
  using (((employee_id = ( SELECT auth.uid() AS uid)) OR (select public.is_admin_member())));
alter policy "admins can delete special passes" on public.child_special_passes
  using ((select public.is_admin_member()));
alter policy "admins can insert special passes" on public.child_special_passes
  with check ((select public.is_admin_member()));
alter policy "admins can update special passes" on public.child_special_passes
  using ((select public.is_admin_member()))
  with check ((select public.is_admin_member()));
alter policy "staff and admins can read special passes" on public.child_special_passes
  using (((select public.is_staff_member()) OR (select public.is_admin_member())));
alter policy "admins can delete child_subscriptions" on public.child_subscriptions
  using ((select public.is_admin_member()));
alter policy "admins can insert child_subscriptions" on public.child_subscriptions
  with check ((select public.is_admin_member()));
alter policy "admins can update child_subscriptions" on public.child_subscriptions
  using ((select public.is_admin_member()))
  with check ((select public.is_admin_member()));
alter policy "staff and admins can read child_subscriptions" on public.child_subscriptions
  using (((select public.is_staff_member()) OR (select public.is_admin_member())));
alter policy "staff can read children" on public.children
  using ((select public.is_staff_member()));
alter policy "admin can update customers" on public.customers
  using ((select public.is_admin_member()));
alter policy "staff can read customers" on public.customers
  using ((select public.is_staff_member()));
alter policy "admins and employees read leave requests" on public.employee_leave_requests
  using (((select public.is_admin_member()) OR (employee_id = ( SELECT auth.uid() AS uid))));
alter policy "staff can read own employee row, admin reads all" on public.employees
  using (((id = ( SELECT auth.uid() AS uid)) OR (select public.is_admin_member())));
alter policy "admins can read membership assignment removal history" on public.membership_assignment_removal_history
  using ((select public.is_admin_member()));
alter policy "admin can delete plans" on public.membership_plans
  using ((select public.is_admin_member()));
alter policy "admin can insert plans" on public.membership_plans
  with check ((select public.is_admin_member()));
alter policy "admin can update plans" on public.membership_plans
  using ((select public.is_admin_member()));
alter policy "authenticated users can read active plans and admins all plans" on public.membership_plans
  using (((active = true) OR (select public.is_admin_member())));
alter policy "admins can update registrations" on public.membership_registrations
  using ((select public.is_admin_member()))
  with check ((select public.is_admin_member()));
alter policy "staff can read registrations" on public.membership_registrations
  using (((select public.is_staff_member()) OR (select public.is_admin_member())));
alter policy "admins can delete message templates" on public.message_templates
  using ((select public.is_admin_member()));
alter policy "admins can insert message templates" on public.message_templates
  with check ((select public.is_admin_member()));
alter policy "admins can update message templates" on public.message_templates
  using ((select public.is_admin_member()))
  with check ((select public.is_admin_member()));
alter policy "staff and admins can read message templates" on public.message_templates
  using (((select public.is_staff_member()) OR (select public.is_admin_member())));
alter policy "admins can read party booking edits" on public.party_booking_edits
  using ((select public.is_admin_member()));
alter policy "admins can read party bookings" on public.party_bookings
  using ((select public.is_admin_member()));
alter policy "admins can update party bookings" on public.party_bookings
  using ((select public.is_admin_member()))
  with check ((select public.is_admin_member()));
alter policy "admin can delete party plans" on public.party_plans
  using ((select public.is_admin_member()));
alter policy "admin can insert party plans" on public.party_plans
  with check ((select public.is_admin_member()));
alter policy "admin can update party plans" on public.party_plans
  using ((select public.is_admin_member()))
  with check ((select public.is_admin_member()));
alter policy "anyone can read active party plans" on public.party_plans
  using (((active = true) OR (select public.is_admin_member())));
alter policy "admins can update sessions" on public.play_sessions
  using ((select public.is_admin_member()))
  with check ((select public.is_admin_member()));
alter policy "staff can read sessions" on public.play_sessions
  using ((select public.is_staff_member()));
alter policy "admin can delete shifts" on public.shifts
  using ((select public.is_admin_member()));
alter policy "admin can insert shifts" on public.shifts
  with check ((select public.is_admin_member()));
alter policy "admin can update shifts" on public.shifts
  using ((select public.is_admin_member()));
alter policy "employee can read own shifts, admin reads all" on public.shifts
  using (((employee_id = ( SELECT auth.uid() AS uid)) OR (select public.is_admin_member())));

-- 6. Indexes ------------------------------------------------------------------------
create index if not exists idx_play_sessions_day_pass on public.play_sessions (day_pass_id) where day_pass_id is not null;
create index if not exists idx_play_sessions_ended_at on public.play_sessions (ended_at) where ended_at is not null;
create index if not exists idx_child_subscriptions_assignment_registration on public.child_subscriptions (assignment_registration_id) where assignment_registration_id is not null;
create index if not exists idx_membership_registrations_edited_by on public.membership_registrations (edited_by) where edited_by is not null;
create index if not exists idx_party_bookings_cancelled_by on public.party_bookings (cancelled_by) where cancelled_by is not null;
create index if not exists idx_party_bookings_confirmed_by on public.party_bookings (confirmed_by) where confirmed_by is not null;
create index if not exists idx_party_bookings_customer_accepted_by on public.party_bookings (customer_accepted_by) where customer_accepted_by is not null;
create index if not exists idx_party_bookings_edited_by on public.party_bookings (edited_by) where edited_by is not null;
create index if not exists idx_employee_salary_history_changed_by on public.employee_salary_history (changed_by) where changed_by is not null;
create index if not exists idx_membership_assignment_removal_history_removed_by on public.membership_assignment_removal_history (removed_by) where removed_by is not null;
create index if not exists idx_party_booking_edits_edited_by on public.party_booking_edits (edited_by) where edited_by is not null;

-- 7. Paused staff lose access until an admin unpauses them (decided 2026-12-10).
--    Admins are never treated as paused. The app signs a paused account out
--    with a clear message, and a paused account cannot punch in.
create or replace function public.is_staff_member()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists(
    select 1 from employees
    where id = auth.uid() and (paused_at is null or role = 'admin')
  );
$$;

CREATE OR REPLACE FUNCTION public.employee_onboarding_state()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := auth.uid();
  v_name text;
  v_role text;
  v_must_change boolean;
  v_onboarded_at timestamptz;
  v_terms_id uuid;
  v_terms_version integer;
  v_terms_title text;
  v_terms_body text;
  v_terms_summary text;
  v_terms_published timestamptz;
  v_accepted_at timestamptz;
  v_last_accepted integer;
begin
  if v_uid is null then
    raise exception 'Staff sign-in required.' using errcode = '42501';
  end if;

  select e.name, e.role::text, e.must_change_password, e.onboarded_at
    into v_name, v_role, v_must_change, v_onboarded_at
  from public.employees e
  where e.id = v_uid;
  if v_role is null then
    raise exception 'This account is not registered as a QureoCity staff member.' using errcode = '42501';
  end if;
  if v_role = 'staff' and exists (select 1 from public.employees e where e.id = v_uid and e.paused_at is not null) then
    raise exception 'Your account is paused. Please contact an administrator.' using errcode = '42501';
  end if;

  select t.id, t.version, t.title, t.body, t.change_summary, t.published_at
    into v_terms_id, v_terms_version, v_terms_title, v_terms_body, v_terms_summary, v_terms_published
  from public.terms_versions t
  order by t.version desc
  limit 1;

  if v_terms_id is not null then
    select a.accepted_at into v_accepted_at
    from public.terms_acceptances a
    where a.employee_id = v_uid and a.terms_id = v_terms_id;

    select max(t.version) into v_last_accepted
    from public.terms_acceptances a
    join public.terms_versions t on t.id = a.terms_id
    where a.employee_id = v_uid;
  end if;

  return jsonb_build_object(
    'profile', jsonb_build_object('id', v_uid, 'name', v_name, 'role', v_role),
    'must_change_password', v_must_change,
    'onboarded', v_onboarded_at is not null,
    'terms_accepted', v_terms_id is null or v_accepted_at is not null,
    'last_accepted_version', v_last_accepted,
    'terms', case when v_terms_id is null then null else jsonb_build_object(
      'id', v_terms_id,
      'version', v_terms_version,
      'title', v_terms_title,
      'body', case when v_accepted_at is null then v_terms_body end,
      'change_summary', v_terms_summary,
      'published_at', v_terms_published,
      'accepted_at', v_accepted_at
    ) end
  );
end;
$function$;

create or replace function public.employee_toggle_punch(p_token_hash text default null)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_employee_id uuid := auth.uid();
  v_open_id uuid;
  v_action text;
begin
  if v_employee_id is null or not exists (
    select 1 from employees where id = v_employee_id
  ) then
    raise exception 'Not authorized.' using errcode = 'P0001';
  end if;
  if exists (select 1 from employees where id = v_employee_id and paused_at is not null and role <> 'admin') then
    raise exception 'Your account is paused. Please contact an administrator.' using errcode = 'P0001';
  end if;

  perform pg_advisory_xact_lock(hashtext(v_employee_id::text));

  if p_token_hash is not null then
    begin
      insert into used_qr_tokens (token_hash) values (p_token_hash);
    exception when unique_violation then
      raise exception 'This code was just used — please rescan.'
        using errcode = 'P0001';
    end;
  end if;

  select id into v_open_id
  from attendance_logs
  where employee_id = v_employee_id and punch_out is null
  order by punch_in desc
  limit 1
  for update;

  if v_open_id is not null then
    update attendance_logs
    set punch_out = now()
    where id = v_open_id;
    v_action := 'out';
  else
    insert into attendance_logs (employee_id)
    values (v_employee_id);
    v_action := 'in';
  end if;

  return json_build_object('ok', true, 'action', v_action, 'at', now());
end;
$$;

-- Paused staff stop receiving mobile pushes too.
CREATE OR REPLACE FUNCTION public.mobile_push_resolve_recipients(p_event text, p_exclude_user uuid DEFAULT NULL::uuid, p_target_user uuid DEFAULT NULL::uuid)
 RETURNS TABLE(user_id uuid, role text, expo_push_token text, device_label text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select e.id, e.role::text, d.expo_push_token, d.device_label
  from public.notification_rules r
  join public.notification_preferences np on np.event_type = r.event_type and np.enabled
  join public.employees e on e.id = np.user_id
  join public.mobile_push_devices d on d.user_id = e.id
  where r.event_type = p_event and r.enabled
    and r.event_type not in ('session_ending', 'session_overdue')
    and (p_exclude_user is null or e.id <> p_exclude_user)
    and (p_target_user is null or e.id = p_target_user)
    and (e.role = 'admin' or e.paused_at is null)
    and (e.role = 'admin' or
      (p_event = 'employee_leave' and p_target_user is not null and e.id = p_target_user) or
      r.employee_scope = 'all' or
      (r.employee_scope = 'on_duty' and exists (
        select 1 from public.attendance_logs al where al.employee_id = e.id and al.punch_out is null
      )))
$function$;

commit;
