-- 0157: daily checks return the ids of the punches, visits and memberships
-- behind each finding, so admins can edit or remove them from the Needs
-- attention card. Run after 0151 (any time after 0156).
begin;

create or replace function public.admin_daily_checks(p_day date)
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
        jsonb_build_object('punches', jsonb_agg(jsonb_build_object('id', a.id, 'in', a.punch_in, 'out', a.punch_out) order by a.punch_in)) details
      from public.attendance_logs a join public.employees e on e.id = a.employee_id
      where a.punch_in >= day_start and a.punch_in < day_end
      group by e.id, e.name
      having count(*) > 1 or bool_or(a.punch_out < a.punch_in)
        or (now() >= closing_time and bool_or(a.punch_out is null))
      union all
      select 'visits', c.id, c.name,
        jsonb_build_object('visits', jsonb_agg(jsonb_build_object('id', v.id, 'in', v.start_time, 'out', v.ended_at, 'status', v.status, 'type', v.revenue_visit_type) order by v.start_time))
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
          'visits', (select jsonb_agg(jsonb_build_object('id', v.id, 'in', v.start_time, 'out', v.ended_at, 'status', v.status, 'type', v.revenue_visit_type) order by v.start_time)
            from visits v where v.id = any(p.ids)),
          'memberships', (select jsonb_agg(jsonb_build_object('id', r.id, 'plan_name', mp.name, 'type', r.registration_type,
              'amount', coalesce(r.revenue_price_override, r.estimated_plan_price)) order by r.submitted_at)
            from public.membership_registrations r left join public.membership_plans mp on mp.id = r.plan_id where r.id = any(m.ids)),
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

revoke all on function public.admin_daily_checks(date) from public, anon;
grant execute on function public.admin_daily_checks(date) to authenticated;

commit;
notify pgrst, 'reload schema';
