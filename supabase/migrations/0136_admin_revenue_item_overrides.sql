-- Keep source transactions intact when an admin corrects or removes a line
-- from the estimate. Overrides and exclusions affect only revenue reporting.
alter table public.membership_registrations
  add column if not exists revenue_price_override numeric(10, 2) check (revenue_price_override is null or revenue_price_override >= 0),
  add column if not exists revenue_excluded boolean not null default false;
alter table public.play_sessions
  add column if not exists revenue_price_override numeric(10, 2) check (revenue_price_override is null or revenue_price_override >= 0),
  add column if not exists revenue_excluded boolean not null default false;
alter table public.party_bookings
  add column if not exists revenue_price_override numeric(10, 2) check (revenue_price_override is null or revenue_price_override >= 0),
  add column if not exists revenue_excluded boolean not null default false;

create or replace function public.admin_revenue_estimate_range(p_start date, p_end date)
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
  if p_start is null or p_end is null or p_end < p_start or p_end - p_start > 30 then
    raise exception 'Choose a range of one to thirty-one days.' using errcode = '22023';
  end if;

  with amounts as (
    select case when r.registration_type = 'special' then 'special' else 'membership' end as kind,
           coalesce(r.revenue_price_override, r.estimated_plan_price) as amount
    from public.membership_registrations r
    where r.status = 'confirmed' and not r.revenue_excluded
      and r.registration_type in ('new', 'renewal', 'special')
      and r.reviewed_at >= day_start and r.reviewed_at < day_end
    union all
    select 'walk_in', coalesce(ps.revenue_price_override, ps.estimated_walkin_price)
    from public.play_sessions ps
    where ps.start_time >= day_start and ps.start_time < day_end
      and ps.status in ('active', 'completed', 'expired')
      and ps.revenue_visit_type = 'walk_in' and not ps.revenue_excluded
    union all
    select 'party', coalesce(p.revenue_price_override, p.confirmed_revenue_price)
    from public.party_bookings p
    where p.status = 'confirmed' and not p.revenue_excluded
      and p.reviewed_at >= day_start and p.reviewed_at < day_end
  )
  select jsonb_build_object(
    'membership', coalesce(sum(amount) filter (where kind = 'membership'), 0),
    'walk_in', coalesce(sum(amount) filter (where kind = 'walk_in'), 0),
    'special', coalesce(sum(amount) filter (where kind = 'special'), 0),
    'party', coalesce(sum(amount) filter (where kind = 'party'), 0),
    'unpriced', count(*) filter (where amount is null and kind <> 'party'),
    'priced', count(amount) filter (where kind <> 'party'),
    'party_unpriced', count(*) filter (where amount is null and kind = 'party'),
    'party_priced', count(amount) filter (where kind = 'party')
  ) into result from amounts;
  return result;
end;
$$;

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

create or replace function public.admin_update_revenue_item(
  p_item_id uuid,
  p_category text,
  p_price numeric,
  p_excluded boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  changed integer := 0;
begin
  if not public.is_admin_member() then
    raise exception 'Admin access required.' using errcode = '42501';
  end if;
  if p_price < 0 or p_price > 10000000 or p_excluded is null then
    raise exception 'Enter a valid non-negative revenue amount.' using errcode = '22023';
  end if;

  if p_category in ('membership', 'special') then
    update public.membership_registrations
    set revenue_price_override = p_price, revenue_excluded = p_excluded
    where id = p_item_id and status = 'confirmed'
      and registration_type in ('new', 'renewal', 'special')
      and (case when registration_type = 'special' then 'special' else 'membership' end) = p_category;
    get diagnostics changed = row_count;
  elsif p_category = 'walk_in' then
    update public.play_sessions
    set revenue_price_override = p_price, revenue_excluded = p_excluded
    where id = p_item_id and status in ('active', 'completed', 'expired') and revenue_visit_type = 'walk_in';
    get diagnostics changed = row_count;
  elsif p_category = 'party' then
    update public.party_bookings
    set revenue_price_override = p_price, revenue_excluded = p_excluded
    where id = p_item_id and status = 'confirmed';
    get diagnostics changed = row_count;
  else
    raise exception 'Unknown revenue category.' using errcode = '22023';
  end if;

  if changed <> 1 then
    raise exception 'Revenue item was not found or is no longer eligible.' using errcode = 'P0002';
  end if;
  return jsonb_build_object('success', true, 'item_id', p_item_id);
end;
$$;

revoke all on function public.admin_revenue_items(date, date, text) from public, anon;
grant execute on function public.admin_revenue_items(date, date, text) to authenticated;
revoke all on function public.admin_update_revenue_item(uuid, text, numeric, boolean) from public, anon;
grant execute on function public.admin_update_revenue_item(uuid, text, numeric, boolean) to authenticated;
notify pgrst, 'reload schema';
