-- =====================================================================
-- 0142 Staff onboarding and admin-editable terms & conditions
--
-- * employees.must_change_password: set when an admin creates an account
--   or resets a password, cleared once the employee picks their own.
-- * employees.onboarded_at: first-run onboarding finished.
-- * terms_versions: every published T&C version is kept; the newest
--   version is the current one. Publishing a new version requires every
--   employee to accept it again.
-- * terms_acceptances: who accepted which version, and when.
--
-- Both tables are reachable only through the functions below (no table
-- grants), so every read and write is role-checked in one place.
-- =====================================================================

alter table public.employees
  add column if not exists must_change_password boolean not null default false,
  add column if not exists onboarded_at timestamptz;

create table if not exists public.terms_versions (
  id             uuid primary key default gen_random_uuid(),
  version        integer not null unique check (version > 0),
  title          text not null check (length(btrim(title)) between 1 and 120),
  body           text not null check (length(btrim(body)) between 1 and 50000),
  change_summary text check (change_summary is null or length(change_summary) <= 500),
  published_at   timestamptz not null default now(),
  published_by   uuid references public.employees(id) on delete set null
);

create table if not exists public.terms_acceptances (
  employee_id uuid not null references public.employees(id) on delete cascade,
  terms_id    uuid not null references public.terms_versions(id) on delete restrict,
  accepted_at timestamptz not null default now(),
  primary key (employee_id, terms_id)
);
create index if not exists terms_acceptances_terms_idx on public.terms_acceptances(terms_id);
create index if not exists terms_versions_published_by_idx on public.terms_versions(published_by);

alter table public.terms_versions enable row level security;
alter table public.terms_acceptances enable row level security;
revoke all on public.terms_versions from public, anon, authenticated;
revoke all on public.terms_acceptances from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Signed-in employee: one call on app start returns the profile and
-- everything onboarding needs. The terms body is only sent when the
-- employee still has to accept it, to keep the call small.
-- ---------------------------------------------------------------------
create or replace function public.employee_onboarding_state()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_name text;
  v_role text;
  v_must_change boolean;
  v_onboarded_at timestamptz;
  v_terms_id uuid;
  v_terms_version integer;
  v_terms_title text;
  v_terms_body text;
  v_terms_summary text;
  v_terms_published timestamptz;
  v_accepted_at timestamptz;
  v_last_accepted integer;
begin
  if v_uid is null then
    raise exception 'Staff sign-in required.' using errcode = '42501';
  end if;

  select e.name, e.role::text, e.must_change_password, e.onboarded_at
    into v_name, v_role, v_must_change, v_onboarded_at
  from public.employees e
  where e.id = v_uid;
  if v_role is null then
    raise exception 'This account is not registered as a QureoCity staff member.' using errcode = '42501';
  end if;

  select t.id, t.version, t.title, t.body, t.change_summary, t.published_at
    into v_terms_id, v_terms_version, v_terms_title, v_terms_body, v_terms_summary, v_terms_published
  from public.terms_versions t
  order by t.version desc
  limit 1;

  if v_terms_id is not null then
    select a.accepted_at into v_accepted_at
    from public.terms_acceptances a
    where a.employee_id = v_uid and a.terms_id = v_terms_id;

    select max(t.version) into v_last_accepted
    from public.terms_acceptances a
    join public.terms_versions t on t.id = a.terms_id
    where a.employee_id = v_uid;
  end if;

  return jsonb_build_object(
    'profile', jsonb_build_object('id', v_uid, 'name', v_name, 'role', v_role),
    'must_change_password', v_must_change,
    'onboarded', v_onboarded_at is not null,
    'terms_accepted', v_terms_id is null or v_accepted_at is not null,
    'last_accepted_version', v_last_accepted,
    'terms', case when v_terms_id is null then null else jsonb_build_object(
      'id', v_terms_id,
      'version', v_terms_version,
      'title', v_terms_title,
      'body', case when v_accepted_at is null then v_terms_body end,
      'change_summary', v_terms_summary,
      'published_at', v_terms_published,
      'accepted_at', v_accepted_at
    ) end
  );
end;
$$;

-- Full current terms, for reading them again from Settings.
create or replace function public.employee_current_terms()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_result jsonb;
begin
  if v_uid is null or not exists (select 1 from public.employees where id = v_uid) then
    raise exception 'Staff sign-in required.' using errcode = '42501';
  end if;
  select jsonb_build_object(
    'id', t.id, 'version', t.version, 'title', t.title, 'body', t.body,
    'change_summary', t.change_summary, 'published_at', t.published_at,
    'accepted_at', (select a.accepted_at from public.terms_acceptances a
                    where a.employee_id = v_uid and a.terms_id = t.id)
  ) into v_result
  from public.terms_versions t
  order by t.version desc
  limit 1;
  return v_result;
end;
$$;

-- Accept the current version. Refuses an older version, so a phone that
-- showed stale terms cannot record acceptance of the wrong text.
create or replace function public.employee_accept_terms(p_terms_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_current uuid;
  v_accepted_at timestamptz;
begin
  if v_uid is null or not exists (select 1 from public.employees where id = v_uid) then
    raise exception 'Staff sign-in required.' using errcode = '42501';
  end if;
  select id into v_current from public.terms_versions order by version desc limit 1;
  if v_current is null or p_terms_id is distinct from v_current then
    raise exception 'The terms were just updated. Please review the latest version.' using errcode = 'P0001';
  end if;
  insert into public.terms_acceptances(employee_id, terms_id)
  values (v_uid, v_current)
  on conflict (employee_id, terms_id) do nothing;
  select accepted_at into v_accepted_at
  from public.terms_acceptances where employee_id = v_uid and terms_id = v_current;
  return jsonb_build_object('terms_id', v_current, 'accepted_at', v_accepted_at);
end;
$$;

-- Called by the app right after supabase.auth.updateUser({ password })
-- succeeds. It only clears the caller's own flag.
create or replace function public.employee_mark_password_changed()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Staff sign-in required.' using errcode = '42501';
  end if;
  update public.employees set must_change_password = false where id = auth.uid();
end;
$$;

create or replace function public.employee_complete_onboarding()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_must_change boolean;
  v_current uuid;
  v_done timestamptz;
begin
  select must_change_password into v_must_change from public.employees where id = v_uid;
  if v_uid is null or v_must_change is null then
    raise exception 'Staff sign-in required.' using errcode = '42501';
  end if;
  if v_must_change then
    raise exception 'Set your own password before finishing.' using errcode = 'P0001';
  end if;
  select id into v_current from public.terms_versions order by version desc limit 1;
  if v_current is not null and not exists (
    select 1 from public.terms_acceptances where employee_id = v_uid and terms_id = v_current
  ) then
    raise exception 'Accept the terms & conditions before finishing.' using errcode = 'P0001';
  end if;
  update public.employees set onboarded_at = coalesce(onboarded_at, now())
  where id = v_uid
  returning onboarded_at into v_done;
  return jsonb_build_object('onboarded_at', v_done);
end;
$$;

-- ---------------------------------------------------------------------
-- Admin: publish a new version. Every other employee gets an inbox
-- message; the edge function admin-publish-terms also sends the push.
-- The publishing admin is recorded as having accepted it.
-- ---------------------------------------------------------------------
create or replace function public.admin_publish_terms(
  p_title text,
  p_body text,
  p_change_summary text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_title text := btrim(coalesce(p_title, ''));
  v_body text := btrim(coalesce(p_body, ''));
  v_summary text := nullif(btrim(coalesce(p_change_summary, '')), '');
  v_version integer;
  v_id uuid;
  v_notified integer;
begin
  if not public.is_admin_member() then
    raise exception 'Admin access required.' using errcode = '42501';
  end if;
  if length(v_title) not between 1 and 120 then
    raise exception 'Give the terms a title of up to 120 characters.' using errcode = '22023';
  end if;
  if length(v_body) not between 1 and 50000 then
    raise exception 'The terms must be between 1 and 50,000 characters.' using errcode = '22023';
  end if;
  if v_summary is not null and length(v_summary) > 500 then
    raise exception 'Keep the change summary under 500 characters.' using errcode = '22023';
  end if;

  -- Serialise publishers so two admins cannot claim the same version.
  perform pg_advisory_xact_lock(hashtext('public.terms_versions'));
  select coalesce(max(version), 0) + 1 into v_version from public.terms_versions;

  insert into public.terms_versions(version, title, body, change_summary, published_by)
  values (v_version, v_title, v_body, v_summary, v_uid)
  returning id into v_id;

  insert into public.terms_acceptances(employee_id, terms_id) values (v_uid, v_id)
  on conflict do nothing;

  insert into public.employee_notifications(user_id, category, title, body, target_url)
  select e.id, 'system', 'Terms & conditions updated',
         coalesce(v_summary, 'Please open the app to review and accept the updated terms.'),
         '/employee?tab=home'
  from public.employees e
  where e.id <> v_uid;
  get diagnostics v_notified = row_count;

  return jsonb_build_object('id', v_id, 'version', v_version, 'notified', v_notified);
end;
$$;

create or replace function public.admin_terms_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_current uuid;
begin
  if not public.is_admin_member() then
    raise exception 'Admin access required.' using errcode = '42501';
  end if;
  select id into v_current from public.terms_versions order by version desc limit 1;
  return jsonb_build_object(
    'current', (
      select jsonb_build_object('id', t.id, 'version', t.version, 'title', t.title, 'body', t.body,
        'change_summary', t.change_summary, 'published_at', t.published_at,
        'published_by_name', p.name)
      from public.terms_versions t
      left join public.employees p on p.id = t.published_by
      where t.id = v_current
    ),
    'history', coalesce((
      select jsonb_agg(h order by h.version desc) from (
        select t.version, t.title, t.change_summary, t.published_at, p.name as published_by_name
        from public.terms_versions t
        left join public.employees p on p.id = t.published_by
        order by t.version desc
        limit 20
      ) h
    ), '[]'::jsonb),
    'employees', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', e.id, 'name', e.name, 'role', e.role::text, 'paused', e.paused_at is not null,
        'accepted_at', a.accepted_at) order by a.accepted_at is not null, e.name)
      from public.employees e
      left join public.terms_acceptances a on a.employee_id = e.id and a.terms_id = v_current
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.employee_onboarding_state() from public, anon;
revoke all on function public.employee_current_terms() from public, anon;
revoke all on function public.employee_accept_terms(uuid) from public, anon;
revoke all on function public.employee_mark_password_changed() from public, anon;
revoke all on function public.employee_complete_onboarding() from public, anon;
revoke all on function public.admin_publish_terms(text, text, text) from public, anon;
revoke all on function public.admin_terms_overview() from public, anon;
grant execute on function public.employee_onboarding_state() to authenticated;
grant execute on function public.employee_current_terms() to authenticated;
grant execute on function public.employee_accept_terms(uuid) to authenticated;
grant execute on function public.employee_mark_password_changed() to authenticated;
grant execute on function public.employee_complete_onboarding() to authenticated;
grant execute on function public.admin_publish_terms(text, text, text) to authenticated;
grant execute on function public.admin_terms_overview() to authenticated;

-- ---------------------------------------------------------------------
-- Sample terms (version 1). Admins edit and republish from Settings.
-- ---------------------------------------------------------------------
insert into public.terms_versions(version, title, body, change_summary)
select 1, 'QureoCity staff terms & conditions', $terms$
These terms apply to everyone who works at QureoCity, staff and admins, and to every use of the QureoCity staff app. This is a sample; the admin team will replace it with the venue's final terms.

1. Children come first
- Never leave a group of children without an adult from the team watching.
- Check children in and out only through the app, so every visit is on record.
- Hand a child only to the parent or guardian who checked them in, or to someone they have named.
- Report every fall, injury, illness or lost child to the admin on duty straight away, and record it the same day.

2. Medical and personal information
- Staff can see children's medical notes so they can keep them safe. Use them only for that.
- Do not copy, photograph, screenshot or share customer details, phone numbers or medical notes outside the app.
- Do not contact customers from your personal phone or accounts except through the app's message tools.

3. Attendance and shifts
- Punch in and out yourself, using the desk QR, at the start and end of every shift. Never punch for someone else.
- Request leave in the app ahead of time. Approved leave does not need a punch.

4. Payments and records
- Record every payment, membership and day pass in the app at the time it happens.
- Do not change or delete records to hide a mistake. Tell an admin, who can correct it.

5. Photos and social media
- Do not photograph or film children unless an admin has confirmed the parent's consent.
- Do not post about customers or children on personal social media.

6. Your account
- Keep your password private and do not let anyone else use your account.
- Sign out of the app on any phone you no longer use, and tell an admin if a phone is lost.

7. Conduct
- Treat children, families and colleagues with respect at all times.
- Follow the venue's safety, cleaning and opening and closing checklists.

8. Changes to these terms
- Admins may update these terms. When they do, the app asks you to read and accept the new version before you continue.

By tapping "I accept" you confirm that you have read and will follow these terms.
$terms$, 'First version of the staff terms.'
where not exists (select 1 from public.terms_versions);

notify pgrst, 'reload schema';
