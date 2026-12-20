-- Staff attendance privacy (2026-12-10)
--
-- Before: any signed-in staff member could read every employee's punches
-- (policy "admin/staff can read attendance" used is_staff_member()), and could
-- insert or edit their own attendance rows directly, bypassing the QR punch.
--
-- After:
-- * Staff read only their own attendance rows; admins read everyone's.
-- * Punching in and out goes only through employee_toggle_punch (and the
--   admin correction functions), which run with their own privileges and are
--   unaffected. Direct inserts and updates are limited to admins.
--
-- Safe to run more than once.

drop policy if exists "admin/staff can read attendance" on public.attendance_logs;
drop policy if exists "staff read own attendance, admin reads all" on public.attendance_logs;
create policy "staff read own attendance, admin reads all" on public.attendance_logs
  for select to authenticated
  using (employee_id = (select auth.uid()) or public.is_admin_member());

drop policy if exists "staff can punch themselves in" on public.attendance_logs;
drop policy if exists "staff can close their own open punch" on public.attendance_logs;
drop policy if exists "admins can add attendance" on public.attendance_logs;
create policy "admins can add attendance" on public.attendance_logs
  for insert to authenticated
  with check (public.is_admin_member());
drop policy if exists "admins can edit attendance" on public.attendance_logs;
create policy "admins can edit attendance" on public.attendance_logs
  for update to authenticated
  using (public.is_admin_member())
  with check (public.is_admin_member());
