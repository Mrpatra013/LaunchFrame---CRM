import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { SUPABASE_KEY, SUPABASE_URL, supabase } from './lib/supabase.js'
import { disablePush } from './lib/push.js'

/* ------------------------------------------------------------------ *
 * Supabase-backed store. Components read `state` and call
 * `dispatch({ type, ... })`, which returns a promise: the action's
 * result, or null if it failed (the error is shown as a toast).
 * The active workspace is loaded in full and kept live with realtime.
 * ------------------------------------------------------------------ */

/* No roles: the owner can do everything, and each teammate has their own
 * permissions per workspace (workspace_members.perms), set by the owner. */
export const PERMISSIONS = [
  { key: 'createTasks', label: 'Create tasks', hint: 'Add new tasks for themselves' },
  { key: 'assignTasks', label: 'Assign tasks to others', hint: 'Pick anyone as the assignee' },
  { key: 'editAllTasks', label: 'Edit any task & change status', hint: 'Edit, delete and move tasks (To do → Done). Without it, tasks are view only, even their own' },
  { key: 'viewTimeline', label: 'See everyone’s tasks & timeline', hint: 'Otherwise they only see their own tasks' },
  { key: 'manageChannels', label: 'Create & edit channels', hint: 'Create, rename and delete channels; also see private ones' },
  { key: 'renameChannels', label: 'Rename channels', hint: 'Change the name of channels they can see' },
]
export const DEFAULT_PERMS = { createTasks: true, assignTasks: false, editAllTasks: false, viewTimeline: true, manageChannels: false, renameChannels: false }

export const STATUSES = [
  { key: 'todo', label: 'To do' },
  { key: 'doing', label: 'In progress' },
  { key: 'review', label: 'Review' },
  { key: 'done', label: 'Done' },
]

/** Client workspaces (migration 0024) name the columns after the client's flow. */
export const CLIENT_STATUSES = [
  { key: 'todo', label: 'To do' },
  { key: 'doing', label: 'In progress' },
  { key: 'review', label: 'Review / Revisions' },
  { key: 'done', label: 'Delivered' },
]
export const statusesFor = (ws) => (ws?.isClientWs ? CLIENT_STATUSES : STATUSES)
/** In a client workspace only founders put work in Review or Delivered (the client approves via review). */
export const canSetStatus = (ws, status) => !ws?.isClientWs || ws.myRole === 'owner' || (status !== 'review' && status !== 'done')

export const PRIORITIES = ['low', 'medium', 'high', 'urgent']

export const initials = (nameOrEmail = '?') => {
  const base = nameOrEmail.includes('@') ? nameOrEmail.split('@')[0] : nameOrEmail
  const parts = base.replace(/[._-]+/g, ' ').trim().split(/\s+/)
  return ((parts[0]?.[0] || '?') + (parts[1]?.[0] || '')).toUpperCase()
}

/** Messages in a channel (or the whole workspace) that `uid` hasn't seen yet, not counting their own. */
export const unseenIn = (channel, uid) =>
  channel.messages.filter((m) => m.userId !== uid && !m.reads.some((r) => r.userId === uid)).length
export const unseenTotal = (ws, uid) => ws.channels.reduce((n, c) => n + unseenIn(c, uid), 0)

/** Inbox: unread private messages sent to `uid` (all, or from one person). */
export const unreadDms = (dms, uid, from, wsId) =>
  dms.filter((d) => d.to === uid && !d.readAt && (!from || d.from === from) && (!wsId || d.ws === wsId)).length

/** People shown in a workspace's Inbox: that workspace's members (not everyone you work with elsewhere). */
export const inboxPeopleIds = (ws, uid) => new Set((ws?.members || []).filter((m) => m.role !== 'client').map((m) => m.userId).filter((id) => id !== uid)) // clients use their Founders channel
/** Unread private messages from this workspace's members. */
export const unreadDmsIn = (ws, dms, uid) => { const ids = inboxPeopleIds(ws, uid); return dms.filter((d) => d.ws === ws?.id && d.to === uid && !d.readAt && ids.has(d.from)).length }
/** Private messages are per workspace: only the ones sent in this workspace. */
export const dmsIn = (ws, dms) => dms.filter((d) => d.ws === ws?.id)

/** "Last seen 5 min ago" style text for someone who's offline. */
export const lastSeenLabel = (ms) => {
  if (!ms) return 'Offline'
  const min = Math.round((Date.now() - ms) / 60000)
  if (min < 1) return 'Last seen just now'
  if (min < 60) return `Last seen ${min} min ago`
  const h = Math.round(min / 60)
  if (h < 24) return `Last seen ${h} h ago`
  const d = new Date(ms)
  return `Last seen ${d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`
}

/** 'Founder' (created the workspace), 'Co-founder' (made one by the founder), 'Client' (0024) or null for teammates. */
export const roleTag = (ws, member) =>
  member.userId === ws.ownerId ? 'Founder' : member.role === 'owner' ? 'Co-founder' : member.role === 'client' ? 'Client' : null
export const roleTagClass = (t) => (t === 'Founder' ? 'founder' : t === 'Client' ? 'client' : 'cofounder')

/** Can the signed-in user edit (and change the status of) this task? */
export const canEditTask = (ws) => can(ws, 'editAllTasks')

/** Can the signed-in user do `perm` in this workspace? */
export function can(ws, perm) {
  if (!ws) return false
  if (ws.myRole === 'owner') return true
  return !!ws.myPerms?.[perm]
}

const profileToUser = (p) => p && {
  id: p.id,
  name: p.full_name || p.username || p.email,
  username: p.username || null,
  email: p.email?.endsWith('@launchframe.invalid') ? null : p.email,
  isOwner: !!p.is_owner, // founder view: the Founder and co-founders
  isFounder: !!p.is_founder,
  lastSeen: p.last_seen_at ? new Date(p.last_seen_at).getTime() : null,
}
const PROFILE_COLS = 'id, full_name, email, username, is_owner, is_founder'

async function callMemberFn(body) {
  const { data, error } = await supabase.functions.invoke('manage-member', { body })
  if (error) {
    let msg = null
    try { msg = (await error.context.json()).error || null } catch { /* not JSON */ }
    if (!msg) msg = /Failed to send|FunctionsFetchError|not found/i.test(error.message) ? 'The teammate-login function isn’t deployed yet.' : error.message
    throw new Error(msg)
  }
  return data
}

const tsOf = (t) => (t ? new Date(t).getTime() : null)
const MSG_COLS = 'id, channel_id, user_id, body, created_at, edited_at, reply_to'
const toMessage = (m, reads = [], reactions = []) => ({ id: m.id, userId: m.user_id, text: m.body, at: tsOf(m.created_at), editedAt: tsOf(m.edited_at), replyTo: m.reply_to || null, reads, reactions })
const toTask = (t) => ({
  id: t.id, title: t.title, desc: t.description, assigneeId: t.assignee_id, status: t.status,
  priority: t.priority, start: t.start_date || '', due: t.due_date || '', createdBy: t.created_by,
  startedAt: tsOf(t.started_at), doneAt: tsOf(t.done_at),
})
const DM_COLS = 'id, workspace_id, sender_id, recipient_id, body, created_at, read_at, edited_at, reply_to'
const toDm = (r) => ({ id: r.id, ws: r.workspace_id, from: r.sender_id, to: r.recipient_id, text: r.body, at: tsOf(r.created_at), readAt: tsOf(r.read_at), editedAt: tsOf(r.edited_at), replyTo: r.reply_to || null })
/** Put `item` in `list` (replacing the one with the same id), keeping `cmp` order. */
const upsert = (list, item, cmp) => { const next = [...list.filter((x) => x.id !== item.id), item]; return cmp ? next.sort(cmp) : next }
/** Change messages in a workspace without touching the rest. */
const mapMessages = (w, fn) => w && { ...w, channels: w.channels.map((c) => { let hit = false; const messages = c.messages.map((m) => { const n = fn(m, c); if (n !== m) hit = true; return n }); return hit ? { ...c, messages } : c }) }
const byInvoiceOrder = (a, b) => (b.issueDate || '').localeCompare(a.issueDate || '') || (b.number || '').localeCompare(a.number || '')
const byName = (x, y) => x.name.localeCompare(y.name)
const bySpent = (x, y) => (y.spentOn || '').localeCompare(x.spentOn || '')

function toWorkspace(row, uid, { members, channels, messages, tasks, reads, reactions = [] }) {
  const readsByMsg = {}
  const reactsByMsg = {}
  reactions.forEach((r) => (reactsByMsg[r.message_id] ||= []).push({ userId: r.user_id, emoji: r.emoji, at: new Date(r.created_at).getTime() }))
  reads.forEach((r) => (readsByMsg[r.message_id] ||= []).push({ userId: r.user_id, at: new Date(r.seen_at).getTime() }))
  const byChannel = {}
  ;[...messages].reverse().forEach((m) => {
    ;(byChannel[m.channel_id] ||= []).push(toMessage(m, readsByMsg[m.id] || [], (reactsByMsg[m.id] || []).sort((a, b) => a.at - b.at)))
  })
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    ownerId: row.owner_id,
    myRole: members.find((m) => m.user_id === uid)?.role || null,
    myPerms: members.find((m) => m.user_id === uid)?.perms || {},
    members: members.map((m) => ({ userId: m.user_id, role: m.role, perms: m.perms || {}, status: 'active', joinedAt: m.joined_at })),
    // a client workspace (migration 0024): it has a client member and Work / Founders channels
    isClientWs: members.some((m) => m.role === 'client'),
    channels: channels.map((c) => ({ id: c.id, name: c.name, topic: c.topic, private: c.is_private, kind: c.kind || 'normal', messages: byChannel[c.id] || [] })),
    tasks: tasks.map(toTask),
  }
}

/* Clients: database rows → app objects */
const msOf = (t) => (t ? new Date(t).getTime() : null)
const toClient = (r) => ({
  id: r.id, name: r.name, company: r.company || '', email: r.email || '', phone: r.phone || '', address: r.address || '',
  gstin: r.gstin || '', notes: r.notes || '', createdAt: msOf(r.created_at),
  userId: r.user_id || null, workspaceId: r.workspace_id || null, hasLogin: !!r.user_id, // client portal (0024)
})
const toInvoice = (r) => ({
  id: r.id, number: r.number, clientId: r.client_id, billTo: r.bill_to || {}, billFrom: r.bill_from || {},
  issueDate: r.issue_date, dueDate: r.due_date, currency: r.currency,
  items: (r.items || []).map((it) => ({ description: it.description || '', qty: Number(it.qty) || 0, unitPrice: Number(it.unit_price) || 0 })),
  taxPercent: Number(r.tax_percent) || 0, discount: Number(r.discount) || 0, notes: r.notes || '',
  status: r.status, paidAt: msOf(r.paid_at), subtotal: Number(r.subtotal) || 0, tax: Number(r.tax) || 0, total: Number(r.total) || 0,
  createdBy: r.created_by, createdAt: msOf(r.created_at), updatedAt: msOf(r.updated_at),
})
const toProfile = (r) => r && ({
  name: r.name || '', email: r.email || '', phone: r.phone || '', address: r.address || '', gstin: r.gstin || '',
  logo: r.logo || null, stamp: r.stamp || null, signature: r.signature || null,
  signatureName: r.signature_name || '', signatureTitle: r.signature_title || '',
  currency: r.currency || 'INR', taxPercent: Number(r.tax_percent ?? 18), invoicePrefix: r.invoice_prefix || 'INV',
  paymentInfo: r.payment_info || '', defaultNotes: r.default_notes || '',
})

const toExpense = (r) => ({
  id: r.id, name: r.name, category: r.category, amount: Number(r.amount) || 0, currency: r.currency,
  spentOn: r.spent_on, recurring: !!r.recurring, endsOn: r.ends_on || null, notes: r.notes || '', createdAt: msOf(r.created_at),
})

const must = ({ data, error }) => {
  if (error) throw error
  return data
}

const friendly = (e) => {
  const msg = e?.message || String(e)
  if (/channels_workspace_id_name_key/.test(msg)) return 'A channel with that name already exists.'
  if (/invoices_number_key/.test(msg)) return 'That invoice number is already used. Pick another.'
  if (/business_profile_(logo|stamp|signature)_check/.test(msg)) return 'That image is too big. Try a smaller one.'
  if (/invoices_check/.test(msg)) return 'The due date can’t be before the issue date.'
  if (/Only the founders can move a task/.test(msg)) return 'Only the founders can move a task to Review or Delivered in a client workspace.'
  if (/expenses_ends_check/.test(msg)) return 'The end month can’t be before the start month.'
  if (/relation "public.expenses" does not exist|expenses.*schema cache/i.test(msg)) return 'Finance isn’t set up yet: run migration 0023_expenses.sql in Supabase.'
  if (/row-level security|permission denied/i.test(msg)) return 'You don’t have permission to do that.'
  return msg
}

const Ctx = createContext(null)

/* Live-update safety net. Realtime pushes every change instantly, but a socket can drop
 * (Wi-Fi blip, laptop asleep, phone tab in the background) and miss events meanwhile.
 * catchUp: reload when a channel REconnects (not on the first connect: we just loaded).
 * onReturn: reload when the tab becomes visible again or the network comes back. */
const catchUp = (reload) => {
  let first = true
  return (status) => {
    if (status !== 'SUBSCRIBED') return
    if (first) first = false
    else reload()
  }
}
const onReturn = (reload) => {
  // realtime keeps up while the tab is open; after a short switch away nothing was missed
  let hiddenAt = 0
  const vis = () => {
    if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); return }
    if (Date.now() - hiddenAt > 15_000) reload()
  }
  document.addEventListener('visibilitychange', vis)
  window.addEventListener('online', reload)
  return () => { document.removeEventListener('visibilitychange', vis); window.removeEventListener('online', reload) }
}

export function StoreProvider({ children }) {
  const [session, setSession] = useState(undefined) // undefined = still checking
  const [me, setMe] = useState(null)
  const [users, setUsers] = useState({})
  const [workspaces, setWorkspaces] = useState([])
  const [activeWorkspaceId, setActiveId] = useState(() => {
    try { return localStorage.getItem('hq:active') } catch { return null }
  })
  const [active, setActive] = useState(null)
  const activeStateRef = useRef(null)
  activeStateRef.current = active
  const [team, setTeam] = useState([]) // owner only: every teammate across your workspaces
  const [dms, setDms] = useState([]) // Inbox: private messages you sent or received, oldest first
  const [contacts, setContacts] = useState([]) // Inbox: everyone you can message (share a workspace) + past chats
  const [events, setEvents] = useState([]) // Schedule: events you made or were invited to
  const [meetings, setMeetings] = useState([]) // Meetings: calls you started or were added to, newest first
  const [clientInvoices, setClientInvoices] = useState([]) // a signed-in client: their own issued invoices
  const [billing, setBilling] = useState({ loaded: false, clients: [], invoices: [], profile: null, expenses: [] }) // Finance: founders only
  const [loaded, setLoaded] = useState(false)
  const [toast, setToast] = useState(null)
  const uid = session?.user?.id
  const activeRef = useRef(activeWorkspaceId)
  activeRef.current = activeWorkspaceId

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 3200)
    return () => clearTimeout(t)
  }, [toast])

  useEffect(() => {
    try { activeWorkspaceId ? localStorage.setItem('hq:active', activeWorkspaceId) : localStorage.removeItem('hq:active') } catch { /* ignore */ }
  }, [activeWorkspaceId])

  /* ---------- auth ---------- */
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data: sub } = supabase.auth.onAuthStateChange((_event, s) => setSession(s))
    return () => sub.subscription.unsubscribe()
  }, [])

  /* ---------- loaders ---------- */
  const loadWorkspaces = useCallback(async () => {
    const rows = must(await supabase
      .from('workspaces')
      .select('id, name, description, owner_id, created_at, workspace_members(count)')
      .order('created_at'))
    const list = rows.map((r) => ({ id: r.id, name: r.name, memberCount: r.workspace_members?.[0]?.count ?? 0 }))
    setWorkspaces(list)
    return list
  }, [])

  // owner: everyone who shares any of your workspaces (to add them to another one)
  const loadTeam = useCallback(async () => {
    const rows = must(await supabase.from('profiles').select(PROFILE_COLS).neq('id', uid).order('full_name'))
    setTeam(rows.map(profileToUser))
  }, [uid])

  // Inbox: only your own conversations come back (row-level security)
  const loadInbox = useCallback(async () => {
    if (!uid) return
    // last_seen_at comes with migration 0013: ask for it in the same query, without it if missing
    const people = supabase.from('profiles').select(`${PROFILE_COLS}, last_seen_at`).neq('id', uid).order('full_name')
      .then(must).catch(() => supabase.from('profiles').select(PROFILE_COLS).neq('id', uid).order('full_name').then(must))
    const [rows, peopleRows] = await Promise.all([
      supabase.from('direct_messages').select(DM_COLS).order('created_at', { ascending: false }).limit(3000).then(must),
      people,
    ])
    const list = peopleRows.map(profileToUser)
    setContacts(list)
    setUsers((u) => { const next = { ...u }; list.forEach((x) => (next[x.id] = x)); return next })
    setDms(rows.reverse().map(toDm))
  }, [uid])

  // Online/offline: a live presence channel for the green dots, plus "here"/"away" for the
  // notify function: heartbeat() every 20 s while the app is on screen, go_away() the moment
  // it's closed or switched away from, so pings go out right away.
  const [online, setOnline] = useState(() => new Set())
  useEffect(() => {
    if (!uid) { setOnline(new Set()); return }
    let token = null
    supabase.auth.getSession().then(({ data }) => { token = data.session?.access_token ?? null })
    const { data: authSub } = supabase.auth.onAuthStateChange((_e, session) => { token = session?.access_token ?? null })

    const beat = () => supabase.rpc('heartbeat').then(() => {}, () => {})
    // keepalive lets this request finish even while the page is closing
    const away = () => {
      if (!token) return
      fetch(`${SUPABASE_URL}/rest/v1/rpc/go_away`, {
        method: 'POST', keepalive: true, body: '{}',
        headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      }).catch(() => {})
    }
    const visible = () => document.visibilityState === 'visible'
    if (visible()) beat()
    const t = setInterval(() => visible() && beat(), 20_000)
    const onVis = () => (visible() ? beat() : away())
    document.addEventListener('visibilitychange', onVis)
    window.addEventListener('pagehide', away)

    const ch = supabase.channel('presence:online', { config: { presence: { key: uid } } })
    ch.on('presence', { event: 'sync' }, () => setOnline(new Set(Object.keys(ch.presenceState()))))
      .on('presence', { event: 'leave' }, ({ key }) => setUsers((u) => (u[key] ? { ...u, [key]: { ...u[key], lastSeen: Date.now() } } : u)))
      .subscribe((status) => { if (status === 'SUBSCRIBED') ch.track({ at: Date.now() }) })
    return () => {
      clearInterval(t)
      document.removeEventListener('visibilitychange', onVis)
      window.removeEventListener('pagehide', away)
      authSub.subscription.unsubscribe()
      supabase.removeChannel(ch)
    }
  }, [uid])

  // Schedule: your events and invites (row-level security returns only those)
  const loadEvents = useCallback(async () => {
    if (!uid) return
    const rows = must(await supabase.from('events')
      .select('id, created_by, title, description, location, starts_at, ends_at, all_day, color, event_guests(user_id, status)')
      .order('starts_at').limit(2000))
    setEvents(rows.map((r) => ({
      id: r.id, createdBy: r.created_by, title: r.title, description: r.description, location: r.location,
      start: new Date(r.starts_at).getTime(), end: new Date(r.ends_at).getTime(), allDay: r.all_day, color: r.color,
      guests: (r.event_guests || []).map((g) => ({ userId: g.user_id, status: g.status })),
    })))
  }, [uid])
  useEffect(() => {
    if (!uid) { setEvents([]); return }
    loadEvents().catch(() => {}) // optional until migration 0020 is applied
    let timer
    const reload = () => { clearTimeout(timer); timer = setTimeout(() => loadEvents().catch(() => {}), 150) }
    const ch = supabase.channel(`schedule:${uid}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'events' }, reload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'event_guests' }, reload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'event_guests', filter: `user_id=eq.${uid}` }, reload)
      .subscribe(catchUp(reload))
    const off = onReturn(reload)
    return () => { clearTimeout(timer); off(); supabase.removeChannel(ch) }
  }, [uid, loadEvents])

  // Meetings: calls you're part of (row-level security returns only those)
  const loadMeetings = useCallback(async () => {
    if (!uid) return
    const rows = must(await supabase.from('meetings')
      .select('id, created_by, title, kind, status, started_at, ended_at, ended_by, meeting_members(user_id, status, invited_by, invited_at, joined_at, seconds)')
      .order('started_at', { ascending: false }).limit(200))
    const ms = (t) => (t ? new Date(t).getTime() : null)
    setMeetings(rows.map((r) => ({
      id: r.id, createdBy: r.created_by, title: r.title, kind: r.kind, status: r.status,
      startedAt: ms(r.started_at), endedAt: ms(r.ended_at), endedBy: r.ended_by,
      members: (r.meeting_members || []).map((m) => ({ userId: m.user_id, status: m.status, invitedBy: m.invited_by, invitedAt: ms(m.invited_at), joinedAt: ms(m.joined_at), seconds: m.seconds || 0 })),
    })))
  }, [uid])
  useEffect(() => {
    if (!uid) { setMeetings([]); return }
    loadMeetings().catch(() => {}) // optional until migration 0021 is applied
    let timer
    const reload = () => { clearTimeout(timer); timer = setTimeout(() => loadMeetings().catch(() => {}), 120) }
    const ch = supabase.channel(`meetings:${uid}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'meetings' }, reload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'meeting_members' }, reload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'meeting_members', filter: `user_id=eq.${uid}` }, reload)
      .subscribe(catchUp(reload))
    const off = onReturn(reload)
    return () => { clearTimeout(timer); off(); supabase.removeChannel(ch) }
  }, [uid, loadMeetings])

  // Clients: clients, invoices and the business profile (founders only; row-level security returns nothing to others)
  const isFounder = !!me?.isOwner
  const loadBilling = useCallback(async () => {
    if (!uid) return
    const [clients, invoices, profile] = await Promise.all([
      supabase.from('clients').select('*').order('name').limit(2000),
      supabase.from('invoices').select('id, number, client_id, bill_to, bill_from, issue_date, due_date, currency, items, tax_percent, discount, notes, status, paid_at, subtotal, tax, total, created_by, created_at, updated_at').order('issue_date', { ascending: false }).order('number', { ascending: false }).limit(5000),
      supabase.from('business_profile').select('*').eq('id', 1).maybeSingle(),
    ].map((p) => p.then(must)))
    // expenses are optional until migration 0023 is applied
    const expenses = await supabase.from('expenses').select('*').order('spent_on', { ascending: false }).limit(5000).then(must).catch(() => null)
    setBilling({ loaded: true, clients: clients.map(toClient), invoices: invoices.map(toInvoice), profile: toProfile(profile), expenses: (expenses || []).map(toExpense), expensesReady: !!expenses })
  }, [uid])
  useEffect(() => {
    if (!uid || !isFounder) { setBilling({ loaded: false, clients: [], invoices: [], profile: null, expenses: [] }); return }
    loadBilling().catch(() => setBilling((b) => ({ ...b, loaded: true }))) // optional until migration 0022 is applied
    let timer
    const reload = () => { clearTimeout(timer); timer = setTimeout(() => loadBilling().catch(() => {}), 150) }
    // apply each change to what's on screen instead of downloading everything again
    const apply = (key, map, cmp) => (p) => {
      if (p.eventType === 'DELETE') { const id = p.old?.id; if (id) setBilling((b) => ({ ...b, [key]: b[key].filter((x) => x.id !== id) })); return }
      const item = map(p.new)
      setBilling((b) => ({ ...b, [key]: upsert(b[key], item, cmp) }))
    }
    // the profile holds the logo, stamp and signature images: fetch just that row
    const reloadProfile = () => supabase.from('business_profile').select('*').eq('id', 1).maybeSingle()
      .then(({ data }) => data && setBilling((b) => ({ ...b, profile: toProfile(data) })), () => {})
    const ch = supabase.channel(`billing:${uid}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'clients' }, apply('clients', toClient, byName))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'invoices' }, apply('invoices', toInvoice, byInvoiceOrder))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'business_profile' }, reloadProfile)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'expenses' }, apply('expenses', toExpense, bySpent))
      .subscribe(catchUp(reload))
    const off = onReturn(reload)
    return () => { clearTimeout(timer); off(); supabase.removeChannel(ch) }
  }, [uid, isFounder, loadBilling])

  // a client's own issued invoices (row-level security returns only theirs)
  const isClient = !!me?.isClient
  const loadClientInvoices = useCallback(async () => {
    const rows = must(await supabase.from('invoices').select('*').order('issue_date', { ascending: false }).limit(1000))
    setClientInvoices(rows.map(toInvoice))
  }, [])
  useEffect(() => {
    if (!uid || !isClient) { setClientInvoices([]); return }
    loadClientInvoices().catch(() => {})
    let timer
    const reload = () => { clearTimeout(timer); timer = setTimeout(() => loadClientInvoices().catch(() => {}), 200) }
    const ch = supabase.channel(`client-invoices:${uid}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'invoices' }, reload)
      .subscribe(catchUp(reload))
    const off = onReturn(reload)
    return () => { clearTimeout(timer); off(); supabase.removeChannel(ch) }
  }, [uid, isClient, loadClientInvoices])

  // Inbox live updates
  useEffect(() => {
    if (!uid) { setDms([]); setContacts([]); return }
    loadInbox().catch((e) => setToast(friendly(e)))
    let timer
    const reload = () => { clearTimeout(timer); timer = setTimeout(() => loadInbox().catch(() => {}), 150) }
    const apply = (p) => {
      if (p.eventType === 'DELETE') { const id = p.old?.id; if (id) setDms((d) => d.filter((x) => x.id !== id)); return }
      const dm = toDm(p.new)
      setDms((d) => {
        // my own message: replace the "sending" copy shown while it was on its way
        const rest = d.filter((x) => x.id !== dm.id && !(x.pending && x.from === dm.from && x.to === dm.to && x.text === dm.text))
        return [...rest, dm].sort((a, b) => a.at - b.at)
      })
    }
    const ch = supabase.channel(`inbox:${uid}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'direct_messages', filter: `recipient_id=eq.${uid}` }, apply)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'direct_messages', filter: `sender_id=eq.${uid}` }, apply)
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'direct_messages' }, apply)
      .subscribe(catchUp(reload))
    const off = onReturn(reload)
    return () => { clearTimeout(timer); off(); supabase.removeChannel(ch) }
  }, [uid, loadInbox])

  const loadActive = useCallback(async (id) => {
    if (!id || !uid) return setActive(null)
    const [ws, members, channels, messages, tasks, reads, reactions] = await Promise.all([
      supabase.from('workspaces').select('id, name, description, owner_id').eq('id', id).maybeSingle(),
      supabase.from('workspace_members').select(`user_id, role, perms, joined_at, profile:profiles(${PROFILE_COLS})`).eq('workspace_id', id).order('joined_at'),
      supabase.from('channels').select('*').eq('workspace_id', id).order('created_at'),
      supabase.from('messages').select(MSG_COLS).eq('workspace_id', id).order('created_at', { ascending: false }).limit(500),
      supabase.from('tasks').select('*').eq('workspace_id', id).order('created_at'),
      supabase.from('message_reads').select('message_id, user_id, seen_at').eq('workspace_id', id).order('seen_at', { ascending: false }).limit(10000),
      supabase.from('message_reactions').select('message_id, user_id, emoji, created_at').eq('workspace_id', id).limit(10000),
    ].map((p) => p.then(must)))
    if (activeRef.current !== id) return // user switched meanwhile
    if (!ws) { setActive(null); return }
    setUsers((u) => {
      const next = { ...u }
      members.forEach((m) => m.profile && (next[m.profile.id] = { ...profileToUser(m.profile), lastSeen: u[m.profile.id]?.lastSeen ?? null }))
      return next
    })
    setActive(toWorkspace(ws, uid, { members, channels, messages, tasks, reads, reactions }))
  }, [uid])

  // after sign-in: profile, workspace list, (owner) team list
  useEffect(() => {
    if (!uid) { setMe(null); setWorkspaces([]); setActive(null); setLoaded(false); return }
    let cancelled = false
    ;(async () => {
      try {
        const profile = must(await supabase.from('profiles').select(PROFILE_COLS).eq('id', uid).single())
        if (cancelled) return
        const user = profileToUser(profile)
        // a client login (migration 0024): only their own workspace, Work / Founders, tasks, invoices
        const { data: asClient } = await supabase.from('workspace_members').select('workspace_id').eq('user_id', uid).eq('role', 'client').limit(1)
        user.isClient = !!asClient?.length
        setMe(user)
        setUsers((u) => ({ ...u, [user.id]: user }))
        const list = await loadWorkspaces()
        if (user.isOwner) await loadTeam()
        if (!list.some((w) => w.id === activeRef.current)) setActiveId(list[0]?.id || null)
      } catch (e) {
        setToast(friendly(e))
      } finally {
        if (!cancelled) setLoaded(true)
      }
    })()
    return () => { cancelled = true }
  }, [uid, loadWorkspaces, loadTeam])

  // load + subscribe to the active workspace
  useEffect(() => {
    if (!uid || !activeWorkspaceId) { setActive(null); return }
    loadActive(activeWorkspaceId).catch((e) => setToast(friendly(e)))
    let timer
    const reload = () => {
      clearTimeout(timer)
      timer = setTimeout(() => loadActive(activeWorkspaceId).catch(() => {}), 150)
    }
    const filter = `workspace_id=eq.${activeWorkspaceId}`
    const channel = supabase.channel(`ws:${activeWorkspaceId}`)
    const wsId = activeWorkspaceId
    const edit = (fn) => setActive((w) => (w && w.id === wsId ? fn(w) : w))
    // tasks: apply at once, then re-read just the task list (who can see what can change with it)
    let taskTimer
    const reloadTasks = () => {
      clearTimeout(taskTimer)
      taskTimer = setTimeout(() => supabase.from('tasks').select('*').eq('workspace_id', wsId).order('created_at')
        .then(({ data }) => data && edit((w) => ({ ...w, tasks: data.map(toTask) })), () => {}), 400)
    }
    const handlers = {
      messages: (p) => {
        if (p.eventType === 'DELETE') { const id = p.old?.id; if (id) edit((w) => ({ ...w, channels: w.channels.map((c) => (c.messages.some((m) => m.id === id) ? { ...c, messages: c.messages.filter((m) => m.id !== id) } : c)) })); return }
        const row = p.new
        if (!activeStateRef.current?.channels.some((c) => c.id === row.channel_id)) { reload(); return } // a channel we don't have yet
        edit((w) => ({
          ...w,
          channels: w.channels.map((c) => {
            if (c.id !== row.channel_id) return c
            const old = c.messages.find((m) => m.id === row.id)
            if (old) return { ...c, messages: c.messages.map((m) => (m.id === row.id ? toMessage(row, m.reads, m.reactions) : m)) }
            // my own message: replace the "sending" copy
            const rest = c.messages.filter((m) => !(m.pending && m.userId === row.user_id && m.text === row.body))
            return { ...c, messages: [...rest, toMessage(row)].sort((a, b) => a.at - b.at) }
          }),
        }))
      },
      message_reads: (p) => {
        const r = p.eventType === 'DELETE' ? p.old : p.new
        if (!r?.message_id) return
        edit((w) => mapMessages(w, (m) => {
          if (m.id !== r.message_id) return m
          const rest = m.reads.filter((x) => x.userId !== r.user_id)
          return { ...m, reads: p.eventType === 'DELETE' ? rest : [...rest, { userId: r.user_id, at: tsOf(r.seen_at) || Date.now() }] }
        }))
      },
      message_reactions: (p) => {
        const r = p.eventType === 'DELETE' ? p.old : p.new
        if (!r?.message_id) return
        edit((w) => mapMessages(w, (m) => {
          if (m.id !== r.message_id) return m
          const rest = m.reactions.filter((x) => x.userId !== r.user_id)
          return { ...m, reactions: p.eventType === 'DELETE' ? rest : [...rest, { userId: r.user_id, emoji: r.emoji, at: tsOf(r.created_at) || Date.now() }].sort((a, b) => a.at - b.at) }
        }))
      },
      tasks: (p) => {
        if (p.eventType === 'DELETE') { const id = p.old?.id; if (id) edit((w) => ({ ...w, tasks: w.tasks.filter((t) => t.id !== id) })) }
        else { const t = toTask(p.new); edit((w) => ({ ...w, tasks: w.tasks.some((x) => x.id === t.id) ? w.tasks.map((x) => (x.id === t.id ? t : x)) : [...w.tasks, t] })) }
        reloadTasks()
      },
    }
    ;['messages', 'message_reads', 'message_reactions', 'tasks', 'channels', 'workspace_members'].forEach((table) =>
      channel.on('postgres_changes', { event: '*', schema: 'public', table, filter }, handlers[table] || reload)
    )
    channel.on('postgres_changes', { event: '*', schema: 'public', table: 'workspaces', filter: `id=eq.${activeWorkspaceId}` }, () => {
      reload()
      loadWorkspaces().catch(() => {})
    })
    channel.subscribe(catchUp(reload))
    const off = onReturn(reload)
    return () => { clearTimeout(timer); clearTimeout(taskTimer); off(); supabase.removeChannel(channel) }
  }, [uid, activeWorkspaceId, loadActive, loadWorkspaces])

  /* ---------- actions ---------- */
  const perform = async (a) => {
    const wsId = a.wsId
    const refresh = () => loadActive(wsId || activeRef.current)
    switch (a.type) {
      case 'selectWorkspace':
        if (a.id === activeRef.current) return true // already open: don't blank it out
        setActive(null)
        setActiveId(a.id)
        return true

      case 'createWorkspace': {
        const id = must(await supabase.rpc('create_workspace', { p_name: a.name, p_description: a.description || '' }))
        await loadWorkspaces()
        setActive(null)
        setActiveId(id)
        return id
      }

      case 'updateWorkspace':
        must(await supabase.from('workspaces').update(a.patch).eq('id', wsId))
        await Promise.all([refresh(), loadWorkspaces()])
        return true

      case 'deleteWorkspace': {
        must(await supabase.from('workspaces').delete().eq('id', wsId))
        const list = await loadWorkspaces()
        setActive(null)
        setActiveId(list[0]?.id || null)
        return true
      }

      case 'createMember': {
        const r = await callMemberFn({ action: 'create', workspaceId: wsId, email: a.email, password: a.password, fullName: a.fullName, perms: a.perms })
        await Promise.all([refresh(), loadWorkspaces(), loadTeam()])
        return r
      }

      case 'addMember':
        await callMemberFn({ action: 'add', workspaceId: wsId, userId: a.userId, perms: a.perms })
        await Promise.all([refresh(), loadWorkspaces()])
        return true

      case 'setPassword':
        await callMemberFn({ action: 'password', userId: a.userId, password: a.password })
        return true

      case 'setPerms':
        must(await supabase.from('workspace_members').update({ perms: a.perms }).eq('workspace_id', wsId).eq('user_id', a.userId))
        await refresh()
        return true

      case 'setOwner':
        must(await supabase.rpc('set_member_owner', { p_ws: wsId, p_user: a.userId, p_owner: a.owner }))
        await refresh()
        return true

      case 'removeMember':
        if (a.userId !== uid) await callMemberFn({ action: 'remove', workspaceId: wsId, userId: a.userId })
        else must(await supabase.from('workspace_members').delete().eq('workspace_id', wsId).eq('user_id', a.userId))
        if (me?.isOwner) await loadTeam()
        if (a.userId === uid) {
          const list = await loadWorkspaces()
          setActive(null)
          setActiveId(list[0]?.id || null)
        } else {
          await Promise.all([refresh(), loadWorkspaces()])
        }
        return true

      case 'createChannel': {
        const row = must(await supabase.from('channels')
          .insert({ workspace_id: wsId, name: a.name, topic: a.topic || '', is_private: !!a.private, created_by: uid })
          .select('id').single())
        await refresh()
        return row.id
      }

      case 'deleteChannel':
        must(await supabase.from('channels').delete().eq('id', a.channelId))
        await refresh()
        return true

      case 'postMessage': {
        // show it straight away; swap in the saved copy when the server answers
        const tmp = { id: `tmp-${Date.now()}-${Math.random().toString(36).slice(2)}`, userId: uid, text: a.text, at: Date.now(), editedAt: null, replyTo: a.replyTo || null, reads: [], reactions: [], pending: true }
        const put = (fn) => setActive((w) => w && { ...w, channels: w.channels.map((c) => (c.id === a.channelId ? { ...c, messages: fn(c.messages) } : c)) })
        put((list) => [...list, tmp])
        const { data: row, error } = await supabase.from('messages').insert({ workspace_id: wsId, channel_id: a.channelId, user_id: uid, body: a.text, reply_to: a.replyTo || null }).select(MSG_COLS).single()
        if (error) { put((list) => list.filter((m) => m.id !== tmp.id)); throw error }
        put((list) => (list.some((m) => m.id === row.id) ? list.filter((m) => m.id !== tmp.id) : list.map((m) => (m.id === tmp.id ? toMessage(row) : m))))
        return true
      }

      case 'react': {
        // optimistic: show the change straight away, then confirm with the server
        const me = uid
        setActive((w) => w && {
          ...w,
          channels: w.channels.map((c) => ({
            ...c,
            messages: c.messages.map((m) => {
              if (m.id !== a.messageId) return m
              const cur = m.reactions.find((r) => r.userId === me)
              const rest = m.reactions.filter((r) => r.userId !== me)
              return { ...m, reactions: cur?.emoji === a.emoji ? rest : [...rest, { userId: me, emoji: a.emoji, at: Date.now() }] }
            }),
          })),
        })
        const { error } = await supabase.rpc('react_to_message', { p_message: a.messageId, p_emoji: a.emoji })
        if (error) { await refresh(); throw error } // undo
        return true
      }

      case 'markRead': {
        const { data: n, error } = await supabase.rpc('mark_channel_read', { p_channel: a.channelId })
        if (error) return null // quiet: read receipts are best-effort
        if (n > 0) {
          const now = Date.now()
          setActive((w) => w && { ...w, channels: w.channels.map((c) => (c.id !== a.channelId ? c : {
            ...c, messages: c.messages.map((m) => (m.userId === uid || m.pending || m.reads.some((r) => r.userId === uid) ? m : { ...m, reads: [...m.reads, { userId: uid, at: now }] })),
          })) })
        }
        return n
      }

      case 'renameChannel': {
        const { data, error } = await supabase.rpc('rename_channel', { p_channel: a.channelId, p_name: a.name })
        if (error) throw error
        await refresh()
        return data
      }

      case 'deleteMessage': {
        const rows = must(await supabase.from('messages').delete().eq('id', a.messageId).select('id'))
        if (!rows?.length) throw new Error('You can only delete your own messages, within 5 hours of sending.')
        setActive((w) => w && { ...w, channels: w.channels.map((c) => ({ ...c, messages: c.messages.filter((m) => m.id !== a.messageId) })) })
        return true
      }

      case 'editMessage': {
        // optimistic, then the server checks it's yours and under 15 minutes old
        setActive((w) => w && { ...w, channels: w.channels.map((c) => ({ ...c, messages: c.messages.map((m) => (m.id === a.messageId ? { ...m, text: a.text.trim(), editedAt: Date.now() } : m)) })) })
        const { error } = await supabase.rpc('edit_message', { p_id: a.messageId, p_body: a.text })
        if (error) { await refresh(); throw error } // undo
        return true
      }

      case 'saveTask': {
        const t = a.task
        const row = {
          title: t.title, description: t.desc || '', assignee_id: t.assigneeId || null, status: t.status,
          priority: t.priority, start_date: t.start || null, due_date: t.due || null,
        }
        const setTasks = (fn) => setActive((w) => w && { ...w, tasks: fn(w.tasks) })
        if (t.id) {
          // edits show at once; undone if the server says no
          const before = activeStateRef.current?.tasks.find((x) => x.id === t.id)
          if (before) setTasks((list) => list.map((x) => (x.id === t.id ? { ...x, ...t } : x)))
          const { data, error } = await supabase.from('tasks').update(row).eq('id', t.id).select('*')
          if (error || !data?.length) {
            if (before) setTasks((list) => list.map((x) => (x.id === t.id ? before : x)))
            throw error || new Error('You don’t have permission to edit this task.')
          }
          setTasks((list) => list.map((x) => (x.id === t.id ? toTask(data[0]) : x)))
        } else {
          const saved = must(await supabase.from('tasks').insert({ ...row, workspace_id: wsId, created_by: uid }).select('*').single())
          setTasks((list) => (list.some((x) => x.id === saved.id) ? list : [...list, toTask(saved)]))
        }
        return true
      }

      case 'moveTask':
        // optimistic so drag-and-drop feels instant
        setActive((w) => w && { ...w, tasks: w.tasks.map((t) => (t.id === a.taskId ? { ...t, status: a.status } : t)) })
        {
          const { data, error } = await supabase.from('tasks').update({ status: a.status }).eq('id', a.taskId).select('id')
          if (error || !data?.length) { await refresh(); throw error || new Error('You don’t have permission to change task status.') } // undo
        }
        return true

      case 'startTask':
        // optimistic: the assignee sees it move to In progress straight away
        setActive((w) => w && { ...w, tasks: w.tasks.map((t) => (t.id === a.taskId ? { ...t, status: 'doing', startedAt: Date.now() } : t)) })
        {
          const { error } = await supabase.rpc('start_task', { p_task: a.taskId })
          if (error) { await refresh(); throw error } // undo
        }
        return true

      case 'deleteTask': {
        setActive((w) => w && { ...w, tasks: w.tasks.filter((t) => t.id !== a.taskId) })
        const { error } = await supabase.from('tasks').delete().eq('id', a.taskId)
        if (error) { await refresh(); throw error } // undo
        return true
      }

      case 'sendDm': {
        // show it straight away; swap in the saved copy when the server answers
        const tmp = { id: `tmp-${Date.now()}-${Math.random().toString(36).slice(2)}`, ws: a.wsId, from: uid, to: a.to, text: a.text, at: Date.now(), readAt: null, editedAt: null, replyTo: a.replyTo || null, pending: true }
        setDms((d) => [...d, tmp])
        const { data: row, error } = await supabase.from('direct_messages').insert({ workspace_id: a.wsId, sender_id: uid, recipient_id: a.to, body: a.text, reply_to: a.replyTo || null }).select(DM_COLS).single()
        if (error) { setDms((d) => d.filter((x) => x.id !== tmp.id)); throw error }
        setDms((d) => (d.some((x) => x.id === row.id) ? d.filter((x) => x.id !== tmp.id) : d.map((x) => (x.id === tmp.id ? toDm(row) : x))))
        return true
      }

      case 'editDm': {
        const before = dms.find((x) => x.id === a.id)
        setDms((d) => d.map((x) => (x.id === a.id ? { ...x, text: a.text.trim(), editedAt: Date.now() } : x)))
        const { error } = await supabase.rpc('edit_dm', { p_id: a.id, p_body: a.text })
        if (error) {
          if (before) setDms((d) => d.map((x) => (x.id === a.id ? before : x))) // undo
          throw error
        }
        return true
      }

      case 'deleteDm': {
        const rows = must(await supabase.from('direct_messages').delete().eq('id', a.id).select('id'))
        if (!rows?.length) throw new Error('You can only delete your own messages, within 5 hours of sending.')
        setDms((d) => d.filter((x) => x.id !== a.id))
        return true
      }

      case 'saveEvent': {
        const e = a.event
        const row = {
          title: e.title.trim(), description: e.description || '', location: e.location || '',
          starts_at: new Date(e.start).toISOString(), ends_at: new Date(e.end).toISOString(),
          all_day: !!e.allDay, color: e.color || 'blue',
          tz: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata',
        }
        let id = e.id
        if (id) must(await supabase.from('events').update(row).eq('id', id))
        else id = must(await supabase.from('events').insert({ ...row, created_by: uid }).select('id').single()).id
        // guest list: add the new ones, remove the dropped ones
        const before = new Set(e.id ? (events.find((x) => x.id === e.id)?.guests || []).map((g) => g.userId) : [])
        const after = new Set(e.guestIds || [])
        const add = [...after].filter((x) => !before.has(x))
        const drop = [...before].filter((x) => !after.has(x))
        if (add.length) must(await supabase.from('event_guests').insert(add.map((user_id) => ({ event_id: id, user_id }))))
        if (drop.length) must(await supabase.from('event_guests').delete().eq('event_id', id).in('user_id', drop))
        await loadEvents()
        if (add.length) {
          const names = add.map((x) => (users[x]?.name || contacts.find((c) => c.id === x)?.name || 'someone').split(' ')[0])
          setToast(`Saved · invite sent to ${names.length > 3 ? `${names.slice(0, 3).join(', ')} +${names.length - 3}` : names.join(', ').replace(/, ([^,]*)$/, ' and $1')}`)
        }
        return id
      }

      case 'deleteEvent':
        must(await supabase.from('events').delete().eq('id', a.id))
        setEvents((list) => list.filter((x) => x.id !== a.id))
        return true

      case 'rsvp': {
        setEvents((list) => list.map((x) => (x.id === a.id ? { ...x, guests: x.guests.map((g) => (g.userId === uid ? { ...g, status: a.status } : g)) } : x)))
        const { error } = await supabase.rpc('set_rsvp', { p_event: a.id, p_status: a.status })
        if (error) { await loadEvents(); throw error }
        return true
      }

      case 'startMeeting': {
        const id = must(await supabase.rpc('start_meeting', { p_title: a.title, p_kind: a.kind, p_members: a.memberIds }))
        await loadMeetings()
        return id
      }

      case 'addMeetingMembers': {
        const n = must(await supabase.rpc('add_meeting_members', { p_meeting: a.id, p_members: a.memberIds }))
        await loadMeetings()
        return n
      }

      case 'meetingStatus': // joined | declined | left (your own)
        setMeetings((list) => list.map((m) => (m.id === a.id ? { ...m, members: m.members.map((x) => (x.userId === uid ? { ...x, status: a.status } : x)) } : m)))
        try {
          must(await supabase.rpc('set_meeting_status', { p_meeting: a.id, p_status: a.status }))
        } finally {
          await loadMeetings()
        }
        return true

      case 'endMeeting':
        must(await supabase.rpc('end_meeting', { p_meeting: a.id }))
        await loadMeetings()
        return true

      /* ---------- Clients: clients, invoices, business profile ---------- */
      case 'saveClient': {
        const c = a.client
        const row = { name: (c.name || '').trim(), company: c.company || '', email: c.email || '', phone: c.phone || '', address: c.address || '', gstin: c.gstin || '', notes: c.notes || '' }
        const saved = c.id
          ? must(await supabase.from('clients').update(row).eq('id', c.id).select('*').single())
          : must(await supabase.from('clients').insert(row).select('*').single())
        const client = toClient(saved)
        setBilling((b) => ({ ...b, clients: upsert(b.clients, client, byName) }))
        return client
      }

      case 'deleteClient':
        must(await supabase.from('clients').delete().eq('id', a.id))
        setBilling((b) => ({ ...b, clients: b.clients.filter((x) => x.id !== a.id), invoices: b.invoices.map((i) => (i.clientId === a.id ? { ...i, clientId: null } : i)) }))
        return true

      /* ---------- Finance: expenses ---------- */
      case 'saveExpense': {
        const e = a.expense
        const row = {
          name: (e.name || '').trim(), category: e.category || 'other', amount: Math.max(0, Number(e.amount) || 0),
          currency: e.currency || 'INR', spent_on: e.spentOn, recurring: !!e.recurring,
          ends_on: e.recurring && e.endsOn ? e.endsOn : null, notes: e.notes || '',
        }
        const saved = e.id
          ? must(await supabase.from('expenses').update(row).eq('id', e.id).select('*').single())
          : must(await supabase.from('expenses').insert(row).select('*').single())
        const exp = toExpense(saved)
        setBilling((b) => ({ ...b, expenses: upsert(b.expenses, exp, bySpent) }))
        return exp
      }

      case 'deleteExpense':
        must(await supabase.from('expenses').delete().eq('id', a.id))
        setBilling((b) => ({ ...b, expenses: b.expenses.filter((x) => x.id !== a.id) }))
        return true

      /* ---------- Clients: logins and the client portal (0024) ---------- */
      case 'createClient': {
        const r = await callMemberFn({ action: 'createClient', client: a.client, email: a.email, password: a.password, clientId: a.clientId || null })
        const client = toClient(r.client)
        setBilling((b) => ({ ...b, clients: upsert(b.clients, client, byName) }))
        await loadWorkspaces()
        return { client, workspaceId: r.workspaceId, email: r.email }
      }

      case 'clientPassword':
        await callMemberFn({ action: 'clientPassword', clientId: a.clientId, password: a.password })
        return true

      case 'removeClientLogin':
        await callMemberFn({ action: 'removeClientLogin', clientId: a.clientId })
        setBilling((b) => ({ ...b, clients: b.clients.map((c) => (c.id === a.clientId ? { ...c, userId: null, hasLogin: false } : c)) }))
        if (activeRef.current) await refresh().catch(() => {})
        return true

      case 'removeClient': {
        const c = billing.clients.find((x) => x.id === a.clientId)
        await callMemberFn({ action: 'removeClient', clientId: a.clientId, deleteWorkspace: a.deleteWorkspace !== false })
        setBilling((b) => ({ ...b, clients: b.clients.filter((x) => x.id !== a.clientId), invoices: b.invoices.map((i) => (i.clientId === a.clientId ? { ...i, clientId: null } : i)) }))
        const list = await loadWorkspaces()
        if (c?.workspaceId && a.deleteWorkspace !== false && activeRef.current === c.workspaceId) { setActive(null); setActiveId(list[0]?.id || null) }
        return true
      }

      case 'reviewTask': {
        // the client approves (→ Delivered) or asks for revisions (→ In progress, note posted in Work)
        const status = a.approve ? 'done' : 'doing'
        const before = activeStateRef.current?.tasks.find((t) => t.id === a.taskId)
        setActive((w) => w && { ...w, tasks: w.tasks.map((t) => (t.id === a.taskId ? { ...t, status, doneAt: a.approve ? Date.now() : null } : t)) })
        const { error } = await supabase.rpc('client_review_task', { p_task: a.taskId, p_approve: !!a.approve, p_note: a.note || '' })
        if (error) { if (before) setActive((w) => w && { ...w, tasks: w.tasks.map((t) => (t.id === a.taskId ? before : t)) }); throw error }
        return status
      }

      case 'nextInvoiceNumber':
        return must(await supabase.rpc('next_invoice_number'))

      case 'saveInvoice': {
        // a.invoice: the editor's draft. a.saveClient: also save "Bill to" as a new client.
        const v = a.invoice
        let clientId = v.clientId || null
        if (!clientId && a.saveClient && v.billTo?.name?.trim()) {
          const c = await perform({ type: 'saveClient', client: v.billTo })
          clientId = c.id
        }
        const row = {
          number: v.number.trim(), client_id: clientId, bill_to: v.billTo || {}, bill_from: v.billFrom || {},
          issue_date: v.issueDate, due_date: v.dueDate || null, currency: v.currency || 'INR',
          items: (v.items || []).filter((it) => it.description?.trim() || Number(it.unitPrice) > 0)
            .map((it) => ({ description: (it.description || '').trim(), qty: Number(it.qty) || 0, unit_price: Number(it.unitPrice) || 0 })),
          tax_percent: Number(v.taxPercent) || 0, discount: Number(v.discount) || 0, notes: v.notes || '', status: v.status || 'draft',
        }
        const saved = v.id
          ? must(await supabase.from('invoices').update(row).eq('id', v.id).select('*').single())
          : must(await supabase.from('invoices').insert(row).select('*').single())
        const inv = toInvoice(saved)
        setBilling((b) => ({ ...b, invoices: upsert(b.invoices, inv, byInvoiceOrder) }))
        return inv
      }

      case 'setInvoiceStatus': {
        setBilling((b) => ({ ...b, invoices: b.invoices.map((i) => (i.id === a.id ? { ...i, status: a.status, paidAt: a.status === 'paid' ? Date.now() : null } : i)) }))
        const { data, error } = await supabase.from('invoices').update({ status: a.status }).eq('id', a.id).select('*')
        if (error || !data?.length) { await loadBilling().catch(() => {}); throw error || new Error('You don’t have permission to do that.') } // undo
        setBilling((b) => ({ ...b, invoices: upsert(b.invoices, toInvoice(data[0]), byInvoiceOrder) }))
        return true
      }

      case 'deleteInvoice':
        must(await supabase.from('invoices').delete().eq('id', a.id))
        setBilling((b) => ({ ...b, invoices: b.invoices.filter((x) => x.id !== a.id) }))
        return true

      case 'saveProfile': {
        const p = a.profile
        const row = {
          name: p.name || '', email: p.email || '', phone: p.phone || '', address: p.address || '', gstin: p.gstin || '',
          logo: p.logo || null, stamp: p.stamp || null, signature: p.signature || null,
          signature_name: p.signatureName || '', signature_title: p.signatureTitle || '',
          currency: p.currency || 'INR', tax_percent: Number(p.taxPercent) || 0, invoice_prefix: (p.invoicePrefix || 'INV').trim(),
          payment_info: p.paymentInfo || '', default_notes: p.defaultNotes || '',
        }
        const saved = must(await supabase.from('business_profile').update(row).eq('id', 1).select('*').single())
        setBilling((b) => ({ ...b, profile: toProfile(saved) }))
        return true
      }

      case 'aiInvoice': {
        const { data, error } = await supabase.functions.invoke('ai-invoice', { body: { prompt: a.prompt } })
        if (error) {
          // the function answers with { error } for quota, key and wording problems
          let msg = null
          try { msg = (await error.context?.json?.())?.error } catch { /* ignore */ }
          if (!msg && /Failed to send|fetch/i.test(error.message)) msg = 'The AI function isn’t reachable. Is it deployed?'
          throw new Error(msg || error.message)
        }
        if (data?.error) throw new Error(data.error)
        return data.draft
      }

      case 'markDmRead': {
        const { data: n, error } = await supabase.rpc('mark_dm_read', { p_other: a.from, p_ws: a.wsId })
        if (error) return null // best-effort
        if (n > 0) setDms((d) => d.map((x) => (x.from === a.from && x.ws === a.wsId && x.to === uid && !x.readAt ? { ...x, readAt: Date.now() } : x)))
        return n
      }

      case 'signOut':
        await disablePush() // the next person on this device must not get your pings
        await supabase.rpc('go_away').then(() => {}, () => {})
        await supabase.auth.signOut()
        setActiveId(null)
        return true

      default:
        throw new Error(`Unknown action ${a.type}`)
    }
  }

  // one dispatch for the app's lifetime, and a context value that only changes when the data does,
  // so pages don't re-render for unrelated things (a toast, a timer)
  const performRef = useRef(perform)
  performRef.current = perform
  const dispatch = useCallback(async (a) => {
    try {
      return await performRef.current(a)
    } catch (e) {
      setToast(friendly(e))
      return null
    }
  }, [])

  const state = useMemo(() => ({ session, me, users, workspaces, activeWorkspaceId, team, loaded, dms, contacts, events, meetings, billing, clientInvoices }),
    [session, me, users, workspaces, activeWorkspaceId, team, loaded, dms, contacts, events, meetings, billing, clientInvoices])
  const value = useMemo(() => ({ state, dispatch, active, say: setToast, online }), [state, dispatch, active, online])
  return (
    <Ctx.Provider value={value}>
      {children}
      {toast && <div className="toast" role="status">{toast}</div>}
    </Ctx.Provider>
  )
}

export const useStore = () => useContext(Ctx)
export const useWorkspace = () => useContext(Ctx).active
