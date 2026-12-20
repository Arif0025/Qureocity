-- 0146: Lets the admin app build links to the public website (for special-day QR codes)
-- without exposing the push secret. Returns only the scheme and host of push_config.notify_url.
create or replace function public.admin_site_origin()
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_url text;
begin
  if not public.is_admin_member() then
    raise exception 'Only admins can read the site address.' using errcode = 'P0001';
  end if;
  select notify_url into v_url from public.push_config where id = true;
  return substring(v_url from '^(https?://[^/]+)');
end;
$$;

revoke all on function public.admin_site_origin() from public, anon;
grant execute on function public.admin_site_origin() to authenticated;

notify pgrst, 'reload schema';
