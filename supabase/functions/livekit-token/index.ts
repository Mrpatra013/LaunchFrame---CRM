// Supabase Edge Function: a pass into a meeting's call room on LiveKit Cloud.
//
// POST { meetingId } with the signed-in person's session. Returns { url, token } only if the
// meeting is live and they've joined it (set_meeting_status 'joined', 0021_meetings.sql).
// The pass lasts 6 hours and works for that one room only.
//
// Secrets (Supabase → Edge Functions → Secrets), from the LiveKit project's settings:
//   LIVEKIT_URL         wss://<project>.livekit.cloud
//   LIVEKIT_API_KEY
//   LIVEKIT_API_SECRET

import { createClient } from 'jsr:@supabase/supabase-js@2'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const enc = new TextEncoder()

/** A LiveKit access token: a JWT signed with the API secret (HS256). */
async function livekitToken(key: string, secret: string, claims: Record<string, unknown>) {
  const head = b64url(enc.encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })))
  const body = b64url(enc.encode(JSON.stringify(claims)))
  const hmac = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', hmac, enc.encode(`${head}.${body}`)))
  return `${head}.${body}.${b64url(sig)}`
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  const url = Deno.env.get('LIVEKIT_URL')
  const key = Deno.env.get('LIVEKIT_API_KEY')
  const secret = Deno.env.get('LIVEKIT_API_SECRET')
  if (!url || !key || !secret) return json({ error: 'Calls aren’t set up yet: the LiveKit keys are missing.' }, 503)

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const jwt = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '')
  if (!jwt) return json({ error: 'Not signed in' }, 401)
  const { data: who, error: whoErr } = await admin.auth.getUser(jwt)
  if (whoErr || !who.user) return json({ error: 'Not signed in' }, 401)
  const uid = who.user.id

  const { meetingId } = await req.json().catch(() => ({})) as { meetingId?: unknown }
  if (typeof meetingId !== 'string') return json({ error: 'Bad request' }, 400)

  const [{ data: m }, { data: me }, { data: p }] = await Promise.all([
    admin.from('meetings').select('id, status, kind').eq('id', meetingId).maybeSingle(),
    admin.from('meeting_members').select('status').eq('meeting_id', meetingId).eq('user_id', uid).maybeSingle(),
    admin.from('profiles').select('full_name, email').eq('id', uid).maybeSingle(),
  ])
  if (!m || !me) return json({ error: 'You’re not in this meeting' }, 403)
  if (m.status !== 'live') return json({ error: 'This meeting has ended' }, 410)
  if (me.status !== 'joined') return json({ error: 'Join the meeting first' }, 409)

  const now = Math.floor(Date.now() / 1000)
  const token = await livekitToken(key, secret, {
    iss: key,
    sub: uid, // identity in the room = the person's id
    name: p?.full_name || p?.email?.split('@')[0] || 'Someone',
    nbf: now - 10,
    exp: now + 6 * 3600,
    video: { room: meetingId, roomJoin: true, canPublish: true, canSubscribe: true, canPublishData: true },
  })
  return json({ url, token })
})
