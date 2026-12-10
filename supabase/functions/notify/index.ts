// Supabase Edge Function: email notifications for people who are OFFLINE.
//
// Called by the database (pg_net triggers in 0013_notifications.sql) with
//   { type: 'message' | 'dm' | 'task', id: <row id>, actor: <user id> }
// The request carries only ids: everything else is re-read here with the service role,
// so a forged call can at most re-send a notification for a real, recent row.
//
// Who gets an email
//   message → everyone who can read that channel, except the sender
//   dm      → the recipient
//   task    → the new assignee (unless they assigned it to themselves)
// …and only if they're offline (app closed or in the background, or silent for 90 s), have a real email address,
// and haven't already had an email for the same conversation in the last 15 minutes
// (unless they've been back online since). Each person gets their own email.
//
// Secrets (Supabase → Edge Functions → Secrets):
//   GMAIL_USER          the Gmail address emails are sent from
//   GMAIL_APP_PASSWORD  a Google "app password" for that account (not the normal password)
//   APP_URL             optional: link to the app, shown as a button in each email
//
// Phone push (0014_push_notifications.sql): each offline person also gets a push on every
// device they turned on. The app's push keys are created here on first use and stored in
// public.push_config. The app asks for the public key with { type: 'vapid' }.

import { createClient } from 'jsr:@supabase/supabase-js@2'
import nodemailer from 'npm:nodemailer@6.9.16'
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

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))
const clip = (s: string, n = 600) => (s.length > n ? s.slice(0, n - 1) + '…' : s)

type Profile = { id: string; full_name: string; email: string; last_seen_at: string | null; away?: boolean }
type Mail = { to: Profile; subject: string; heading: string; lines: string[]; quote?: string; threadKey: string; push: { title: string; body: string } }

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors }) // browser preflight
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)
  const user = Deno.env.get('GMAIL_USER')
  const pass = Deno.env.get('GMAIL_APP_PASSWORD')?.replace(/\s+/g, '')
  const appUrl = Deno.env.get('APP_URL') || ''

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

  const mails: Mail[] = []

  if (type === 'message') {
    const { data: m } = await admin.from('messages').select('id, channel_id, workspace_id, user_id, body, created_at').eq('id', id).maybeSingle()
    if (!m || !recent(m.created_at)) return json({ skipped: 'not found' })
    const [{ data: ch }, { data: ws }, { data: members }] = await Promise.all([
      admin.from('channels').select('name, is_private').eq('id', m.channel_id).single(),
      admin.from('workspaces').select('name').eq('id', m.workspace_id).single(),
      admin.from('workspace_members').select('user_id, role, perms').eq('workspace_id', m.workspace_id),
    ])
    const audience = (members ?? [])
      .filter((x) => x.user_id !== m.user_id)
      .filter((x) => !ch?.is_private || x.role === 'owner' || x.perms?.manageChannels === true)
      .map((x) => x.user_id)
    const [sender] = await profiles([m.user_id])
    for (const p of await profiles(audience)) {
      mails.push({
        to: p, threadKey: `ch:${m.channel_id}`,
        subject: `${nameOf(sender)} in #${ch?.name} · ${ws?.name}`,
        heading: `New message in #${ch?.name}`,
        lines: [`${esc(nameOf(sender))} posted in <b>#${esc(ch?.name ?? '')}</b> (${esc(ws?.name ?? '')}).`],
        quote: m.body,
        push: { title: `${nameOf(sender)} in #${ch?.name}`, body: clip(m.body, 180) },
      })
    }
  } else if (type === 'dm') {
    const { data: d } = await admin.from('direct_messages').select('id, sender_id, recipient_id, body, created_at, read_at').eq('id', id).maybeSingle()
    if (!d || d.read_at || !recent(d.created_at)) return json({ skipped: 'not found' })
    const [sender, recipient] = await Promise.all([profiles([d.sender_id]), profiles([d.recipient_id])])
    if (recipient[0]) {
      mails.push({
        to: recipient[0], threadKey: `dm:${d.sender_id}`,
        subject: `New private message from ${nameOf(sender[0])}`,
        heading: 'New private message',
        lines: [`${esc(nameOf(sender[0]))} sent you a private message in your Inbox.`],
        quote: d.body,
        push: { title: nameOf(sender[0]), body: clip(d.body, 180) },
      })
    }
  } else if (type === 'task') {
    const { data: t } = await admin.from('tasks').select('id, workspace_id, title, description, assignee_id, priority, due_date').eq('id', id).maybeSingle()
    if (!t || !t.assignee_id) return json({ skipped: 'not found' }) // reassignments can be on old tasks; the 15-min guard still applies
    if (body.actor && body.actor === t.assignee_id) return json({ skipped: 'self-assigned' })
    const [{ data: ws }, actor, assignee] = await Promise.all([
      admin.from('workspaces').select('name').eq('id', t.workspace_id).single(),
      profiles(typeof body.actor === 'string' ? [body.actor] : []),
      profiles([t.assignee_id]),
    ])
    if (assignee[0]) {
      const due = t.due_date ? new Date(t.due_date + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : 'No due date'
      mails.push({
        to: assignee[0], threadKey: `task:${t.id}`,
        subject: `${actor[0] ? nameOf(actor[0]) : 'Someone'} assigned you: ${t.title}`,
        heading: 'A task was assigned to you',
        lines: [
          `<b>${esc(t.title)}</b>`,
          `${esc(ws?.name ?? '')} · Priority: ${esc(t.priority)} · Due: ${esc(due)}`,
          `Open it and press <b>▶ GO</b> when you start.`,
        ],
        quote: t.description || undefined,
        push: { title: `${actor[0] ? nameOf(actor[0]) : 'Someone'} assigned you a task`, body: `${t.title} · Due: ${due}` },
      })
    }
  } else {
    return json({ error: 'Unknown type' }, 400)
  }

  // keep only people who are offline, have a real inbox, and weren't emailed about this just now
  const now = Date.now()
  const { data: logs } = mails.length
    ? await admin.from('notification_log').select('user_id, thread_key, sent_at').in('user_id', mails.map((x) => x.to.id))
    : { data: [] }
  const due = mails.filter(({ to, threadKey }) => {
    const seen = to.last_seen_at ? new Date(to.last_seen_at).getTime() : 0
    if (!to.away && now - seen < OFFLINE_AFTER_MS) return false // in the app right now: they'll see it there
    const last = logs?.find((l) => l.user_id === to.id && l.thread_key === threadKey)
    if (last) {
      const sent = new Date(last.sent_at).getTime()
      if (now - sent < THROTTLE_MS && seen < sent) return false // already emailed, not back since
    }
    return true
  })
  if (!due.length) return json({ sent: 0, pushed: 0 })

  const hasEmail = (p: Profile) => Boolean(p.email && !p.email.endsWith('@launchframe.invalid'))
  const transport = user && pass
    ? nodemailer.createTransport({ host: 'smtp.gmail.com', port: 465, secure: true, auth: { user, pass } })
    : null

  // phone pings: every device each person turned on
  const { data: subs } = await admin.from('push_subscriptions').select('id, user_id, endpoint, p256dh, auth').in('user_id', due.map((x) => x.to.id))
  const keys = subs?.length ? await vapidKeys(admin) : null
  const subject = user ? `mailto:${user}` : 'https://supabase.com'

  let sent = 0, pushed = 0
  const errors: string[] = []
  for (const mail of due) {
    let delivered = false
    // 1) phone / desktop push
    for (const sub of keys ? (subs ?? []).filter((x) => x.user_id === mail.to.id) : []) {
      try {
        const status = await sendPush(sub, { ...mail.push, tag: mail.threadKey, url: '/' }, keys!, subject)
        if (status === 404 || status === 410) await admin.from('push_subscriptions').delete().eq('id', sub.id) // device gone
        else if (status >= 200 && status < 300) { pushed++; delivered = true }
        else errors.push(`push ${status}`)
      } catch (e) {
        errors.push(`push: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    // 2) email
    if (transport && hasEmail(mail.to)) {
      try {
        await transport.sendMail({
          from: `"LaunchFrame CRM" <${user}>`,
          to: mail.to.email,
          subject: mail.subject,
          text: [mail.heading, '', ...mail.lines.map((l) => l.replace(/<[^>]+>/g, '')), mail.quote ? `\n"${clip(mail.quote)}"` : '', appUrl ? `\nOpen LaunchFrame: ${appUrl}` : ''].join('\n'),
          html: render(mail, appUrl),
        })
        sent++; delivered = true
      } catch (e) {
        errors.push(e instanceof Error ? e.message : String(e))
      }
    }
    if (delivered) await admin.from('notification_log').upsert({ user_id: mail.to.id, thread_key: mail.threadKey, sent_at: new Date().toISOString() })
  }
  return json({ sent, pushed, errors: errors.length ? errors : undefined })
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

function render(mail: Mail, appUrl: string) {
  const blue = '#1f37f0', cream = '#f1ead9'
  return `<!doctype html><html><body style="margin:0;background:${cream};font-family:Helvetica,Arial,sans-serif;color:#111">
  <div style="max-width:520px;margin:0 auto;padding:28px 18px">
    <div style="font:700 12px/1 Helvetica,Arial,sans-serif;letter-spacing:.12em;text-transform:uppercase;color:${blue};margin-bottom:14px">LaunchFrame CRM</div>
    <div style="background:#fff;border-radius:14px;padding:22px 22px 24px;border:1.5px solid #e4dcc8">
      <h1 style="margin:0 0 12px;font-size:20px;line-height:1.25;color:${blue};text-transform:uppercase;letter-spacing:.02em">${esc(mail.heading)}</h1>
      ${mail.lines.map((l) => `<p style="margin:0 0 8px;font-size:15px;line-height:1.5">${l}</p>`).join('')}
      ${mail.quote ? `<div style="margin:14px 0 4px;padding:12px 14px;background:${cream};border-left:3px solid ${blue};border-radius:8px;font-size:15px;line-height:1.5;white-space:pre-wrap">${esc(clip(mail.quote))}</div>` : ''}
      ${appUrl ? `<a href="${esc(appUrl)}" style="display:inline-block;margin-top:16px;background:${blue};color:${cream};text-decoration:none;font-weight:700;font-size:14px;padding:11px 18px;border-radius:99px">Open LaunchFrame</a>` : ''}
    </div>
    <p style="margin:14px 4px 0;font-size:12px;color:#777;line-height:1.5">You got this because you were offline. You won't get more than one email per conversation every 15 minutes.</p>
  </div></body></html>`
}
