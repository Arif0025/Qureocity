-- Party booking workflow (agreed 2026-12-10)
--
-- * Quoted parties wait for the admin to record "customer accepted", which
--   confirms the booking (who and when are stored).
-- * Admins can edit any open or confirmed booking, including a special notes
--   field for anything outside the normal criteria. Every edit is logged.
-- * Revenue still counts on the day a party is confirmed. Cancelling a
--   confirmed party lets the admin deduct the full amount, a chosen amount,
--   or nothing; the deduction lands on the day of cancellation.
-- * Active (not paused) staff and admins can read upcoming parties for
--   reminders. One venue-wide switch controls staff party reminders.
-- * Cancelling or moving a confirmed party sends an immediate phone
--   notification to the other active staff and admins.
--
-- Safe to run more than once.

-- ---------------------------------------------------------------------------
-- Columns
-- ---------------------------------------------------------------------------
alter table public.party_bookings
  add column if not exists special_notes text,
  add column if not exists customer_accepted_at timestamptz,
  add column if not exists customer_accepted_by uuid references public.employees(id) on delete set null,
  add column if not exists confirmed_at timestamptz,
  add column if not exists confirmed_by uuid references public.employees(id) on delete set null,
  add column if not exists cancelled_at timestamptz,
  add column if not exists cancelled_by uuid references public.employees(id) on delete set null,
  add column if not exists cancel_reason text,
  add column if not exists cancelled_after_confirm boolean not null default false,
  add column if not exists cancel_revenue_deduction numeric(10, 2),
  add column if not exists edited_at timestamptz,
  add column if not exists edited_by uuid references public.employees(id) on delete set null;

alter table public.party_bookings drop constraint if exists party_bookings_special_notes_length;
alter table public.party_bookings add constraint party_bookings_special_notes_length
  check (special_notes is null or length(special_notes) <= 2000);
alter table public.party_bookings drop constraint if exists party_bookings_cancel_reason_length;
alter table public.party_bookings add constraint party_bookings_cancel_reason_length
  check (cancel_reason is null or length(cancel_reason) <= 500);
alter table public.party_bookings drop constraint if exists party_bookings_cancel_deduction_check;
alter table public.party_bookings add constraint party_bookings_cancel_deduction_check
  check (cancel_revenue_deduction is null or cancel_revenue_deduction >= 0);

-- Existing rows: the last review time is the best record of when they were
-- confirmed or cancelled.
update public.party_bookings
   set confirmed_at = reviewed_at, confirmed_by = reviewed_by
 where status = 'confirmed' and confirmed_at is null;
update public.party_bookings
   set cancelled_at = reviewed_at, cancelled_by = reviewed_by
 where status = 'cancelled' and cancelled_at is null;

create index if not exists party_bookings_confirmed_at_idx
  on public.party_bookings (confirmed_at) where confirmed_at is not null;
create index if not exists party_bookings_cancelled_at_idx
  on public.party_bookings (cancelled_at) where cancelled_after_confirm;

alter table public.app_settings
  add column if not exists party_staff_reminders_enabled boolean not null default true;

-- ---------------------------------------------------------------------------
-- Edit history
-- ---------------------------------------------------------------------------
create table if not exists public.party_booking_edits (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.party_bookings(id) on delete cascade,
  edited_at timestamptz not null default now(),
  edited_by uuid references public.employees(id) on delete set null,
  changes jsonb not null
);
create index if not exists party_booking_edits_booking_idx
  on public.party_booking_edits (booking_id, edited_at desc);
alter table public.party_booking_edits enable row level security;
drop policy if exists "admins can read party booking edits" on public.party_booking_edits;
create policy "admins can read party booking edits" on public.party_booking_edits
  for select to authenticated using (public.is_admin_member());
revoke all on public.party_booking_edits from anon;
grant select on public.party_booking_edits to authenticated;

-- ---------------------------------------------------------------------------
-- Status lifecycle: who confirmed, accepted or cancelled, and when.
-- Works for every path that changes status (new screens, older screens,
-- the Needs attention deck).
-- ---------------------------------------------------------------------------
create or replace function public.party_booking_lifecycle()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status is not distinct from old.status then
    return new;
  end if;
  if new.status = 'confirmed' then
    new.confirmed_at := now();
    new.confirmed_by := auth.uid();
    if old.status = 'quoted' and new.customer_accepted_at is null then
      new.customer_accepted_at := now();
      new.customer_accepted_by := auth.uid();
    end if;
    new.cancelled_at := null;
    new.cancelled_by := null;
    new.cancelled_after_confirm := false;
    new.cancel_revenue_deduction := null;
  elsif new.status = 'cancelled' then
    new.cancelled_at := now();
    new.cancelled_by := auth.uid();
    new.cancelled_after_confirm := old.status = 'confirmed';
    if old.status <> 'confirmed' then
      new.cancel_revenue_deduction := null;
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.party_booking_lifecycle() from public, anon, authenticated;

drop trigger if exists trg_party_booking_lifecycle on public.party_bookings;
create trigger trg_party_booking_lifecycle
  before update of status on public.party_bookings
  for each row execute function public.party_booking_lifecycle();

-- Revenue snapshot: keep the confirmed amount when a confirmed party is
-- cancelled (so its original line stays and a deduction can be recorded),
-- and follow quote edits on a confirmed party.
create or replace function public.capture_party_revenue()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if old.status = 'confirmed' and new.status = 'confirmed' then
      if new.admin_quote is distinct from old.admin_quote then
        new.confirmed_revenue_price := coalesce(new.admin_quote, new.plan_price);
      else
        new.confirmed_revenue_price := old.confirmed_revenue_price;
      end if;
      return new;
    end if;
    if new.status = 'cancelled' and (old.status = 'confirmed' or (old.status = 'cancelled' and old.cancelled_after_confirm)) then
      new.confirmed_revenue_price := old.confirmed_revenue_price;
      return new;
    end if;
  end if;
  new.confirmed_revenue_price := case when new.status = 'confirmed' then coalesce(new.admin_quote, new.plan_price) end;
  return new;
end;
$$;
revoke all on function public.capture_party_revenue() from public, anon, authenticated;

drop trigger if exists capture_party_revenue on public.party_bookings;
create trigger capture_party_revenue
  before insert or update of status, confirmed_revenue_price, admin_quote on public.party_bookings
  for each row execute function public.capture_party_revenue();

-- ---------------------------------------------------------------------------
-- Phone notifications when a confirmed party is cancelled or moved.
-- Sent straight to Expo for active (not paused) admins, and staff when the
-- venue switch is on. The person who made the change is skipped.
-- ---------------------------------------------------------------------------
create or replace function public.party_notify_team(p_booking public.party_bookings, p_title text, p_body text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_staff_on boolean;
  v_messages jsonb;
begin
  select coalesce(s.party_staff_reminders_enabled, true) into v_staff_on
  from public.app_settings s where s.id = true;

  select coalesce(jsonb_agg(jsonb_build_object(
           'to', d.expo_push_token,
           'title', p_title,
           'body', p_body,
           'sound', 'default',
           'channelId', 'staff-updates',
           'data', jsonb_build_object('event', 'party_update', 'booking_id', p_booking.id))), '[]'::jsonb)
    into v_messages
  from public.mobile_push_devices d
  join public.employees e on e.id = d.user_id
  where e.paused_at is null
    and (e.role::text = 'admin' or coalesce(v_staff_on, true))
    and (auth.uid() is null or e.id <> auth.uid());

  if jsonb_array_length(v_messages) = 0 then return; end if;
  perform net.http_post(
    url := 'https://exp.host/--/api/v2/push/send',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Accept', 'application/json'),
    body := v_messages
  );
exception when others then
  raise warning 'party team notification skipped: %', sqlerrm;
end;
$$;
revoke all on function public.party_notify_team(public.party_bookings, text, text) from public, anon, authenticated;

create or replace function public.trg_party_team_updates()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_when text := to_char(new.starts_at at time zone 'Asia/Kolkata', 'Dy DD Mon, HH12:MI AM');
  v_old_when text := to_char(old.starts_at at time zone 'Asia/Kolkata', 'Dy DD Mon, HH12:MI AM');
  v_child text := coalesce(nullif(btrim(new.child_name), ''), 'A child');
begin
  if new.ends_at < now() then return null; end if;
  if old.status = 'confirmed' and new.status = 'cancelled' then
    perform public.party_notify_team(new, 'Party cancelled',
      v_child || '''s party on ' || v_when || ' has been cancelled.');
  elsif old.status = 'confirmed' and new.status = 'confirmed'
        and (new.starts_at is distinct from old.starts_at or new.area_type is distinct from old.area_type) then
    perform public.party_notify_team(new, 'Party changed',
      v_child || '''s party moved from ' || v_old_when || ' to ' || v_when
      || case when new.area_type = 'entire_play_area' then ' · Entire play area' else ' · Party room' end || '.');
  end if;
  return null;
end;
$$;
revoke all on function public.trg_party_team_updates() from public, anon, authenticated;

drop trigger if exists trg_party_team_updates on public.party_bookings;
create trigger trg_party_team_updates
  after update of status, starts_at, area_type on public.party_bookings
  for each row execute function public.trg_party_team_updates();

-- ---------------------------------------------------------------------------
-- Activity log: edits show in Notifications > Today.
-- ---------------------------------------------------------------------------
alter table public.activity_events drop constraint if exists activity_events_kind_check;
alter table public.activity_events add constraint activity_events_kind_check check (kind in (
  'checkin_requested', 'child_checkin', 'checkin_discarded',
  'child_checkout', 'auto_checkout',
  'membership_submitted', 'membership_added', 'membership_confirmed',
  'membership_discarded', 'membership_removed',
  'party_submitted', 'party_quoted', 'party_confirmed', 'party_cancelled', 'party_edited',
  'special_pass_added'));

-- ---------------------------------------------------------------------------
-- Admin: edit a booking
-- ---------------------------------------------------------------------------
create or replace function public.admin_update_party_booking(
  p_booking_id uuid,
  p_child_name text,
  p_parent_name text,
  p_phone text,
  p_plan_name text,
  p_starts_at timestamptz,
  p_duration_minutes integer,
  p_area_type text,
  p_kids_count integer,
  p_adults_count integer,
  p_admin_quote numeric,
  p_special_notes text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old public.party_bookings;
  v_new public.party_bookings;
  v_phone text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
  v_ends timestamptz;
  v_gap integer;
  v_changes jsonb := '{}'::jsonb;
  v_actor record;
begin
  if not public.is_admin_member() then
    raise exception 'Admin access required.' using errcode = '42501';
  end if;
  if nullif(btrim(p_child_name), '') is null or nullif(btrim(p_parent_name), '') is null then
    raise exception 'Child and parent names are required.' using errcode = '22023';
  end if;
  if length(btrim(p_child_name)) > 120 or length(btrim(p_parent_name)) > 120 or length(btrim(coalesce(p_plan_name, ''))) > 120 then
    raise exception 'Names must be 120 characters or fewer.' using errcode = '22023';
  end if;
  if length(v_phone) < 10 or length(v_phone) > 15 then
    raise exception 'Enter a valid phone number.' using errcode = '22023';
  end if;
  if nullif(btrim(p_plan_name), '') is null then
    raise exception 'Enter the party plan name.' using errcode = '22023';
  end if;
  if p_starts_at is null or p_duration_minutes is null or p_duration_minutes < 15 or p_duration_minutes > 600 then
    raise exception 'Choose a start time and a duration between 15 minutes and 10 hours.' using errcode = '22023';
  end if;
  if p_area_type is null or p_area_type not in ('party_room', 'entire_play_area') then
    raise exception 'Choose the party room or the entire play area.' using errcode = '22023';
  end if;
  if p_kids_count is null or p_adults_count is null or p_kids_count < 0 or p_adults_count < 0
     or p_kids_count > 200 or p_adults_count > 200 then
    raise exception 'Guest numbers must be between 0 and 200.' using errcode = '22023';
  end if;
  if p_admin_quote is not null and p_admin_quote < 0 then
    raise exception 'The quote cannot be negative.' using errcode = '22023';
  end if;
  if p_special_notes is not null and length(p_special_notes) > 2000 then
    raise exception 'Special notes must be 2,000 characters or fewer.' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(87654021); -- same lock as new bookings
  select * into v_old from public.party_bookings where id = p_booking_id for update;
  if v_old.id is null then
    raise exception 'Party booking not found.' using errcode = 'P0002';
  end if;
  if v_old.status = 'cancelled' then
    raise exception 'This party is cancelled and can no longer be edited.' using errcode = '22023';
  end if;

  v_ends := p_starts_at + make_interval(mins => p_duration_minutes);
  if p_starts_at is distinct from v_old.starts_at or v_ends is distinct from v_old.ends_at
     or p_area_type is distinct from v_old.area_type then
    select coalesce(party_booking_gap_minutes, 60) into v_gap from public.app_settings where id = true;
    v_gap := coalesce(v_gap, 60);
    if exists (
      select 1 from public.party_bookings b
      where b.id <> p_booking_id
        and b.status in ('pending', 'quoted', 'confirmed')
        and b.starts_at < v_ends + make_interval(mins => v_gap)
        and b.ends_at + make_interval(mins => v_gap) > p_starts_at
        and (b.area_type = 'entire_play_area' or p_area_type = 'entire_play_area' or b.area_type = p_area_type)
    ) then
      raise exception 'Another party is booked at that time (including the reset gap). Choose another time or area.' using errcode = '23P01';
    end if;
  end if;

  if btrim(p_child_name) is distinct from v_old.child_name then v_changes := v_changes || jsonb_build_object('child_name', jsonb_build_object('from', v_old.child_name, 'to', btrim(p_child_name))); end if;
  if btrim(p_parent_name) is distinct from v_old.parent_name then v_changes := v_changes || jsonb_build_object('parent_name', jsonb_build_object('from', v_old.parent_name, 'to', btrim(p_parent_name))); end if;
  if v_phone is distinct from v_old.phone then v_changes := v_changes || jsonb_build_object('phone', jsonb_build_object('from', v_old.phone, 'to', v_phone)); end if;
  if btrim(p_plan_name) is distinct from v_old.plan_name then v_changes := v_changes || jsonb_build_object('plan_name', jsonb_build_object('from', v_old.plan_name, 'to', btrim(p_plan_name))); end if;
  if p_starts_at is distinct from v_old.starts_at then v_changes := v_changes || jsonb_build_object('starts_at', jsonb_build_object('from', v_old.starts_at, 'to', p_starts_at)); end if;
  if p_duration_minutes is distinct from v_old.duration_minutes then v_changes := v_changes || jsonb_build_object('duration_minutes', jsonb_build_object('from', v_old.duration_minutes, 'to', p_duration_minutes)); end if;
  if p_area_type is distinct from v_old.area_type then v_changes := v_changes || jsonb_build_object('area_type', jsonb_build_object('from', v_old.area_type, 'to', p_area_type)); end if;
  if p_kids_count is distinct from v_old.kids_count then v_changes := v_changes || jsonb_build_object('kids_count', jsonb_build_object('from', v_old.kids_count, 'to', p_kids_count)); end if;
  if p_adults_count is distinct from v_old.adults_count then v_changes := v_changes || jsonb_build_object('adults_count', jsonb_build_object('from', v_old.adults_count, 'to', p_adults_count)); end if;
  if p_admin_quote is distinct from v_old.admin_quote then v_changes := v_changes || jsonb_build_object('admin_quote', jsonb_build_object('from', v_old.admin_quote, 'to', p_admin_quote)); end if;
  if nullif(btrim(coalesce(p_special_notes, '')), '') is distinct from v_old.special_notes then v_changes := v_changes || jsonb_build_object('special_notes', jsonb_build_object('from', v_old.special_notes, 'to', nullif(btrim(coalesce(p_special_notes, '')), ''))); end if;

  if v_changes = '{}'::jsonb then
    return to_jsonb(v_old) || jsonb_build_object('changed', false);
  end if;

  update public.party_bookings
     set child_name = btrim(p_child_name),
         parent_name = btrim(p_parent_name),
         phone = v_phone,
         plan_name = btrim(p_plan_name),
         starts_at = p_starts_at,
         ends_at = v_ends,
         duration_minutes = p_duration_minutes,
         area_type = p_area_type,
         kids_count = p_kids_count,
         adults_count = p_adults_count,
         admin_quote = p_admin_quote,
         special_notes = nullif(btrim(coalesce(p_special_notes, '')), ''),
         edited_at = now(),
         edited_by = auth.uid()
   where id = p_booking_id
   returning * into v_new;

  insert into public.party_booking_edits (booking_id, edited_by, changes)
  values (p_booking_id, auth.uid(), v_changes);

  begin
    select * into v_actor from public.activity_current_actor();
    insert into public.activity_events(kind, subject_id, child_name, parent_name, detail, actor_id, actor_name, actor_type)
    values ('party_edited', v_new.id, nullif(btrim(v_new.child_name), ''), nullif(btrim(v_new.parent_name), ''),
            public.activity_party_detail(v_new), v_actor.actor_id, v_actor.actor_name, v_actor.actor_type);
  exception when others then
    raise warning 'activity log (party edit) skipped: %', sqlerrm;
  end;

  return to_jsonb(v_new) || jsonb_build_object('changed', true);
end;
$$;
revoke all on function public.admin_update_party_booking(uuid, text, text, text, text, timestamptz, integer, text, integer, integer, numeric, text) from public, anon;
grant execute on function public.admin_update_party_booking(uuid, text, text, text, text, timestamptz, integer, text, integer, integer, numeric, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Admin: the family accepted the quote (confirms the party)
-- ---------------------------------------------------------------------------
create or replace function public.admin_party_customer_accepted(p_booking_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.party_bookings;
begin
  if not public.is_admin_member() then
    raise exception 'Admin access required.' using errcode = '42501';
  end if;
  update public.party_bookings
     set status = 'confirmed', customer_accepted_at = now(), customer_accepted_by = auth.uid()
   where id = p_booking_id and status = 'quoted'
   returning * into v_row;
  if v_row.id is null then
    raise exception 'Only a quoted party can be marked as accepted.' using errcode = 'P0002';
  end if;
  return to_jsonb(v_row);
end;
$$;
revoke all on function public.admin_party_customer_accepted(uuid) from public, anon;
grant execute on function public.admin_party_customer_accepted(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Admin: cancel or decline. For a confirmed party, p_deduction chooses what
-- comes off revenue: 'full', 'custom' (p_amount) or 'none'.
-- ---------------------------------------------------------------------------
create or replace function public.admin_cancel_party_booking(
  p_booking_id uuid,
  p_reason text default null,
  p_deduction text default 'none',
  p_amount numeric default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old public.party_bookings;
  v_row public.party_bookings;
  v_full numeric;
  v_deduct numeric;
begin
  if not public.is_admin_member() then
    raise exception 'Admin access required.' using errcode = '42501';
  end if;
  if p_reason is not null and length(p_reason) > 500 then
    raise exception 'Keep the reason under 500 characters.' using errcode = '22023';
  end if;
  select * into v_old from public.party_bookings where id = p_booking_id for update;
  if v_old.id is null then
    raise exception 'Party booking not found.' using errcode = 'P0002';
  end if;
  if v_old.status = 'cancelled' then
    raise exception 'This party is already cancelled.' using errcode = '22023';
  end if;

  if v_old.status = 'confirmed' then
    v_full := case when v_old.revenue_excluded then 0
                   else coalesce(v_old.revenue_price_override, v_old.confirmed_revenue_price, 0) end;
    if p_deduction = 'full' then
      v_deduct := v_full;
    elsif p_deduction = 'custom' then
      if p_amount is null or p_amount < 0 then
        raise exception 'Enter the amount to deduct.' using errcode = '22023';
      end if;
      if p_amount > v_full then
        raise exception 'The deduction cannot be more than the party amount (%).', v_full using errcode = '22023';
      end if;
      v_deduct := round(p_amount, 2);
    elsif p_deduction = 'none' or p_deduction is null then
      v_deduct := 0;
    else
      raise exception 'Choose how to handle revenue.' using errcode = '22023';
    end if;
  end if;

  update public.party_bookings
     set status = 'cancelled',
         cancel_reason = nullif(btrim(coalesce(p_reason, '')), ''),
         cancel_revenue_deduction = v_deduct
   where id = p_booking_id
   returning * into v_row;
  return to_jsonb(v_row);
end;
$$;
revoke all on function public.admin_cancel_party_booking(uuid, text, text, numeric) from public, anon;
grant execute on function public.admin_cancel_party_booking(uuid, text, text, numeric) to authenticated;

-- ---------------------------------------------------------------------------
-- Admin: one booking with its edit history (names of who did what)
-- ---------------------------------------------------------------------------
create or replace function public.admin_party_booking_detail(p_booking_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_row public.party_bookings;
begin
  if not public.is_admin_member() then
    raise exception 'Admin access required.' using errcode = '42501';
  end if;
  select * into v_row from public.party_bookings where id = p_booking_id;
  if v_row.id is null then
    raise exception 'Party booking not found.' using errcode = 'P0002';
  end if;
  return to_jsonb(v_row) || jsonb_build_object(
    'reviewed_by_name', (select name from public.employees where id = v_row.reviewed_by),
    'confirmed_by_name', (select name from public.employees where id = v_row.confirmed_by),
    'accepted_by_name', (select name from public.employees where id = v_row.customer_accepted_by),
    'cancelled_by_name', (select name from public.employees where id = v_row.cancelled_by),
    'edits', coalesce((
      select jsonb_agg(jsonb_build_object('edited_at', ed.edited_at, 'edited_by_name', emp.name, 'changes', ed.changes)
                       order by ed.edited_at desc)
      from public.party_booking_edits ed
      left join public.employees emp on emp.id = ed.edited_by
      where ed.booking_id = v_row.id), '[]'::jsonb));
end;
$$;
revoke all on function public.admin_party_booking_detail(uuid) from public, anon;
grant execute on function public.admin_party_booking_detail(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Staff and admins: upcoming parties for reminders and the staff home list.
-- Paused staff get nothing.
-- ---------------------------------------------------------------------------
create or replace function public.party_reminder_feed()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_role text;
  v_paused timestamptz;
  v_staff_on boolean;
begin
  select e.role::text, e.paused_at into v_role, v_paused from public.employees e where e.id = auth.uid();
  if v_role is null then
    raise exception 'Staff sign-in required.' using errcode = '42501';
  end if;
  select coalesce(s.party_staff_reminders_enabled, true) into v_staff_on from public.app_settings s where s.id = true;
  if v_paused is not null then
    return jsonb_build_object('reminders_enabled', false, 'parties', '[]'::jsonb);
  end if;
  return jsonb_build_object(
    'reminders_enabled', v_role = 'admin' or coalesce(v_staff_on, true),
    'staff_reminders_enabled', coalesce(v_staff_on, true),
    'parties', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', b.id, 'status', b.status, 'child_name', b.child_name, 'parent_name', b.parent_name, 'phone', b.phone,
        'plan_name', b.plan_name, 'area_type', b.area_type, 'kids_count', b.kids_count, 'adults_count', b.adults_count,
        'duration_minutes', b.duration_minutes, 'starts_at', b.starts_at, 'ends_at', b.ends_at,
        'custom_request', b.custom_request, 'request_message', b.request_message, 'special_notes', b.special_notes,
        'cancelled_at', b.cancelled_at) order by b.starts_at)
      from public.party_bookings b
      where b.starts_at < now() + interval '60 days'
        and ((b.status = 'confirmed' and b.ends_at > now() - interval '1 hour')
          or (b.status = 'cancelled' and b.cancelled_after_confirm
              and b.ends_at > now() and b.cancelled_at > now() - interval '14 days'))), '[]'::jsonb));
end;
$$;
revoke all on function public.party_reminder_feed() from public, anon;
grant execute on function public.party_reminder_feed() to authenticated;

-- ---------------------------------------------------------------------------
-- Revenue: confirmed line on the confirmed day; deduction on the cancel day.
-- ---------------------------------------------------------------------------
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
    where (p.status = 'confirmed' or (p.status = 'cancelled' and p.cancelled_after_confirm))
      and not p.revenue_excluded
      and coalesce(p.confirmed_at, p.reviewed_at) >= day_start and coalesce(p.confirmed_at, p.reviewed_at) < day_end
    union all
    select 'party_deduction', -p.cancel_revenue_deduction
    from public.party_bookings p
    where p.status = 'cancelled' and p.cancelled_after_confirm and coalesce(p.cancel_revenue_deduction, 0) > 0
      and p.cancelled_at >= day_start and p.cancelled_at < day_end
  )
  select jsonb_build_object(
    'membership', coalesce(sum(amount) filter (where kind = 'membership'), 0),
    'walk_in', coalesce(sum(amount) filter (where kind = 'walk_in'), 0),
    'special', coalesce(sum(amount) filter (where kind = 'special'), 0),
    'party', coalesce(sum(amount) filter (where kind in ('party', 'party_deduction')), 0),
    'party_deductions', coalesce(-sum(amount) filter (where kind = 'party_deduction'), 0),
    'unpriced', count(*) filter (where amount is null and kind not in ('party', 'party_deduction')),
    'priced', count(amount) filter (where kind not in ('party', 'party_deduction')),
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
      not r.revenue_excluded as included,
      false as is_deduction
    from public.membership_registrations r
    left join public.children registration_child on registration_child.id = coalesce(r.child_id, r.renewal_child_id)
    where r.status = 'confirmed' and r.registration_type in ('new', 'renewal', 'special')
      and r.reviewed_at >= day_start and r.reviewed_at < day_end
    union all
    select ps.id, 'walk_in', ps.start_time,
      coalesce(ch.name, 'Child'), coalesce(cu.name, '') || case when ps.duration_mins is null then '' else ' · ' || ps.duration_mins::text || ' min' end,
      coalesce(ps.revenue_price_override, ps.estimated_walkin_price), ps.revenue_price_override is not null,
      not ps.revenue_excluded, false
    from public.play_sessions ps
    join public.children ch on ch.id = ps.child_id
    left join public.customers cu on cu.id = ch.customer_id
    where ps.start_time >= day_start and ps.start_time < day_end
      and ps.status in ('active', 'completed', 'expired') and ps.revenue_visit_type = 'walk_in'
    union all
    select p.id, 'party', coalesce(p.confirmed_at, p.reviewed_at),
      coalesce(p.plan_name, 'Party booking'),
      coalesce(p.child_name, '') || case when p.parent_name is null then '' else ' · ' || p.parent_name end
        || case when p.status = 'cancelled' then ' · Cancelled later' else '' end,
      coalesce(p.revenue_price_override, p.confirmed_revenue_price), p.revenue_price_override is not null,
      not p.revenue_excluded, false
    from public.party_bookings p
    where (p.status = 'confirmed' or (p.status = 'cancelled' and p.cancelled_after_confirm))
      and coalesce(p.confirmed_at, p.reviewed_at) >= day_start and coalesce(p.confirmed_at, p.reviewed_at) < day_end
    union all
    select p.id, 'party', p.cancelled_at,
      'Cancelled: ' || coalesce(p.plan_name, 'Party booking'),
      coalesce(p.child_name, '') || case when p.parent_name is null then '' else ' · ' || p.parent_name end,
      -p.cancel_revenue_deduction, false, true, true
    from public.party_bookings p
    where p.status = 'cancelled' and p.cancelled_after_confirm and coalesce(p.cancel_revenue_deduction, 0) > 0
      and p.cancelled_at >= day_start and p.cancelled_at < day_end
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'item_id', item_id, 'category', category, 'occurred_at', occurred_at,
    'title', title, 'subtitle', subtitle, 'amount', amount,
    'has_override', has_override, 'included', included, 'is_deduction', is_deduction
  ) order by occurred_at desc, title), '[]'::jsonb)
  into result from items where category = p_category;
  return result;
end;
$$;

-- Price edits keep working on a confirmed party that was later cancelled.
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
    where id = p_item_id and (status = 'confirmed' or (status = 'cancelled' and cancelled_after_confirm));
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

revoke all on function public.admin_revenue_estimate_range(date, date) from public, anon;
grant execute on function public.admin_revenue_estimate_range(date, date) to authenticated;
revoke all on function public.admin_revenue_items(date, date, text) from public, anon;
grant execute on function public.admin_revenue_items(date, date, text) to authenticated;
revoke all on function public.admin_update_revenue_item(uuid, text, numeric, boolean) from public, anon;
grant execute on function public.admin_update_revenue_item(uuid, text, numeric, boolean) to authenticated;

notify pgrst, 'reload schema';
