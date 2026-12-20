create function public.admin_revenue_estimate_range(p_start date, p_end date)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  day_start timestamptz := p_start::timestamp at time zone 'Asia/Kolkata';
  day_end timestamptz := (p_end + 1)::timestamp at time zone 'Asia/Kolkata';
  result jsonb;
begin
  if not public.is_admin_member() then
    raise exception 'Admin access required.' using errcode = '42501';
  end if;

  if p_start is null or p_end is null or p_end < p_start or p_end - p_start > 29 then
    raise exception 'Choose a range of one to thirty days.' using errcode = '22023';
  end if;
  with registration_amounts as (
    select case when r.registration_type = 'special' then 'special' else 'membership' end as kind,
           coalesce(r.estimated_plan_price, mp.price) as amount
    from public.membership_registrations r
    left join public.membership_plans mp on mp.id = r.plan_id
    where r.status = 'confirmed'
      and r.registration_type in ('new', 'renewal', 'special')
      and r.reviewed_at >= day_start and r.reviewed_at < day_end
  ), walkin_amounts as (
    select 'walk_in' as kind,
           case ps.duration_mins when 60 then settings.walkin_rate_60 when 120 then settings.walkin_rate_120 end as amount
    from public.play_sessions ps
    left join public.app_settings settings on settings.id = true
    where ps.start_time >= day_start and ps.start_time < day_end
      and ps.status in ('active', 'completed', 'expired')
      and public.checkin_visit_type(ps.id) = 'walk_in'
  ), party_amounts as (
    select 'party' as kind, coalesce(admin_quote, plan_price) as amount
    from public.party_bookings
    where status = 'confirmed' and reviewed_at >= day_start and reviewed_at < day_end
  ), amounts as (
    select * from registration_amounts union all select * from walkin_amounts
    union all select * from party_amounts
  )
  select jsonb_build_object(
    'membership', coalesce(sum(amount) filter (where kind = 'membership'), 0),
    'walk_in', coalesce(sum(amount) filter (where kind = 'walk_in'), 0),
    'special', coalesce(sum(amount) filter (where kind = 'special'), 0),
    'party', coalesce(sum(amount) filter (where kind = 'party'), 0),
    'unpriced', count(*) filter (where amount is null and kind <> 'party'),
    'priced', count(amount) filter (where kind <> 'party')
  ) into result from amounts;

  return result;
end;
$$;

revoke all on function public.admin_revenue_estimate_range(date, date) from public, anon;
grant execute on function public.admin_revenue_estimate_range(date, date) to authenticated;

notify pgrst, 'reload schema';
