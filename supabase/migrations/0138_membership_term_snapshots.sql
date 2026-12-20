-- Preserve the membership dates as they were assigned so a customer history
-- remains accurate after the current child_subscriptions row is renewed or edited.
alter table public.membership_registrations
  add column if not exists membership_started_on date,
  add column if not exists membership_expires_on date;

-- Existing assignment receipts have an explicit link to the current
-- subscription, so these dates can be backfilled without guessing.
update public.membership_registrations r
set membership_started_on = s.started_on,
    membership_expires_on = s.expires_on
from public.child_subscriptions s
where s.assignment_registration_id = r.id
  and r.registration_type in ('new', 'renewal')
  and r.membership_started_on is null;

create or replace function public.snapshot_membership_registration_term()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_child_id uuid;
  v_started_on date;
  v_expires_on date;
begin
  if new.status <> 'confirmed'
    or new.registration_type not in ('new', 'renewal')
    or new.plan_id is null
    or new.membership_started_on is not null then
    return new;
  end if;

  v_child_id := coalesce(new.child_id, new.renewal_child_id);
  if v_child_id is null then
    return new;
  end if;

  select started_on, expires_on
    into v_started_on, v_expires_on
  from public.child_subscriptions
  where child_id = v_child_id and plan_id = new.plan_id;

  if found then
    new.membership_started_on := v_started_on;
    new.membership_expires_on := v_expires_on;
  end if;
  return new;
end;
$$;

revoke all on function public.snapshot_membership_registration_term() from public, anon, authenticated;
drop trigger if exists snapshot_membership_registration_term on public.membership_registrations;
create trigger snapshot_membership_registration_term
before insert or update of status, child_id, renewal_child_id, plan_id
on public.membership_registrations
for each row execute function public.snapshot_membership_registration_term();

notify pgrst, 'reload schema';
