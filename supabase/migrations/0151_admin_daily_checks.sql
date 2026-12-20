create table public.daily_revenue_reviews (
  business_day date not null,
  child_id uuid not null references public.children(id) on delete cascade,
  decision text not null check (decision in ('day_pass', 'membership', 'both')),
  visit_ids uuid[] not null,
  registration_ids uuid[] not null,
  reviewed_by uuid references public.employees(id) on delete set null,
  reviewed_at timestamptz not null default now(),
  primary key (business_day, child_id)
);
alter table public.daily_revenue_reviews enable row level security;
revoke all on public.daily_revenue_reviews from public, anon, authenticated;

create function public.admin_daily_checks(p_day date)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  day_start timestamptz := p_day::timestamp at time zone 'Asia/Kolkata';
  day_end timestamptz := (p_day + 1)::timestamp at time zone 'Asia/Kolkata';
  closing_time timestamptz := (p_day + time '21:00') at time zone 'Asia/Kolkata';
begin
  if not public.is_admin_member() then
    raise exception 'Admin access required.' using errcode = '42501';
  end if;
  return (
    with visits as (
      select s.* from public.play_sessions s where s.start_time >= day_start
        and s.start_time < day_end and s.status in ('active', 'completed', 'expired')
    ), passes as (
      select v.child_id, array_agg(v.id order by v.id) ids,
        sum(coalesce(v.revenue_price_override, v.estimated_walkin_price)) amount
      from visits v where v.revenue_visit_type = 'walk_in' group by v.child_id
    ), memberships as (
      select coalesce(r.child_id, r.renewal_child_id) child_id,
        array_agg(r.id order by r.id) ids,
        sum(coalesce(r.revenue_price_override, r.estimated_plan_price)) amount
      from public.membership_registrations r
      where r.status = 'confirmed' and r.registration_type in ('new', 'renewal')
        and r.submitted_at >= day_start and r.submitted_at < day_end
      group by 1
    ), findings as (
      select 'staff' kind, e.id subject_id, e.name subject_name,
        jsonb_build_object('punches', jsonb_agg(jsonb_build_object('in', a.punch_in, 'out', a.punch_out) order by a.punch_in)) details
      from public.attendance_logs a join public.employees e on e.id = a.employee_id
      where a.punch_in >= day_start and a.punch_in < day_end
      group by e.id, e.name
      having count(*) > 1 or bool_or(a.punch_out < a.punch_in)
        or (now() >= closing_time and bool_or(a.punch_out is null))
      union all
      select 'visits', c.id, c.name,
        jsonb_build_object('visits', jsonb_agg(jsonb_build_object('in', v.start_time, 'out', v.ended_at, 'status', v.status) order by v.start_time))
      from visits v join public.children c on c.id = v.child_id
      group by c.id, c.name
      having count(*) > 1 or bool_or(v.ended_at < v.start_time)
        or (now() >= closing_time and bool_or(v.status = 'active'))
      union all
      select 'missing_price', c.id, c.name, jsonb_build_object('price_items', count(*))
      from (
        select v.child_id from visits v
        where v.revenue_visit_type = 'walk_in' and not v.revenue_excluded
          and coalesce(v.revenue_price_override, v.estimated_walkin_price) is null
        union all
        select coalesce(r.child_id, r.renewal_child_id) from public.membership_registrations r
        where r.status = 'confirmed' and r.registration_type in ('new', 'renewal', 'special')
          and r.reviewed_at >= day_start and r.reviewed_at < day_end and not r.revenue_excluded
          and coalesce(r.revenue_price_override, r.estimated_plan_price) is null
      ) unpriced join public.children c on c.id = unpriced.child_id
      group by c.id, c.name
      union all
      select 'pending_membership', c.id, c.name,
        jsonb_build_object('day_pass', p.amount, 'pending_count', count(*))
      from passes p join public.children c on c.id = p.child_id
      join public.membership_registrations r on coalesce(r.child_id, r.renewal_child_id) = p.child_id
        and r.status = 'pending' and r.registration_type in ('new','renewal')
        and r.submitted_at >= day_start and r.submitted_at < day_end
      group by c.id, c.name, p.amount
      union all
      select 'revenue', c.id, c.name,
        jsonb_build_object('day_pass', p.amount, 'membership', m.amount, 'visit_ids', p.ids, 'registration_ids', m.ids,
          'decision', case when rr.visit_ids = p.ids and rr.registration_ids = m.ids then rr.decision end)
      from passes p join memberships m using (child_id)
      join public.children c on c.id = p.child_id
      left join public.daily_revenue_reviews rr on rr.child_id = c.id and rr.business_day = p_day
    )
    select coalesce(jsonb_agg(to_jsonb(f) order by f.kind, f.subject_name, f.subject_id), '[]'::jsonb)
    from findings f
  );
end;
$$;

create function public.admin_review_daily_revenue(
  p_day date, p_child_id uuid, p_decision text, p_visit_ids uuid[], p_registration_ids uuid[]
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  finding jsonb;
begin
  if not public.is_admin_member() then
    raise exception 'Admin access required.' using errcode = '42501';
  end if;
  if p_decision is null or p_decision not in ('day_pass', 'membership', 'both') then
    raise exception 'Choose which revenue to include.' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_child_id::text || p_day::text, 0));
  select value->'details' into finding
  from jsonb_array_elements(public.admin_daily_checks(p_day))
  where value->>'kind' = 'revenue' and value->>'subject_id' = p_child_id::text;
  if finding is null or finding->'visit_ids' is distinct from to_jsonb(p_visit_ids)
    or finding->'registration_ids' is distinct from to_jsonb(p_registration_ids) then
    raise exception 'The matching revenue records have changed. Refresh Daily Checks before deciding.';
  end if;
  update public.play_sessions set revenue_excluded = p_decision = 'membership'
    where id = any(p_visit_ids);
  update public.membership_registrations set revenue_excluded = p_decision = 'day_pass'
    where id = any(p_registration_ids);
  insert into public.daily_revenue_reviews
    (business_day, child_id, decision, visit_ids, registration_ids, reviewed_by)
  values (p_day, p_child_id, p_decision, p_visit_ids, p_registration_ids, auth.uid())
  on conflict (business_day, child_id) do update set decision = excluded.decision,
    visit_ids = excluded.visit_ids, registration_ids = excluded.registration_ids,
    reviewed_by = excluded.reviewed_by, reviewed_at = now();
end;
$$;

revoke all on function public.admin_daily_checks(date) from public, anon;
revoke all on function public.admin_review_daily_revenue(date, uuid, text, uuid[], uuid[]) from public, anon;
grant execute on function public.admin_daily_checks(date) to authenticated;
grant execute on function public.admin_review_daily_revenue(date, uuid, text, uuid[], uuid[]) to authenticated;
notify pgrst, 'reload schema';
