import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

// Publishes a new terms & conditions version (admin only, checked again
// inside admin_publish_terms) and pushes "Terms updated" to every other
// employee's registered phone. The database call already wrote each
// employee's inbox message, so a failed push never loses the update:
// the app also asks for acceptance the next time it opens.

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});

type Device = { id: string; user_id: string; expo_push_token: string; device_label: string };
type Ticket = { status?: string; details?: { error?: string } };

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') return response({ error: 'Method not allowed.' }, 405);

  const url = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const authorization = request.headers.get('Authorization');
  if (!url || !anonKey || !serviceRoleKey || !authorization) return response({ error: 'The terms service is not configured.' }, 503);

  const userClient = createClient(url, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const service = createClient(url, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });

  const { data: authData, error: authError } = await userClient.auth.getUser();
  if (authError || !authData.user) return response({ error: 'Sign in again to publish terms.' }, 401);

  let payload: { title?: unknown; body?: unknown; change_summary?: unknown };
  try { payload = await request.json(); } catch { return response({ error: 'Invalid request body.' }, 400); }
  const title = typeof payload.title === 'string' ? payload.title : '';
  const body = typeof payload.body === 'string' ? payload.body : '';
  const changeSummary = typeof payload.change_summary === 'string' ? payload.change_summary : null;

  // Runs as the caller, so auth.uid() and the admin check apply.
  const { data: published, error: publishError } = await userClient.rpc('admin_publish_terms', {
    p_title: title, p_body: body, p_change_summary: changeSummary,
  });
  if (publishError) {
    const status = publishError.code === '42501' ? 403 : 400;
    return response({ error: publishError.message }, status);
  }
  const result = published as { id: string; version: number; notified: number };

  const { data: devices, error: deviceError } = await service.from('mobile_push_devices')
    .select('id,user_id,expo_push_token,device_label')
    .neq('user_id', authData.user.id);
  if (deviceError) return response({ ...result, pushed: 0, warning: 'Published, but phone alerts could not be sent.' });

  const pushBody = changeSummary?.trim() || 'Open the app to review and accept the updated terms.';
  let pushed = 0;
  const list = (devices ?? []) as Device[];
  for (let start = 0; start < list.length; start += 100) {
    const chunk = list.slice(start, start + 100);
    let tickets: Ticket[] = [];
    try {
      const pushResponse = await fetch('https://exp.host/--/api/v2/push/send', {
        method: 'POST',
        headers: { Accept: 'application/json', 'Accept-encoding': 'gzip, deflate', 'Content-Type': 'application/json' },
        body: JSON.stringify(chunk.map((device) => ({
          to: device.expo_push_token,
          title: 'Terms & conditions updated',
          body: pushBody,
          sound: 'default',
          channelId: 'staff-updates',
          data: { event: 'terms_updated', url: '/employee?tab=home', terms_version: result.version },
        }))),
      });
      if (pushResponse.ok) {
        const json = await pushResponse.json();
        tickets = Array.isArray(json?.data) ? json.data : [];
      }
    } catch {
      tickets = [];
    }
    await Promise.all(chunk.map(async (device, index) => {
      const ticket = tickets[index];
      const gone = ticket?.details?.error === 'DeviceNotRegistered';
      if (ticket?.status === 'ok') pushed += 1;
      if (gone) await service.from('mobile_push_devices').delete().eq('id', device.id);
      await service.rpc('push_log_send', {
        p_event_type: 'terms_updated',
        p_is_test: false,
        p_user_id: device.user_id,
        p_device_label: device.device_label,
        p_endpoint: device.expo_push_token,
        p_result: ticket?.status === 'ok' ? 'sent' : gone ? 'gone' : 'failed',
      });
    }));
  }

  return response({ ...result, pushed, devices: list.length });
});
