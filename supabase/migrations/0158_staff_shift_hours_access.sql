-- 0158: staff attendance screen error "permission denied for function employee_shift_hours_on".
--
-- 0155 made admin_staff_attendance_summary (security invoker) call
-- employee_shift_hours_on, but took execute away from signed-in users, so the
-- summary failed for everyone who opened it from the app.
--
-- employee_shift_hours_on is security invoker and reads employee_shift_history
-- under its row-level security: staff only see their own shift rows (another
-- employee's id returns null), admins see all. Granting execute is therefore safe.
-- Nothing else changes and no data is touched. Run after 0155.

revoke all on function public.employee_shift_hours_on(uuid, date) from public, anon;
grant execute on function public.employee_shift_hours_on(uuid, date) to authenticated;
