-- Freeze revenue estimates at the event. Older memberships can be backfilled
-- because their prices were unchanged before this migration.
alter table public.membership_registrations disable trigger capture_registration_estimate_price;
update public.membership_registrations r
set estimated_plan_price = p.price
from public.membership_plans p
where p.id = r.plan_id
  and r.status = 'confirmed'
  and r.registration_type in ('new', 'renewal', 'special')
  and r.estimated_plan_price is null
  and p.price is not null;
alter table public.membership_registrations enable trigger capture_registration_estimate_price;

alter table public.play_sessions
  add column revenue_visit_type text check (revenue_visit_type in ('membership', 'walk_in', 'special')),
  add column estimated_walkin_price numeric(10, 2) check (estimated_walkin_price >= 0);

-- Keep the existing classification for legacy visits where possible.
-- The price paid for an old walk-in cannot be inferred from today's settings.
update public.play_sessions ps
set revenue_visit_type = case
  when ps.special_pass_id is not null then 'special'
  when exists (
    select 1 from public.child_subscriptions cs
    where cs.child_id = ps.child_id
      and cs.started_on <= (ps.start_time at time zone 'Asia/Kolkata')::date
      and (cs.expires_on is null or cs.expires_on >= (ps.start_time at time zone 'Asia/Kolkata')::date)
  ) then 'membership'
  else 'walk_in'
end;

create function public.capture_visit_revenue()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  visit_day date;
begin
  if tg_op = 'UPDATE' then
    new.revenue_visit_type := old.revenue_visit_type;
    new.estimated_walkin_price := old.estimated_walkin_price;
    return new;
  end if;

  visit_day := (new.start_time at time zone 'Asia/Kolkata')::date;
  new.estimated_walkin_price := null;
  if new.special_pass_id is not null then
    new.revenue_visit_type := 'special';
  elsif exists (
    select 1 from public.child_subscriptions cs
    where cs.child_id = new.child_id and cs.started_on <= visit_day
      and public.child_membership_is_active(cs.active, cs.expires_on, cs.max_visits, cs.visits_used, visit_day)
  ) then
    new.revenue_visit_type := 'membership';
  else
    new.revenue_visit_type := 'walk_in';
    if visit_day = (now() at time zone 'Asia/Kolkata')::date then
      select case new.duration_mins when 60 then s.walkin_rate_60 when 120 then s.walkin_rate_120 end
      into new.estimated_walkin_price
      from public.app_settings s where s.id = true;
    end if;
  end if;
  return new;
end;
$$;

create trigger capture_visit_revenue
before insert or update of revenue_visit_type, estimated_walkin_price on public.play_sessions
for each row execute function public.capture_visit_revenue();

alter table public.party_bookings
  add column confirmed_revenue_price numeric(10, 2);

update public.party_bookings
set confirmed_revenue_price = coalesce(admin_quote, plan_price)
where status = 'confirmed';

create function public.capture_party_revenue()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if old.status = 'confirmed' and new.status = 'confirmed' then
      new.confirmed_revenue_price := old.confirmed_revenue_price;
      return new;
    end if;
  end if;
  new.confirmed_revenue_price := case when new.status = 'confirmed' then coalesce(new.admin_quote, new.plan_price) end;
  return new;
end;
$$;

create trigger capture_party_revenue
before insert or update of status, confirmed_revenue_price on public.party_bookings
for each row execute function public.capture_party_revenue();

revoke all on function public.capture_visit_revenue() from public, anon, authenticated;
revoke all on function public.capture_party_revenue() from public, anon, authenticated;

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
           r.estimated_plan_price as amount
    from public.membership_registrations r
    where r.status = 'confirmed'
      and r.registration_type in ('new', 'renewal', 'special')
      and r.reviewed_at >= day_start and r.reviewed_at < day_end
    union all
    select 'walk_in', ps.estimated_walkin_price
    from public.play_sessions ps
    where ps.start_time >= day_start and ps.start_time < day_end
      and ps.status in ('active', 'completed', 'expired')
      and ps.revenue_visit_type = 'walk_in'
    union all
    select 'party', p.confirmed_revenue_price
    from public.party_bookings p
    where p.status = 'confirmed' and p.reviewed_at >= day_start and p.reviewed_at < day_end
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

create or replace function public.admin_daily_revenue_estimate(p_day date)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select public.admin_revenue_estimate_range(p_day, p_day) - array['party', 'party_unpriced', 'party_priced'];
$$;

notify pgrst, 'reload schema';
