// Supabase Edge Function: phone push notifications for people who are OFFLINE.
//
// Called by the database (pg_net triggers in 0013_notifications.sql) with
//   { type: 'message' | 'dm' | 'task', id: <row id>, actor: <user id> }
// The request carries only ids: everything else is re-read here with the service role,
// so a forged call can at most re-send a notification for a real, recent row.
// The app also calls it with { type: 'vapid' } to get the public push key, and the database
// calls { type: 'sweep' } every minute while pings are waiting (0017_push_retry.sql).
//
// Who gets a ping
//   message → everyone who can read that channel, except the sender ("… mentioned you" if @named)
//   dm      → the recipient (private chats are per workspace: 0019_dm_per_workspace.sql)
//   task    → the new assignee (unless they assigned it to themselves)
//   invite  → a guest just added to a Schedule event (id = event, actor = the guest)
//   reminders (from pg_cron) → everyone going to a timed event, 10 minutes before it starts
//   ring    → someone added to a meeting (id = meeting, actor = them): a call ping every 5 s
//             until they answer or decline, then "Missed call" after 45 s (0021_meetings.sql)
// Invites and reminders always ping; the others only ping people who are away (below).
// …only if they turned notifications on for at least one device. People who are offline (app
// closed or in the background, or silent for 90 s) get it now. People who look online wait in
// push_pending: if they check in again they saw it in the app; if they go quiet (phone lost
// internet), the minute sweep sends it then. Every message pings; the phone shows one
// notification per conversation (same tag), updated to the newest message.
//
// iPhones keep only the newest ping while they have no internet, so every ping also carries the
// person's other unread conversations from the last day (`also`), and the phone shows them too.
//
// The app's push keys are created here on first use and kept in public.push_config
// (0014_push_notifications.sql). Push services ask for a sender contact: the GMAIL_USER
// secret is used for that if it's set, otherwise the project URL.

import { createClient } from 'jsr:@supabase/supabase-js@2'
import { generateVapidKeys, sendPush, type VapidKeys } from './webpush.ts'

const OFFLINE_AFTER_MS = 90 * 1000 // no heartbeat for this long = offline (app killed / no network)
const MAX_AGE_MS = 15 * 60 * 1000 // ignore requests about old rows
const PENDING_MAX_MS = 24 * 60 * 60 * 1000 // waiting pings older than this are dropped
const UNREAD_WINDOW_MS = 24 * 60 * 60 * 1000 // unread conversations included in each ping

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
type Ping = { to: Profile; threadKey: string; title: string; body: string; always?: boolean }
type Thread = { tag: string; title: string; body: string; count: number; at: number }
type Sub = { id: string; user_id: string; endpoint: string; p256dh: string; auth: string }
// deno-lint-ignore no-explicit-any
type Admin = any
declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void }

// Who can read a channel (same rule as public.channel_visible, migration 0024): Work is for
// everyone in the workspace, Founders only for the founders and the client, other channels never
// for a client, and private ones for owners and channel managers.
type Chan = { is_private?: boolean | null; kind?: string | null }
type Member = { role?: string | null; perms?: Record<string, unknown> | null }
const canRead = (c: Chan | null | undefined, m: Member) => {
  if (c?.kind === 'work') return true
  if (c?.kind === 'founders') return m.role === 'owner' || m.role === 'client'
  if (m.role === 'client') return false
  return !c?.is_private || m.role === 'owner' || m.perms?.manageChannels === true
}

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
  if (type === 'sweep') return json(await sweep(admin))
  if (type === 'reminders') return json(await reminders(admin))
  if (type === 'ring') {
    // keeps going after this reply (the database doesn't wait 45 s for an answer)
    const job = ring(admin, id, body.actor).catch((e) => ({ error: String(e) }))
    if (typeof EdgeRuntime !== 'undefined') { EdgeRuntime.waitUntil(job); return json({ ringing: true }) }
    return json(await job)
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
    // who can read a channel: same rule as public.channel_visible() in migration 0024
    const { data: m } = await admin.from('messages').select('id, channel_id, workspace_id, user_id, body, created_at').eq('id', id).maybeSingle()
    if (!m || !recent(m.created_at)) return json({ skipped: 'not found' })
    const [{ data: ch }, { data: members }] = await Promise.all([
      admin.from('channels').select('name, is_private, kind').eq('id', m.channel_id).single(),
      admin.from('workspace_members').select('user_id, role, perms').eq('workspace_id', m.workspace_id),
    ])
    const audience = (members ?? [])
      .filter((x) => x.user_id !== m.user_id)
      .filter((x) => canRead(ch, x))
      .map((x) => x.user_id)
    const [sender] = await profiles([m.user_id])
    for (const p of await profiles(audience)) {
      const said = mentions(m.body, nameOf(p)) ? 'mentioned you in' : 'in'
      pings.push({ to: p, threadKey: `ch:${m.channel_id}`, title: `${nameOf(sender)} ${said} #${ch?.name}`, body: clip(m.body) })
    }
  } else if (type === 'dm') {
    const { data: d } = await admin.from('direct_messages').select('id, workspace_id, sender_id, recipient_id, body, created_at, read_at').eq('id', id).maybeSingle()
    if (!d || d.read_at || !recent(d.created_at)) return json({ skipped: 'not found' })
    const [sender, recipient] = await Promise.all([profiles([d.sender_id]), profiles([d.recipient_id])])
    if (recipient[0]) pings.push({ to: recipient[0], threadKey: `dm:${d.workspace_id}:${d.sender_id}`, title: nameOf(sender[0]), body: clip(d.body) })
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
  } else if (type === 'invite') {
    const guestId = typeof body.actor === 'string' ? body.actor : ''
    const [{ data: ev }, { data: g }] = await Promise.all([
      admin.from('events').select('id, created_by, title, starts_at, ends_at, all_day, location, tz').eq('id', id).maybeSingle(),
      admin.from('event_guests').select('invited_at').eq('event_id', id).eq('user_id', guestId).maybeSingle(),
    ])
    if (!ev || !g || !recent(g.invited_at) || guestId === ev.created_by) return json({ skipped: 'not found' })
    const [organizer, guest] = await Promise.all([profiles([ev.created_by]), profiles([guestId])])
    if (guest[0]) {
      pings.push({ to: guest[0], threadKey: `event:${ev.id}`, always: true, title: `${nameOf(organizer[0])} invited you: ${clip(ev.title, 80)}`, body: eventWhen(ev) + (ev.location ? ` · ${clip(ev.location, 60)}` : '') })
    }
  } else {
    return json({ error: 'Unknown type' }, 400)
  }

  // people with at least one device
  const { data: subs } = await admin.from('push_subscriptions').select('id, user_id, endpoint, p256dh, auth').in('user_id', pings.map((x) => x.to.id))
  if (!subs?.length) return json({ pushed: 0 })

  // offline → send now; looks online → wait for the sweep (they may have just lost internet)
  const now = Date.now()
  const withDevice = pings.filter((x) => subs.some((s: Sub) => s.user_id === x.to.id))
  const due = withDevice.filter((x) => x.always || isOffline(x.to, now))
  const later = withDevice.filter((x) => !x.always && !isOffline(x.to, now))
  if (later.length) {
    await admin.from('push_pending').insert(later.map((x) => ({ user_id: x.to.id, ping: { threadKey: x.threadKey, title: x.title, body: x.body } })))
  }

  const sender = await pushSender(admin)
  if (!sender) return json({ error: 'Push is not available' }, 500)
  let pushed = 0
  const errors: string[] = []
  for (const ping of due) {
    const r = await deliver(admin, sender, subs.filter((s: Sub) => s.user_id === ping.to.id), ping.to.id, ping.to.last_seen_at, ping)
    pushed += r.pushed
    errors.push(...r.errors)
  }
  return json({ pushed, waiting: later.length, errors: errors.length ? errors : undefined })
})

/** "@Name" in a message, as the app matches it (case doesn't matter; @ starts a word). */
const mentions = (text: string, name: string) => {
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(^|\\s)@${esc}(?=$|[\\s.,!?;:)\\]'"])`, 'i').test(text)
}

const isOffline = (p: { away?: boolean; last_seen_at: string | null }, now = Date.now()) =>
  !!p.away || !p.last_seen_at || now - new Date(p.last_seen_at).getTime() >= OFFLINE_AFTER_MS

type Sender = { keys: VapidKeys; subject: string }
async function pushSender(admin: Admin): Promise<Sender | null> {
  const keys = await vapidKeys(admin)
  if (!keys) return null
  const contact = Deno.env.get('GMAIL_USER')
  return { keys, subject: contact ? `mailto:${contact}` : Deno.env.get('SUPABASE_URL')! }
}

/** Where tapping the notification takes you: Schedule for invites and reminders, the call for meetings. */
const openUrl = (threadKey: string) =>
  threadKey.startsWith('event:') ? '/#schedule' : threadKey.startsWith('call:') ? `/#meeting=${threadKey.slice(5)}` : '/'

/** Send one ping to each of a person's devices, with their other unread conversations attached. */
// `lastSeen`: only conversations with new messages since then are attached (the ones that may
// have been missed), so notifications someone already dismissed don't keep coming back.
async function deliver(admin: Admin, sender: Sender, subs: Sub[], userId: string, lastSeen: string | null, ping: { threadKey: string; title: string; body: string }, unread?: Thread[]) {
  const threads = unread ?? await unreadThreads(admin, userId)
  const after = lastSeen ? new Date(lastSeen).getTime() : 0
  const mine = threads.find((t) => t.tag === ping.threadKey)
  const also = threads.filter((t) => t.tag !== ping.threadKey && t.at > after).slice(0, 4)
    .map((t) => ({ tag: t.tag, title: t.title, body: t.count > 1 ? `${t.count} new messages · ${clip(t.body, 90)}` : clip(t.body, 110) }))
  const payload = {
    title: ping.title,
    body: mine && mine.count > 1 ? `${mine.count} new messages · ${ping.body}` : ping.body,
    tag: ping.threadKey,
    url: openUrl(ping.threadKey),
    also,
  }
  let pushed = 0
  const errors: string[] = []
  for (const sub of subs) {
    try {
      const status = await sendPush(sub, payload, sender.keys, sender.subject)
      if (status === 404 || status === 410) await admin.from('push_subscriptions').delete().eq('id', sub.id) // device gone
      else if (status >= 200 && status < 300) pushed++
      else errors.push(`push ${status}`)
    } catch (e) {
      errors.push(`push: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  return { pushed, errors }
}

/** Someone's unread conversations from the last day, newest first. */
async function unreadThreads(admin: Admin, uid: string): Promise<Thread[]> {
  const since = new Date(Date.now() - UNREAD_WINDOW_MS).toISOString()
  const out: Thread[] = []
  const names = new Map<string, string>()
  const nameFor = async (ids: string[]) => {
    const need = [...new Set(ids)].filter((x) => x && !names.has(x))
    if (!need.length) return
    const { data } = await admin.from('profiles').select('id, full_name, email').in('id', need)
    for (const p of data ?? []) names.set(p.id, p.full_name || p.email?.split('@')[0] || 'Someone')
  }

  // private messages
  const { data: dms } = await admin.from('direct_messages').select('workspace_id, sender_id, body, created_at')
    .eq('recipient_id', uid).is('read_at', null).gte('created_at', since).order('created_at', { ascending: false }).limit(300)
  await nameFor((dms ?? []).map((d: { sender_id: string }) => d.sender_id))
  const byDm = new Map<string, Thread>()
  for (const d of dms ?? []) {
    const key = `dm:${d.workspace_id}:${d.sender_id}` // private chats are per workspace
    const t = byDm.get(key)
    if (t) t.count++
    else byDm.set(key, { tag: key, title: names.get(d.sender_id) || 'Someone', body: d.body, count: 1, at: new Date(d.created_at).getTime() })
  }
  out.push(...byDm.values())

  // channel messages they can read and haven't seen
  const { data: mems } = await admin.from('workspace_members').select('workspace_id, role, perms').eq('user_id', uid)
  if (mems?.length) {
    const { data: chans } = await admin.from('channels').select('id, name, is_private, kind, workspace_id').in('workspace_id', mems.map((m: { workspace_id: string }) => m.workspace_id))
    const visible = (chans ?? []).filter((c: Chan & { workspace_id: string }) => {
      const m = mems.find((x: { workspace_id: string }) => x.workspace_id === c.workspace_id)
      return !!m && canRead(c, m)
    })
    if (visible.length) {
      const { data: msgs } = await admin.from('messages').select('id, channel_id, user_id, body, created_at')
        .in('channel_id', visible.map((c: { id: string }) => c.id)).neq('user_id', uid).gte('created_at', since)
        .order('created_at', { ascending: false }).limit(300)
      if (msgs?.length) {
        const { data: reads } = await admin.from('message_reads').select('message_id').eq('user_id', uid).in('message_id', msgs.map((m: { id: string }) => m.id))
        const seen = new Set((reads ?? []).map((r: { message_id: string }) => r.message_id))
        const unseen = msgs.filter((m: { id: string }) => !seen.has(m.id))
        await nameFor(unseen.map((m: { user_id: string }) => m.user_id))
        const byCh = new Map<string, Thread>()
        for (const m of unseen) {
          const t = byCh.get(m.channel_id)
          if (t) t.count++
          else {
            const ch = visible.find((c: { id: string }) => c.id === m.channel_id)
            byCh.set(m.channel_id, { tag: `ch:${m.channel_id}`, title: `${names.get(m.user_id) || 'Someone'} in #${ch?.name}`, body: m.body, count: 1, at: new Date(m.created_at).getTime() })
          }
        }
        out.push(...byCh.values())
      }
    }
  }
  return out.sort((a, b) => b.at - a.at)
}

/** Every minute while pings wait: send the ones whose person went quiet, drop the ones they saw. */
async function sweep(admin: Admin) {
  const { data: rows } = await admin.from('push_pending')
    .select('id, user_id, ping, created_at, profiles!inner(last_seen_at, away)').order('created_at').limit(500)
  if (!rows?.length) return { swept: 0 }
  const now = Date.now()
  const drop: number[] = []
  const send = new Map<string, { id: number; ping: { threadKey: string; title: string; body: string } }[]>()
  const seenAt = new Map<string, string | null>()
  for (const r of rows) {
    const p = r.profiles as { last_seen_at: string | null; away: boolean }
    const made = new Date(r.created_at).getTime()
    seenAt.set(r.user_id, p.last_seen_at)
    if (now - made > PENDING_MAX_MS) drop.push(r.id) // too old
    else if (p.last_seen_at && new Date(p.last_seen_at).getTime() >= made) drop.push(r.id) // checked in since: saw it
    else if (isOffline(p, now)) (send.get(r.user_id) ?? send.set(r.user_id, []).get(r.user_id)!).push({ id: r.id, ping: r.ping })
    // else: still looks online and hasn't checked in yet; look again next minute
  }
  for (const list of send.values()) drop.push(...list.map((x) => x.id))
  if (drop.length) await admin.from('push_pending').delete().in('id', drop)
  if (!send.size) return { swept: drop.length, pushed: 0 }

  const sender = await pushSender(admin)
  if (!sender) return { error: 'Push is not available' }
  const { data: subs } = await admin.from('push_subscriptions').select('id, user_id, endpoint, p256dh, auth').in('user_id', [...send.keys()])
  let pushed = 0
  for (const [uid, list] of send) {
    const devices = (subs ?? []).filter((s: Sub) => s.user_id === uid)
    if (!devices.length) continue
    const unread = await unreadThreads(admin, uid)
    const newestFirst = list.map((x) => x.ping).reverse()
    // tasks: each one; chats: the newest still-unread one (it carries the others in `also`)
    const tasks = newestFirst.filter((p) => p.threadKey.startsWith('task:'))
    const chat = newestFirst.find((p) => !p.threadKey.startsWith('task:') && unread.some((t) => t.tag === p.threadKey))
    for (const ping of [...(chat ? [chat] : []), ...tasks]) pushed += (await deliver(admin, sender, devices, uid, seenAt.get(uid) ?? null, ping, unread)).pushed
  }
  return { swept: drop.length, pushed }
}

type Ev = { id: string; created_by: string; title: string; starts_at: string; ends_at: string; all_day: boolean; location: string; tz: string }
/** "Fri 12 Dec · 15:00–16:00" in the event's own time zone. */
function eventWhen(ev: Ev) {
  const tz = ev.tz || 'Asia/Kolkata'
  const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: tz })
  const time = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: tz })
  if (ev.all_day) return `${day(ev.starts_at)} · all day`
  return `${day(ev.starts_at)} · ${time(ev.starts_at)}–${time(ev.ends_at)}`
}

/** Every minute while one is due: "In 10 min: Client call" to everyone going. */
async function reminders(admin: Admin) {
  const now = new Date()
  const { data: due } = await admin.from('events')
    .select('id, created_by, title, starts_at, ends_at, all_day, location, tz')
    .eq('all_day', false).is('reminder_sent_at', null)
    .gt('starts_at', now.toISOString()).lte('starts_at', new Date(now.getTime() + 10 * 60_000).toISOString())
    .limit(100)
  if (!due?.length) return { reminded: 0 }
  const sender = await pushSender(admin)
  if (!sender) return { error: 'Push is not available' }
  let pushed = 0
  for (const ev of due as Ev[]) {
    // claim it first, so two runs never remind twice
    const { data: claimed } = await admin.from('events').update({ reminder_sent_at: now.toISOString() })
      .eq('id', ev.id).is('reminder_sent_at', null).select('id')
    if (!claimed?.length) continue
    const { data: guests } = await admin.from('event_guests').select('user_id, status').eq('event_id', ev.id)
    const people = [ev.created_by, ...(guests ?? []).filter((g: { status: string }) => g.status !== 'no').map((g: { user_id: string }) => g.user_id)]
    const { data: subs } = await admin.from('push_subscriptions').select('id, user_id, endpoint, p256dh, auth').in('user_id', people)
    const mins = Math.max(1, Math.round((new Date(ev.starts_at).getTime() - now.getTime()) / 60_000))
    const ping = { threadKey: `event:${ev.id}`, title: `In ${mins} min: ${clip(ev.title, 80)}`, body: eventWhen(ev) + (ev.location ? ` · ${clip(ev.location, 60)}` : '') }
    for (const uid of new Set(people)) {
      const devices = (subs ?? []).filter((s: Sub) => s.user_id === uid)
      if (devices.length) pushed += (await sendOnly(admin, sender, devices, ping)).pushed
    }
  }
  return { reminded: due.length, pushed }
}

/** A ping with nothing else attached (reminders, calls). `extra` goes into the payload (call: true). */
async function sendOnly(admin: Admin, sender: Sender, subs: Sub[], ping: { threadKey: string; title: string; body: string }, extra: Record<string, unknown> = {}) {
  let pushed = 0
  for (const sub of subs) {
    try {
      const status = await sendPush(sub, { title: ping.title, body: ping.body, tag: ping.threadKey, url: openUrl(ping.threadKey), ...extra }, sender.keys, sender.subject)
      if (status === 404 || status === 410) await admin.from('push_subscriptions').delete().eq('id', sub.id)
      else if (status >= 200 && status < 300) pushed++
    } catch { /* one bad device shouldn't stop the rest */ }
  }
  return { pushed }
}

const RING_EVERY_MS = 5_000
const RING_FOR_MS = 45_000
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Ring someone added to a meeting, like a phone call: a ping every 5 s until they answer,
 *  decline, the meeting ends or they're rung again (a newer ring takes over); after 45 s → missed. */
async function ring(admin: Admin, meetingId: unknown, userId: unknown) {
  if (typeof meetingId !== 'string' || typeof userId !== 'string') return { skipped: 'bad request' }
  const load = async () => {
    const [{ data: m }, { data: mm }] = await Promise.all([
      admin.from('meetings').select('id, title, kind, status').eq('id', meetingId).maybeSingle(),
      admin.from('meeting_members').select('status, invited_by, invited_at').eq('meeting_id', meetingId).eq('user_id', userId).maybeSingle(),
    ])
    return { m, mm }
  }
  const first = await load()
  const { m, mm } = first
  if (!m || !mm || m.status !== 'live' || mm.status !== 'ringing' || Date.now() - new Date(mm.invited_at).getTime() > 60_000) return { skipped: 'not ringing' }
  const invitedAt: string = mm.invited_at

  const [{ data: caller }, { data: subs }, sender] = await Promise.all([
    admin.from('profiles').select('full_name, email').eq('id', mm.invited_by).maybeSingle(),
    admin.from('push_subscriptions').select('id, user_id, endpoint, p256dh, auth').eq('user_id', userId),
    pushSender(admin),
  ])
  const who = caller?.full_name || caller?.email?.split('@')[0] || 'Someone'
  const what = `${m.kind === 'video' ? 'Video' : 'Voice'} call · ${clip(m.title, 80)}`
  const devices = (subs ?? []) as Sub[]
  const ping = { threadKey: `call:${meetingId}`, title: `${who} is calling you`, body: `${what} · Tap to answer` }

  const started = Date.now()
  let pushed = 0
  while (Date.now() - started < RING_FOR_MS) {
    if (sender && devices.length) pushed += (await sendOnly(admin, sender, devices, ping, { call: true })).pushed
    await sleep(RING_EVERY_MS)
    const now = await load()
    if (!now.m || now.m.status !== 'live' || !now.mm || now.mm.status !== 'ringing' || now.mm.invited_at !== invitedAt) {
      return { pushed, stopped: now.mm?.status ?? 'gone' }
    }
  }
  const { data: missed } = await admin.rpc('mark_call_missed', { p_meeting: meetingId, p_user: userId, p_invited_at: invitedAt })
  if (missed && sender && devices.length) {
    pushed += (await sendOnly(admin, sender, devices, { threadKey: `call:${meetingId}`, title: `Missed call from ${who}`, body: what })).pushed
  }
  return { pushed, missed: !!missed }
}

/** The app's push keys: read from public.push_config, created on first use. */
async function vapidKeys(admin: Admin): Promise<VapidKeys | null> {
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
