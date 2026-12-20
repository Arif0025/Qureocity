create table public.staff_registrations (
  employee_id uuid primary key references public.employees(id) on delete cascade,
  status text not null default 'draft' check (status in ('draft', 'submitted', 'changes_requested', 'approved')),
  profile jsonb not null default '{}'::jsonb,
  documents jsonb not null default '{}'::jsonb,
  agreement_version text not null default '1.0-app',
  acknowledgments text[] not null default '{}',
  employee_signature text not null default '',
  employer_signature text not null default '',
  review_note text,
  verified_documents text[],
  revision integer not null default 1,
  submitted_at timestamptz,
  reviewed_at timestamptz,
  reviewed_by uuid references public.employees(id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.staff_registrations enable row level security;
revoke all on public.staff_registrations from public, anon, authenticated;
grant select on public.staff_registrations to authenticated;
create policy staff_registration_read on public.staff_registrations for select to authenticated
  using (employee_id = (select auth.uid()) or (status <> 'draft' and (select public.is_admin_member())));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('staff-documents', 'staff-documents', false, 1500000, array['image/jpeg','image/png','application/pdf']);

create policy staff_documents_read on storage.objects for select to authenticated
  using (bucket_id = 'staff-documents' and (
    (storage.foldername(name))[1] = (select auth.uid())::text or
    ((select public.is_admin_member()) and exists (
      select 1 from public.staff_registrations r where r.status <> 'draft'
        and name in (r.documents->>'photo', r.documents->>'identity', r.documents->>'address')
    ))
  ));
create policy staff_documents_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'staff-documents' and (storage.foldername(name))[1] = (select auth.uid())::text
    and exists (select 1 from public.employees where id = (select auth.uid()) and role = 'staff')
    and not exists (select 1 from public.staff_registrations where employee_id = (select auth.uid())
      and status in ('submitted', 'approved')));
create policy staff_documents_discard on storage.objects for delete to authenticated
  using (bucket_id = 'staff-documents' and (storage.foldername(name))[1] = (select auth.uid())::text
    and not exists (select 1 from public.staff_registrations r where r.employee_id = (select auth.uid())
      and name in (r.documents->>'photo', r.documents->>'identity', r.documents->>'address')));

create function public.employee_save_registration(
  p_profile jsonb, p_documents jsonb, p_acknowledgments text[], p_signature text,
  p_submit boolean, p_revision integer
)
returns public.staff_registrations
language plpgsql security definer set search_path = ''
as $$
declare
  v_employee_id uuid := auth.uid();
  registration public.staff_registrations%rowtype;
  required_fields text[] := array['name','position','joining_date','date_of_birth','mobile','address',
    'emergency_name','emergency_relationship','emergency_numbers','identity_type','address_matches'];
  required_sections text[] := array['2','3','4','5','6','7','8','9','10'];
  slot text;
  file_path text;
begin
  if not exists (select 1 from public.employees e where e.id = v_employee_id and e.role = 'staff') then
    raise exception 'Staff access required.' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_employee_id::text, 1));
  select * into registration from public.staff_registrations r where r.employee_id = v_employee_id for update;
  if coalesce(registration.revision, 0) <> p_revision or registration.status in ('approved', 'submitted') then
    raise exception 'Registration has changed. Reopen it to get the latest version.';
  end if;
  if jsonb_typeof(p_profile) is distinct from 'object' or jsonb_typeof(p_documents) is distinct from 'object'
    or exists (select 1 from jsonb_object_keys(p_profile) k where not k = any(required_fields))
    or exists (select 1 from jsonb_object_keys(p_documents) k where k not in ('photo','identity','address'))
    or octet_length(p_profile::text) > 16000 or octet_length(coalesce(p_signature,'')) > 80000
    or not coalesce(p_acknowledgments,'{}') <@ required_sections then
    raise exception 'Registration details are invalid.';
  end if;
  if p_profile->>'address_matches' = 'yes' then p_documents := p_documents - 'address'; end if;
  if p_profile->>'identity_type' is not null and p_profile->>'identity_type' <> ''
    and p_profile->>'identity_type' not in ('Aadhaar Card','PAN Card') then
    raise exception 'Select an identity document type.';
  end if;
  foreach slot in array array['photo','identity','address'] loop
    file_path := p_documents->>slot;
    if file_path is null then continue; end if;
    if not exists (select 1 from storage.objects o where o.bucket_id = 'staff-documents' and o.name = file_path
      and split_part(o.name, '/', 1) = v_employee_id::text
      and split_part(o.name, '/', 2) = slot
      and (slot <> 'photo' or (o.metadata->>'mimetype' like 'image/%'
        and (o.metadata->>'size')::bigint <= 500000))) then
      raise exception 'Upload a valid % file before saving.', slot;
    end if;
  end loop;
  if p_submit then
    if exists (select 1 from unnest(required_fields) k where coalesce(btrim(p_profile->>k), '') = '')
      or p_profile->>'address_matches' not in ('yes','no')
      or p_documents->>'photo' is null or p_documents->>'identity' is null
      or (p_profile->>'address_matches' = 'no' and p_documents->>'address' is null)
      or not required_sections <@ coalesce(p_acknowledgments,'{}')
      or coalesce(p_signature,'') !~ '^M[0-9 .ML]+L[0-9 .ML]+$' then
      raise exception 'Complete the form, upload the required proofs, agree to all sections and sign.';
    end if;
    if (p_profile->>'date_of_birth')::date >= (now() at time zone 'Asia/Kolkata')::date then
      raise exception 'Enter a valid date of birth.';
    end if;
    perform (p_profile->>'joining_date')::date;
  end if;
  insert into public.staff_registrations as r (employee_id, status, profile, documents, acknowledgments,
    employee_signature, revision, submitted_at)
  values (auth.uid(), case when p_submit then 'submitted' else 'draft' end, p_profile, p_documents,
    coalesce(p_acknowledgments,'{}'), coalesce(p_signature,''), 1, case when p_submit then now() end)
  on conflict on constraint staff_registrations_pkey do update
    set status = case when p_submit then 'submitted' else r.status end,
      profile = excluded.profile, documents = excluded.documents, acknowledgments = excluded.acknowledgments,
      employee_signature = excluded.employee_signature, revision = r.revision + 1,
      submitted_at = case when p_submit then now() else r.submitted_at end,
      verified_documents = case when p_submit then null else r.verified_documents end,
      updated_at = now()
  returning * into registration;
  return registration;
end;
$$;

create function public.admin_review_staff_registration(
  p_employee_id uuid, p_revision integer, p_approve boolean, p_note text,
  p_verified text[], p_signature text
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  registration public.staff_registrations%rowtype;
begin
  if not public.is_admin_member() then
    raise exception 'Admin access required.' using errcode = '42501';
  end if;
  select * into strict registration from public.staff_registrations where employee_id = p_employee_id for update;
  if registration.status <> 'submitted' or registration.revision <> p_revision then
    raise exception 'This submission has changed. Reopen it before reviewing.';
  end if;
  if p_approve then
    if exists (select 1 from jsonb_object_keys(registration.documents) slot where not slot = any(coalesce(p_verified,'{}')))
      or coalesce(p_signature,'') !~ '^M[0-9 .ML]+L[0-9 .ML]+$' or length(p_signature) > 80000 then
      raise exception 'Verify each document and sign before approving.';
    end if;
    update public.employees set name = registration.profile->>'name',
      joining_date = (registration.profile->>'joining_date')::date,
      phone = registration.profile->>'mobile'
    where id = p_employee_id;
  elsif length(btrim(coalesce(p_note,''))) not between 1 and 2000 then
    raise exception 'Enter a correction note between 1 and 2,000 characters.';
  end if;
  update public.staff_registrations
    set status = case when p_approve then 'approved' else 'changes_requested' end,
      review_note = case when p_approve then null else btrim(p_note) end,
      verified_documents = case when p_approve then p_verified end,
      employer_signature = case when p_approve then p_signature else '' end,
      reviewed_at = now(), reviewed_by = auth.uid(), revision = revision + 1, updated_at = now()
    where employee_id = p_employee_id;
  insert into public.employee_notifications (user_id, category, title, body, target_url)
    values (p_employee_id, 'admin', case when p_approve then 'Registration approved' else 'Registration changes requested' end,
      case when p_approve then 'Your registration is approved.' else 'Open your registration to see the requested changes.' end,
      '/employee?tab=home');
end;
$$;

revoke all on function public.employee_save_registration(jsonb, jsonb, text[], text, boolean, integer) from public, anon;
revoke all on function public.admin_review_staff_registration(uuid, integer, boolean, text, text[], text) from public, anon;
grant execute on function public.employee_save_registration(jsonb, jsonb, text[], text, boolean, integer) to authenticated;
grant execute on function public.admin_review_staff_registration(uuid, integer, boolean, text, text[], text) to authenticated;
notify pgrst, 'reload schema';
