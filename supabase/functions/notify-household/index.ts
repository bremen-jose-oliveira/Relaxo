// Optional fallback. The app wakes partners via household_partner_push_tokens()
// so a CLI deploy is not required. Keep this only if you later want server-side send.
// Deploy: supabase functions deploy notify-household
// Secrets: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY
// Optional: EXPO_ACCESS_TOKEN if Expo push security is enabled.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: cors });
  }

  const authHeader = req.headers.get('Authorization');
  if (!authHeader) {
    return json({ error: 'Missing Authorization' }, 401);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
  });
  const {
    data: { user },
    error: userError,
  } = await userClient.auth.getUser();
  if (userError || !user) {
    return json({ error: 'Unauthorized' }, 401);
  }

  let householdId = '';
  try {
    const body = await req.json();
    householdId = typeof body?.householdId === 'string' ? body.householdId : '';
  } catch {
    householdId = '';
  }
  if (!householdId) {
    return json({ error: 'householdId required' }, 400);
  }

  const { data: membership, error: memberError } = await userClient
    .from('household_members')
    .select('household_id')
    .eq('household_id', householdId)
    .eq('user_id', user.id)
    .maybeSingle();
  if (memberError || !membership) {
    return json({ error: 'Not a household member' }, 403);
  }

  const admin = createClient(supabaseUrl, serviceKey);
  const { data: members, error: membersError } = await admin
    .from('household_members')
    .select('user_id')
    .eq('household_id', householdId)
    .neq('user_id', user.id);
  if (membersError) {
    return json({ error: membersError.message }, 500);
  }

  const partnerIds = (members ?? []).map((row) => row.user_id).filter(Boolean);
  if (partnerIds.length === 0) {
    return json({ sent: 0 });
  }

  const { data: tokens, error: tokenError } = await admin
    .from('household_push_tokens')
    .select('token')
    .in('user_id', partnerIds);
  if (tokenError) {
    return json({ error: tokenError.message }, 500);
  }

  const uniqueTokens = [...new Set((tokens ?? []).map((row) => String(row.token)).filter(Boolean))];
  if (uniqueTokens.length === 0) {
    return json({ sent: 0 });
  }

  const messages = uniqueTokens.map((to) => ({
    to,
    data: { relaxo: 'household_sync', householdId },
    contentAvailable: true,
    priority: 'default',
    ttl: 60,
  }));

  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };
  const expoToken = Deno.env.get('EXPO_ACCESS_TOKEN');
  if (expoToken) headers.Authorization = `Bearer ${expoToken}`;

  const pushRes = await fetch('https://exp.host/--/api/v2/push/send', {
    method: 'POST',
    headers,
    body: JSON.stringify(messages),
  });
  const pushBody = await pushRes.text();
  if (!pushRes.ok) {
    return json({ error: 'Expo push failed', detail: pushBody }, 502);
  }

  return json({ sent: uniqueTokens.length });
});

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' },
  });
}
