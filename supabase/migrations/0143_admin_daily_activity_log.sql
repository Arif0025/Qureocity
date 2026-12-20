-- =====================================================================
-- 0143 Admin "Today" activity log
--
-- One row per thing that happened at the venue: a check-in request, a
-- check-in, a check-out, a membership request and its review. Each row
-- keeps a snapshot of the names and plan, plus who did it (customer at
-- the kiosk, a named staff member or admin, or the system), so the day's
-- record survives later edits or deletions of the source rows.
--
-- Rows are written by AFTER triggers that never block the original
-- write: any logging failure is downgraded to a warning.
-- Admins read the log through admin_activity_feed() only.
-- =====================================================================

create table if not exists public.activity_events (
  id           bigint generated always as identity primary key,
  occurred_at  timestamptz not null default now(),
  day          date not null default (now() at time zone 'Asia/Kolkata')::date,
  kind         text not null check (kind in (
                 'checkin_requested', 'child_checkin', 'checkin_discarded',
                 'child_checkout', 'auto_checkout',
                 'membership_submitted', 'membership_added', 'membership_confirmed',
                 'membership_discarded', 'membership_removed')),
  subject_id   uuid,
  child_name   text,
  parent_name  text,
  detail       text,
  actor_id     uuid,
  actor_name   text not null,
  actor_type   text not null check (actor_type in ('customer', 'staff', 'admin', 'system', 'unknown'))
);
create index if not exists activity_events_day_idx on public.activity_events(day, occurred_at desc);
create index if not exists activity_events_subject_idx on public.activity_events(subject_id);

alter table public.activity_events enable row level security;
revoke all on public.activity_events from public, anon, authenticated;

-- Who is making the current request.
create or replace function public.activity_current_actor(
  out actor_id uuid, out actor_name text, out actor_type text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_role text := coalesce(nullif(current_setting('request.jwt.claim.role', true), ''),
                          (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'));
begin
  if v_uid is not null then
    select e.id, e.name, e.role::text into actor_id, actor_name, actor_type
    from public.employees e where e.id = v_uid;
    if actor_id is not null then return; end if;
    actor_id := v_uid; actor_name := 'Signed-in user'; actor_type := 'unknown';
    return;
  end if;
  if v_role = 'anon' then
    actor_name := 'Customer at kiosk'; actor_type := 'customer';
  else
    -- service role, scheduled jobs and direct SQL
    actor_name := 'System'; actor_type := 'system';
  end if;
end;
$$;
revoke all on function public.activity_current_actor() from public, anon, authenticated;

create or replace function public.activity_session_detail(p_session public.play_sessions)
returns text
language sql
stable
set search_path = ''
as $$
  select case
    when p_session.special_pass_id is not null or p_session.revenue_visit_type = 'special' then 'Special event'
    when p_session.day_pass_name is not null then p_session.day_pass_name
    when p_session.revenue_visit_type = 'walk_in' then 'Day pass'
    when p_session.revenue_visit_type = 'membership' then 'Membership visit'
    else 'Visit'
  end
  || case when p_session.duration_mins is null then ' · Unlimited'
          else ' · ' || case when p_session.duration_mins % 60 = 0 then (p_session.duration_mins / 60)::text || 'h'
                             else p_session.duration_mins::text || 'm' end end;
$$;
revoke all on function public.activity_session_detail(public.play_sessions) from public, anon, authenticated;

create or replace function public.trg_activity_session_events()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_kind text;
  v_child text;
  v_parent text;
  v_actor record;
begin
  if tg_op = 'INSERT' then
    v_kind := case new.status::text when 'active' then 'child_checkin' when 'pending_payment' then 'checkin_requested' end;
  elsif new.status is distinct from old.status then
    v_kind := case
      when new.status::text = 'active' then 'child_checkin'
      when new.status::text = 'discarded' then 'checkin_discarded'
      when old.status::text = 'active' and new.status::text = 'completed' then 'child_checkout'
      when old.status::text = 'active' and new.status::text = 'expired' then 'auto_checkout'
    end;
  end if;
  if v_kind is null then return null; end if;

  begin
    select c.name, cu.name into v_child, v_parent
    from public.children c join public.customers cu on cu.id = c.customer_id
    where c.id = new.child_id;
    select * into v_actor from public.activity_current_actor();
    if v_kind = 'auto_checkout' then
      v_actor.actor_id := null; v_actor.actor_name := 'Automatic check-out'; v_actor.actor_type := 'system';
    end if;
    insert into public.activity_events(kind, subject_id, child_name, parent_name, detail, actor_id, actor_name, actor_type)
    values (v_kind, new.id, v_child, v_parent, public.activity_session_detail(new),
            v_actor.actor_id, v_actor.actor_name, v_actor.actor_type);
  exception when others then
    raise warning 'activity log (session) skipped: %', sqlerrm;
  end;
  return null;
end;
$$;

drop trigger if exists trg_activity_session_events on public.play_sessions;
create trigger trg_activity_session_events
  after insert or update of status on public.play_sessions
  for each row execute function public.trg_activity_session_events();

create or replace function public.activity_registration_detail(p_reg public.membership_registrations)
returns text
language sql
stable
set search_path = ''
as $$
  select concat_ws(' · ',
    case p_reg.registration_type when 'renewal' then 'Renewal' when 'special' then 'Special day' else 'New membership' end,
    coalesce(p_reg.plan_name_snapshot, (select p.name from public.membership_plans p where p.id = p_reg.plan_id)),
    'Receipt ' || p_reg.receipt_number);
$$;
revoke all on function public.activity_registration_detail(public.membership_registrations) from public, anon, authenticated;

create or replace function public.trg_activity_registration_events()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.membership_registrations;
  v_kind text;
  v_actor record;
begin
  if tg_op = 'DELETE' then
    v_row := old; v_kind := 'membership_removed';
  elsif tg_op = 'INSERT' then
    v_row := new;
    v_kind := case new.status::text when 'pending' then 'membership_submitted' when 'confirmed' then 'membership_added' end;
  elsif new.status is distinct from old.status then
    v_row := new;
    v_kind := case new.status::text when 'confirmed' then 'membership_confirmed' when 'discarded' then 'membership_discarded' end;
  end if;
  if v_kind is null then return null; end if;

  begin
    select * into v_actor from public.activity_current_actor();
    insert into public.activity_events(kind, subject_id, child_name, parent_name, detail, actor_id, actor_name, actor_type)
    values (v_kind, v_row.id, v_row.child_name, v_row.parent_name, public.activity_registration_detail(v_row),
            v_actor.actor_id, v_actor.actor_name, v_actor.actor_type);
    -- Light housekeeping without a schedule: keep 90 days.
    if random() < 0.02 then
      delete from public.activity_events
      where day < (now() at time zone 'Asia/Kolkata')::date - 90;
    end if;
  exception when others then
    raise warning 'activity log (registration) skipped: %', sqlerrm;
  end;
  return null;
end;
$$;

drop trigger if exists trg_activity_registration_events on public.membership_registrations;
create trigger trg_activity_registration_events
  after insert or update of status or delete on public.membership_registrations
  for each row execute function public.trg_activity_registration_events();

-- ---------------------------------------------------------------------
-- Admin feed for one day (default: today in India).
-- ---------------------------------------------------------------------
create or replace function public.admin_activity_feed(p_day date default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_day date := coalesce(p_day, (now() at time zone 'Asia/Kolkata')::date);
begin
  if not public.is_admin_member() then
    raise exception 'Admin access required.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'day', v_day,
    'counts', (
      select jsonb_build_object(
        'checkins', count(*) filter (where kind = 'child_checkin'),
        'checkouts', count(*) filter (where kind in ('child_checkout', 'auto_checkout')),
        'requests', count(*) filter (where kind in ('checkin_requested', 'membership_submitted')),
        'memberships', count(*) filter (where kind like 'membership\_%'))
      from public.activity_events where day = v_day
    ),
    'events', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', e.id, 'at', e.occurred_at, 'kind', e.kind, 'subject_id', e.subject_id,
        'child_name', e.child_name, 'parent_name', e.parent_name, 'detail', e.detail,
        'actor_name', e.actor_name, 'actor_type', e.actor_type) order by e.occurred_at desc, e.id desc)
      from (
        select * from public.activity_events
        where day = v_day
        order by occurred_at desc, id desc
        limit 500
      ) e
    ), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.admin_activity_feed(date) from public, anon;
grant execute on function public.admin_activity_feed(date) to authenticated;

-- ---------------------------------------------------------------------
-- Backfill today so the feed isn't empty on the day this is applied.
-- Who made earlier check-ins wasn't recorded, so those show "Not recorded";
-- registration reviews use the saved reviewer.
-- ---------------------------------------------------------------------
do $$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if exists (select 1 from public.activity_events where day = v_today) then return; end if;

  insert into public.activity_events(occurred_at, day, kind, subject_id, child_name, parent_name, detail, actor_name, actor_type)
  select ps.start_time, v_today, 'child_checkin', ps.id, c.name, cu.name, public.activity_session_detail(ps), 'Not recorded', 'unknown'
  from public.play_sessions ps
  join public.children c on c.id = ps.child_id
  join public.customers cu on cu.id = c.customer_id
  where (ps.start_time at time zone 'Asia/Kolkata')::date = v_today
    and ps.status::text in ('active', 'completed', 'expired');

  insert into public.activity_events(occurred_at, day, kind, subject_id, child_name, parent_name, detail, actor_name, actor_type)
  select ps.ended_at, v_today, case when ps.status::text = 'expired' then 'auto_checkout' else 'child_checkout' end,
         ps.id, c.name, cu.name, public.activity_session_detail(ps),
         case when ps.status::text = 'expired' then 'Automatic check-out' else 'Not recorded' end,
         case when ps.status::text = 'expired' then 'system' else 'unknown' end
  from public.play_sessions ps
  join public.children c on c.id = ps.child_id
  join public.customers cu on cu.id = c.customer_id
  where ps.ended_at is not null
    and (ps.ended_at at time zone 'Asia/Kolkata')::date = v_today
    and ps.status::text in ('completed', 'expired');

  insert into public.activity_events(occurred_at, day, kind, subject_id, child_name, parent_name, detail, actor_name, actor_type)
  select r.submitted_at, v_today, 'membership_submitted', r.id, r.child_name, r.parent_name,
         public.activity_registration_detail(r), 'Not recorded', 'unknown'
  from public.membership_registrations r
  where (r.submitted_at at time zone 'Asia/Kolkata')::date = v_today;

  insert into public.activity_events(occurred_at, day, kind, subject_id, child_name, parent_name, detail, actor_id, actor_name, actor_type)
  select r.reviewed_at, v_today,
         case r.status::text when 'confirmed' then 'membership_confirmed' else 'membership_discarded' end,
         r.id, r.child_name, r.parent_name, public.activity_registration_detail(r),
         e.id, coalesce(e.name, 'Not recorded'), coalesce(e.role::text, 'unknown')
  from public.membership_registrations r
  left join public.employees e on e.id = r.reviewed_by
  where r.reviewed_at is not null
    and (r.reviewed_at at time zone 'Asia/Kolkata')::date = v_today
    and r.status::text in ('confirmed', 'discarded');
end $$;

notify pgrst, 'reload schema';
