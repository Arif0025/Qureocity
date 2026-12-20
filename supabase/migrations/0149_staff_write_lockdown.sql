-- Staff write lockdown (2026-12-10), from the December security review.
--
-- Before: any signed-in staff member could directly UPDATE any column of
-- play_sessions (start/end times, status, prices) and membership_registrations
-- (status, plan, price), bypassing the app's rules.
--
-- After: staff change these only through the app's database functions
-- (check-in, check-out, extend, confirm), which run with their own
-- privileges and checks. Direct updates are limited to admins.
--
-- checkout_session was the one function that relied on the staff update
-- policy, so it now runs with its own privileges and checks the caller is
-- staff itself. Its behaviour is unchanged.
--
-- Safe to run more than once.

create or replace function public.checkout_session(p_session_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_rows int;
begin
  if not public.is_staff_member() then
    raise exception 'Staff access required.' using errcode = '42501';
  end if;

  update public.play_sessions
  set status = 'completed', ended_at = now()
  where id = p_session_id and status = 'active';

  get diagnostics v_rows = row_count;
  if v_rows = 0 then
    raise exception 'Session was already closed or does not exist.';
  end if;
end;
$$;
revoke all on function public.checkout_session(uuid) from public, anon;
grant execute on function public.checkout_session(uuid) to authenticated;

-- play_sessions: staff read (unchanged); only admins update directly.
drop policy if exists "staff can update sessions" on public.play_sessions;
drop policy if exists "admins can update sessions" on public.play_sessions;
create policy "admins can update sessions" on public.play_sessions
  for update to authenticated
  using (public.is_admin_member())
  with check (public.is_admin_member());

-- membership_registrations: staff read (unchanged); only admins update directly.
drop policy if exists "staff can update registrations" on public.membership_registrations;
drop policy if exists "admins can update registrations" on public.membership_registrations;
create policy "admins can update registrations" on public.membership_registrations
  for update to authenticated
  using (public.is_admin_member())
  with check (public.is_admin_member());

-- Check: lists every write policy left on these tables. Each one should
-- mention is_admin_member().
select tablename, policyname, cmd, qual, with_check
from pg_policies
where schemaname = 'public'
  and tablename in ('play_sessions', 'membership_registrations', 'attendance_logs')
  and cmd <> 'SELECT'
order by tablename, policyname;
