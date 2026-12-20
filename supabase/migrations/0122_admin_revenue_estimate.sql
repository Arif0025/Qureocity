-- Configured prices are used for estimates only. They do not record payment.
alter table public.app_settings
  add column walkin_rate_60 numeric(10, 2) check (walkin_rate_60 >= 0),
  add column walkin_rate_120 numeric(10, 2) check (walkin_rate_120 >= 0);

alter table public.membership_registrations
  add column estimated_plan_price numeric(10, 2);

create function public.capture_registration_estimate_price()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' then
    if old.status = 'confirmed' and new.status = 'confirmed' then
      new.estimated_plan_price := old.estimated_plan_price;
      return new;
    end if;
  end if;

  new.estimated_plan_price := null;
  if new.status = 'confirmed' then
    select price into new.estimated_plan_price from public.membership_plans where id = new.plan_id;
  end if;
  return new;
end;
$$;

create trigger capture_registration_estimate_price
before insert or update of status, estimated_plan_price on public.membership_registrations
for each row execute function public.capture_registration_estimate_price();

create index idx_registration_estimate_reviewed
  on public.membership_registrations(reviewed_at) where status = 'confirmed';

create function public.admin_daily_revenue_estimate(p_day date)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  day_start timestamptz := p_day::timestamp at time zone 'Asia/Kolkata';
  day_end timestamptz := (p_day + 1)::timestamp at time zone 'Asia/Kolkata';
  result jsonb;
begin
  if not public.is_admin_member() then
    raise exception 'Admin access required.' using errcode = '42501';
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
  ), amounts as (
    select * from registration_amounts union all select * from walkin_amounts
  )
  select jsonb_build_object(
    'membership', coalesce(sum(amount) filter (where kind = 'membership'), 0),
    'walk_in', coalesce(sum(amount) filter (where kind = 'walk_in'), 0),
    'special', coalesce(sum(amount) filter (where kind = 'special'), 0),
    'unpriced', count(*) filter (where amount is null),
    'priced', count(amount)
  ) into result from amounts;

  return result;
end;
$$;

revoke all on function public.admin_daily_revenue_estimate(date) from public, anon;
grant execute on function public.admin_daily_revenue_estimate(date) to authenticated;

notify pgrst, 'reload schema';
