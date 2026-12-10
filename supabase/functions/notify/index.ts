// Supabase Edge Function: phone push notifications for people who are OFFLINE.
//
// Called by the database (pg_net triggers in 0013_notifications.sql) with
//   { type: 'message' | 'dm' | 'task', id: <row id>, actor: <user id> }
// The request carries only ids: everything else is re-read here with the service role,
// so a forged call can at most re-send a notification for a real, recent row.
// The app also calls it with { type: 'vapid' } to get the public push key.
//
// Who gets a ping
//   message → everyone who can read that channel, except the sender
//   dm      → the recipient
//   task    → the new assignee (unless they assigned it to themselves)
// …only if they're offline (app closed or in the background, or silent for 90 s), turned
// notifications on for at least one device, and weren't pinged about the same conversation
// in the last 15 minutes (unless they've been back in the app since).
//
// The app's push keys are created here on first use and kept in public.push_config
// (0014_push_notifications.sql). Push services ask for a sender contact: the GMAIL_USER
// secret is used for that if it's set, otherwise the project URL.

import { createClient } from 'jsr:@supabase/supabase-js@2'
import { generateVapidKeys, sendPush, type VapidKeys } from './webpush.ts'

const OFFLINE_AFTER_MS = 90 * 1000 // no heartbeat for this long = offline (app killed / no network)
const THROTTLE_MS = 15 * 60 * 1000
const MAX_AGE_MS = 15 * 60 * 1000 // ignore requests about old rows

// The app calls this function from the browser ({ type: 'vapid' }), so browsers need CORS headers
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

const clip = (s: string, n = 180) => (s.length > n ? s.slice(0, n - 1) + '…' : s)

type Profile = { id: string; full_name: string; email: string; last_seen_at: string | null; away?: boolean }
type Ping = { to: Profile; threadKey: string; title: string; body: string }

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors }) // browser preflight
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  const body = await req.json().catch(() => ({}))
  const { type, id } = body as { type?: string; id?: string }

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { autoRefreshToken: false, persistSession: false },
  })

  // the app asks for the public push key before turning notifications on (it's public by design)
  if (type === 'vapid') {
    const keys = await vapidKeys(admin)
    return keys ? json({ publicKey: keys.publicKey }) : json({ error: 'Push is not available' }, 500)
  }
  if (!type || typeof id !== 'string') return json({ error: 'Bad request' }, 400)

  const profiles = async (ids: string[]) => {
    if (!ids.length) return [] as Profile[]
    const { data } = await admin.from('profiles').select('id, full_name, email, last_seen_at, away').in('id', ids)
    return (data ?? []) as Profile[]
  }
  const nameOf = (p?: Profile | null) => p?.full_name || p?.email?.split('@')[0] || 'Someone'
  const recent = (at: string) => Date.now() - new Date(at).getTime() < MAX_AGE_MS

  const pings: Ping[] = []

  if (type === 'message') {
    const { data: m } = await admin.from('messages').select('id, channel_id, workspace_id, user_id, body, created_at').eq('id', id).maybeSingle()
    if (!m || !recent(m.created_at)) return json({ skipped: 'not found' })
    const [{ data: ch }, { data: members }] = await Promise.all([
      admin.from('channels').select('name, is_private').eq('id', m.channel_id).single(),
      admin.from('workspace_members').select('user_id, role, perms').eq('workspace_id', m.workspace_id),
    ])
    const audience = (members ?? [])
      .filter((x) => x.user_id !== m.user_id)
      .filter((x) => !ch?.is_private || x.role === 'owner' || x.perms?.manageChannels === true)
      .map((x) => x.user_id)
    const [sender] = await profiles([m.user_id])
    for (const p of await profiles(audience)) {
      pings.push({ to: p, threadKey: `ch:${m.channel_id}`, title: `${nameOf(sender)} in #${ch?.name}`, body: clip(m.body) })
    }
  } else if (type === 'dm') {
    const { data: d } = await admin.from('direct_messages').select('id, sender_id, recipient_id, body, created_at, read_at').eq('id', id).maybeSingle()
    if (!d || d.read_at || !recent(d.created_at)) return json({ skipped: 'not found' })
    const [sender, recipient] = await Promise.all([profiles([d.sender_id]), profiles([d.recipient_id])])
    if (recipient[0]) pings.push({ to: recipient[0], threadKey: `dm:${d.sender_id}`, title: nameOf(sender[0]), body: clip(d.body) })
  } else if (type === 'task') {
    const { data: t } = await admin.from('tasks').select('id, title, assignee_id, due_date').eq('id', id).maybeSingle()
    if (!t || !t.assignee_id) return json({ skipped: 'not found' }) // reassignments can be on old tasks; the 15-min guard still applies
    if (body.actor && body.actor === t.assignee_id) return json({ skipped: 'self-assigned' })
    const [actor, assignee] = await Promise.all([
      profiles(typeof body.actor === 'string' ? [body.actor] : []),
      profiles([t.assignee_id]),
    ])
    if (assignee[0]) {
      const due = t.due_date ? new Date(t.due_date + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : 'No due date'
      pings.push({ to: assignee[0], threadKey: `task:${t.id}`, title: `${actor[0] ? nameOf(actor[0]) : 'Someone'} assigned you a task`, body: `${t.title} · Due: ${due}` })
    }
  } else {
    return json({ error: 'Unknown type' }, 400)
  }

  // keep only people who are offline and weren't pinged about this just now
  const now = Date.now()
  const { data: logs } = pings.length
    ? await admin.from('notification_log').select('user_id, thread_key, sent_at').in('user_id', pings.map((x) => x.to.id))
    : { data: [] }
  const due = pings.filter(({ to, threadKey }) => {
    const seen = to.last_seen_at ? new Date(to.last_seen_at).getTime() : 0
    if (!to.away && now - seen < OFFLINE_AFTER_MS) return false // in the app right now: they'll see it there
    const last = logs?.find((l) => l.user_id === to.id && l.thread_key === threadKey)
    if (last) {
      const sent = new Date(last.sent_at).getTime()
      if (now - sent < THROTTLE_MS && seen < sent) return false // already pinged, not back since
    }
    return true
  })
  if (!due.length) return json({ pushed: 0 })

  // every device each person turned notifications on for
  const { data: subs } = await admin.from('push_subscriptions').select('id, user_id, endpoint, p256dh, auth').in('user_id', due.map((x) => x.to.id))
  if (!subs?.length) return json({ pushed: 0 })
  const keys = await vapidKeys(admin)
  if (!keys) return json({ error: 'Push is not available' }, 500)
  const contact = Deno.env.get('GMAIL_USER')
  const subject = contact ? `mailto:${contact}` : Deno.env.get('SUPABASE_URL')!

  let pushed = 0
  const errors: string[] = []
  for (const ping of due) {
    let delivered = false
    for (const sub of subs.filter((x) => x.user_id === ping.to.id)) {
      try {
        const status = await sendPush(sub, { title: ping.title, body: ping.body, tag: ping.threadKey, url: '/' }, keys, subject)
        if (status === 404 || status === 410) await admin.from('push_subscriptions').delete().eq('id', sub.id) // device gone
        else if (status >= 200 && status < 300) { pushed++; delivered = true }
        else errors.push(`push ${status}`)
      } catch (e) {
        errors.push(`push: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    if (delivered) await admin.from('notification_log').upsert({ user_id: ping.to.id, thread_key: ping.threadKey, sent_at: new Date().toISOString() })
  }
  return json({ pushed, errors: errors.length ? errors : undefined })
})

/** The app's push keys: read from public.push_config, created on first use. */
// deno-lint-ignore no-explicit-any
async function vapidKeys(admin: any): Promise<VapidKeys | null> {
  const read = async () => {
    const { data } = await admin.from('push_config').select('public_key, private_jwk').eq('id', 1).maybeSingle()
    return data ? { publicKey: data.public_key as string, privateJwk: data.private_jwk as JsonWebKey } : null
  }
  const existing = await read()
  if (existing) return existing
  const fresh = await generateVapidKeys()
  // if two requests race, the first insert wins and both use the stored keys
  await admin.from('push_config').upsert({ id: 1, public_key: fresh.publicKey, private_jwk: fresh.privateJwk }, { onConflict: 'id', ignoreDuplicates: true })
  return await read()
}
