create or replace function public.admin_revenue_items(p_start date, p_end date, p_category text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  day_start timestamptz := p_start::timestamp at time zone 'Asia/Kolkata';
  day_end timestamptz := (p_end + 1)::timestamp at time zone 'Asia/Kolkata';
  result jsonb;
begin
  if not public.is_admin_member() then
    raise exception 'Admin access required.' using errcode = '42501';
  end if;
  if p_start is null or p_end is null or p_end < p_start or p_end - p_start > 30
     or p_category is null or p_category not in ('membership', 'walk_in', 'party', 'special') then
    raise exception 'Choose a valid revenue category and date range.' using errcode = '22023';
  end if;

  with items as (
    select r.id as item_id,
      case when r.registration_type = 'special' then 'special' else 'membership' end as category,
      r.reviewed_at as occurred_at,
      coalesce(nullif(btrim(registration_child.name), ''), nullif(btrim(r.child_name), ''), 'Child') as title,
      coalesce(r.parent_name, '') || case when r.receipt_number is null then '' else ' · Receipt ' || r.receipt_number end as subtitle,
      coalesce(r.revenue_price_override, r.estimated_plan_price) as amount,
      r.revenue_price_override is not null as has_override,
      not r.revenue_excluded as included
    from public.membership_registrations r
    left join public.children registration_child on registration_child.id = coalesce(r.child_id, r.renewal_child_id)
    where r.status = 'confirmed' and r.registration_type in ('new', 'renewal', 'special')
      and r.reviewed_at >= day_start and r.reviewed_at < day_end
    union all
    select ps.id, 'walk_in', ps.start_time,
      coalesce(ch.name, 'Child'), coalesce(cu.name, '') || case when ps.duration_mins is null then '' else ' · ' || ps.duration_mins::text || ' min' end,
      coalesce(ps.revenue_price_override, ps.estimated_walkin_price), ps.revenue_price_override is not null,
      not ps.revenue_excluded
    from public.play_sessions ps
    join public.children ch on ch.id = ps.child_id
    left join public.customers cu on cu.id = ch.customer_id
    where ps.start_time >= day_start and ps.start_time < day_end
      and ps.status in ('active', 'completed', 'expired') and ps.revenue_visit_type = 'walk_in'
    union all
    select p.id, 'party', p.reviewed_at,
      coalesce(p.plan_name, 'Party booking'),
      coalesce(p.child_name, '') || case when p.parent_name is null then '' else ' · ' || p.parent_name end,
      coalesce(p.revenue_price_override, p.confirmed_revenue_price), p.revenue_price_override is not null,
      not p.revenue_excluded
    from public.party_bookings p
    where p.status = 'confirmed' and p.reviewed_at >= day_start and p.reviewed_at < day_end
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'item_id', item_id, 'category', category, 'occurred_at', occurred_at,
    'title', title, 'subtitle', subtitle, 'amount', amount,
    'has_override', has_override, 'included', included
  ) order by occurred_at desc, title), '[]'::jsonb)
  into result from items where category = p_category;
  return result;
end;
$$;

notify pgrst, 'reload schema';
