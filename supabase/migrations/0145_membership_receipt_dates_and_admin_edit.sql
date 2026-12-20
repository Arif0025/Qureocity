-- 0145: Membership history receipts
-- 1. Fill the start and expiry dates on the newest approved receipt for each
--    child when it matches the child's live subscription. 0138 only filled
--    receipts linked by a direct admin assignment, so receipts approved from
--    a request before 0138 were left without dates. Older receipts are left
--    as they are (their real dates were never saved).
-- 2. An admin-only RPC to correct any approved membership receipt.
-- Safe to run more than once.

alter table public.membership_registrations
  add column if not exists edited_at timestamptz,
  add column if not exists edited_by uuid references public.employees(id) on delete set null;

-- 1. Backfill --------------------------------------------------------------
with newest as (
  select distinct on (coalesce(r.child_id, r.renewal_child_id))
         r.id, r.plan_id, r.membership_started_on,
         coalesce(r.child_id, r.renewal_child_id) as child_id
  from public.membership_registrations r
  where r.status = 'confirmed'
    and r.registration_type in ('new', 'renewal')
    and coalesce(r.child_id, r.renewal_child_id) is not null
  order by coalesce(r.child_id, r.renewal_child_id),
           r.reviewed_at desc nulls last, r.submitted_at desc
)
update public.membership_registrations r
set membership_started_on = s.started_on,
    membership_expires_on = s.expires_on
from newest n
join public.child_subscriptions s
  on s.child_id = n.child_id and s.plan_id = n.plan_id
where r.id = n.id
  and n.membership_started_on is null
  and s.started_on is not null;

-- 2. Price edits -------------------------------------------------------------
-- The estimate trigger (0122) froze the price once a receipt was confirmed.
-- Keep that, but let the admin edit RPC below change it on purpose.
create or replace function public.capture_registration_estimate_price()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' then
    if old.status = 'confirmed' and new.status = 'confirmed' then
      if coalesce(current_setting('qureocity.receipt_price_edit', true), '') <> 'on' then
        new.estimated_plan_price := old.estimated_plan_price;
      end if;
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

-- 3. Admin edit RPC -----------------------------------------------------------
create or replace function public.admin_update_membership_receipt(
  p_registration_id uuid,
  p_plan_id uuid,
  p_registration_type text,
  p_receipt_number text,
  p_estimated_price numeric,
  p_started_on date,
  p_expires_on date,
  p_reviewed_on date
)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reg public.membership_registrations%rowtype;
  v_plan public.membership_plans%rowtype;
  v_receipt text := nullif(btrim(coalesce(p_receipt_number, '')), '');
  v_reviewed_at timestamptz;
begin
  if not public.is_admin_member() then
    raise exception 'Only admins can edit membership records.' using errcode = 'P0001';
  end if;

  select * into v_reg from public.membership_registrations
  where id = p_registration_id for update;
  if not found then
    raise exception 'Membership record not found.' using errcode = 'P0001';
  end if;
  if v_reg.status <> 'confirmed' or v_reg.registration_type not in ('new', 'renewal') then
    raise exception 'Only approved memberships and renewals can be edited here.' using errcode = 'P0001';
  end if;

  select * into v_plan from public.membership_plans where id = p_plan_id;
  if not found then
    raise exception 'Choose a plan.' using errcode = 'P0001';
  end if;
  if v_plan.plan_type <> 'recurring' then
    raise exception 'Choose a membership plan, not a special day.' using errcode = 'P0001';
  end if;
  if p_registration_type not in ('new', 'renewal') then
    raise exception 'Choose first membership or renewal.' using errcode = 'P0001';
  end if;
  if v_receipt is null then
    raise exception 'Enter a receipt number.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.membership_registrations
             where receipt_number = v_receipt and id <> p_registration_id) then
    raise exception 'Receipt % is already used by another record.', v_receipt using errcode = 'P0001';
  end if;
  if p_estimated_price is not null and p_estimated_price < 0 then
    raise exception 'The price cannot be negative.' using errcode = 'P0001';
  end if;
  if p_started_on is null then
    raise exception 'Enter the start date.' using errcode = 'P0001';
  end if;
  if p_expires_on is not null and p_expires_on < p_started_on then
    raise exception 'The expiry date cannot be before the start date.' using errcode = 'P0001';
  end if;
  if p_reviewed_on is null then
    raise exception 'Enter the date it was added.' using errcode = 'P0001';
  end if;

  -- Keep the original time of day so ordering within a day is unchanged.
  v_reviewed_at := coalesce(v_reg.reviewed_at, v_reg.submitted_at);
  if (v_reviewed_at at time zone 'Asia/Kolkata')::date <> p_reviewed_on then
    v_reviewed_at := (p_reviewed_on + (v_reviewed_at at time zone 'Asia/Kolkata')::time)
                     at time zone 'Asia/Kolkata';
  end if;

  perform set_config('qureocity.receipt_price_edit', 'on', true);
  update public.membership_registrations
  set plan_id = p_plan_id,
      plan_name_snapshot = v_plan.name,
      registration_type = p_registration_type,
      receipt_number = v_receipt,
      estimated_plan_price = round(p_estimated_price, 2),
      membership_started_on = p_started_on,
      membership_expires_on = p_expires_on,
      reviewed_at = v_reviewed_at,
      edited_at = now(),
      edited_by = auth.uid()
  where id = p_registration_id;
  perform set_config('qureocity.receipt_price_edit', 'off', true);

  return json_build_object('success', true, 'registration_id', p_registration_id, 'receipt_number', v_receipt);
end;
$$;

revoke all on function public.admin_update_membership_receipt(uuid, uuid, text, text, numeric, date, date, date) from public, anon;
grant execute on function public.admin_update_membership_receipt(uuid, uuid, text, text, numeric, date, date, date) to authenticated;

notify pgrst, 'reload schema';
