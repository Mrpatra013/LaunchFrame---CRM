import { Suspense, lazy, useEffect, useState } from 'react'
import { can, unreadDmsIn, unseenIn, unseenTotal, useStore, useWorkspace } from './store.jsx'
import Login from './components/Login.jsx'
import { Avatar, CAN_AUTOFOCUS, Modal } from './components/ui.jsx'
import { IconArrowRight, IconBell, IconCalendar, IconFileText, IconLock, IconLogOut, IconMenu, IconPlus, IconTrend, IconUsers, IconVideo, IconX } from './components/Icons.jsx'
import { statusOf } from './lib/invoice.js'
import Meetings, { CallLayer } from './components/Meetings.jsx'
import PushSettings from './components/PushSettings.jsx'
import Overview from './components/Overview.jsx'
// pages opened less often load on first use (and are fetched quietly once the app is idle)
const pages = {
  Clients: () => import('./components/Clients.jsx'),
  Finance: () => import('./components/Finance.jsx'),
  Schedule: () => import('./components/Schedule.jsx'),
  Members: () => import('./components/Members.jsx'),
  Timeline: () => import('./components/Timeline.jsx'),
  Settings: () => import('./components/Settings.jsx'),
  ClientsPage: () => import('./components/ClientsPage.jsx'),
  CredentialsPage: () => import('./components/CredentialsPage.jsx'),
  Deliverables: () => import('./components/Deliverables.jsx'),
  ClientInvoices: () => import('./components/ClientInvoices.jsx'),
}
const ClientsPage = lazy(pages.ClientsPage)
const CredentialsPage = lazy(pages.CredentialsPage)
const Deliverables = lazy(pages.Deliverables)
const ClientInvoices = lazy(pages.ClientInvoices)
const Clients = lazy(pages.Clients)
const Finance = lazy(pages.Finance)
const Schedule = lazy(pages.Schedule)
const Members = lazy(pages.Members)
const Timeline = lazy(pages.Timeline)
const Settings = lazy(pages.Settings)
const prefetchPages = () => {
  const go = () => Object.values(pages).forEach((load) => load().catch(() => {}))
  if ('requestIdleCallback' in window) requestIdleCallback(go, { timeout: 4000 })
  else setTimeout(go, 2000)
}
import Channels from './components/Channels.jsx'
import Inbox from './components/Inbox.jsx'
import Tasks from './components/Tasks.jsx'

const openTasks = (w) => w.tasks.filter((t) => t.status !== 'done').length
const TABS = [
  { key: 'overview', label: 'Overview' },
  { key: 'channels', label: 'Channels', count: (w) => w.channels.length },
  { key: 'inbox', label: 'Inbox' },
  { key: 'tasks', label: 'Tasks', count: openTasks },
  { key: 'deliverables', label: 'Deliverables', clientWs: true },
  { key: 'invoices', label: 'Invoices', clientWs: true, ownerOnly: true },
  { key: 'timeline', label: 'Timeline' },
  { key: 'members', label: 'Members', count: (w) => w.members.length },
  { key: 'settings', label: 'Settings', ownerOnly: true },
]
// what a signed-in client sees in their workspace (migration 0024)
const CLIENT_TABS = [
  { key: 'work', label: 'Work', kind: 'work' },
  { key: 'founders', label: 'Founders', kind: 'founders' },
  { key: 'tasks', label: 'Tasks', count: openTasks },
  { key: 'deliverables', label: 'Deliverables' },
  { key: 'invoices', label: 'Invoices' },
]
const unseenKind = (w, kind, uid) => { const c = w.channels.find((x) => x.kind === kind); return c ? unseenIn(c, uid) : 0 }

export default function App() {
  const { state } = useStore()
  if (state.session === undefined) return <Splash />
  if (!state.session) return <Login />
  if (!state.loaded) return <Splash />
  return <Shell />
}

function Splash() {
  return <div className="zero"><div className="ws-title" style={{ opacity: .9 }}>Loading…</div></div>
}

function Shell() {
  const { state, dispatch } = useStore()
  const ws = useWorkspace()
  const [tab, setTab] = useState('overview')
  const [creating, setCreating] = useState(false)
  const [railOpen, setRailOpen] = useState(false)
  const [pushOpen, setPushOpen] = useState(false)
  // left menu: Finance (founders), the Schedule calendar, Meetings, or a workspace
  const [section, setSection] = useState(() => { try { return localStorage.getItem('hq:section') || 'workspace' } catch { return 'workspace' } })
  const [billTab, setBillTab] = useState('overview')
  const founder = !!state.me?.isOwner
  const isClient = !!state.me?.isClient // a client login: their workspace only
  const [newInvoiceFor, setNewInvoiceFor] = useState(null) // Clients page → "New invoice"
  const shown = isClient ? 'workspace' : ['clients', 'clientsPage', 'credentials'].includes(section) && !founder ? 'workspace' : section
  useEffect(() => { try { localStorage.setItem('hq:section', section) } catch { /* ignore */ } }, [section])
  // the call you're in (Meetings), and whether it's minimised to a small bar
  const [callId, setCallId] = useState(null)
  const [callMin, setCallMin] = useState(false)
  const joinMeeting = async (id, alreadyIn = false) => {
    if (callId === id) { setCallMin(false); return }
    if (callId) await dispatch({ type: 'meetingStatus', id: callId, status: 'left' })
    if (alreadyIn || await dispatch({ type: 'meetingStatus', id, status: 'joined' })) { setCallId(id); setCallMin(false) }
  }
  // a tapped notification: invites/reminders open Schedule (#schedule), calls open Meetings (#meeting=…)
  useEffect(() => {
    const open = (url) => {
      const hash = String(url || '').split('#')[1] || ''
      if (hash === 'schedule') setSection('schedule')
      else if (hash.startsWith('meeting=')) setSection('meetings')
      else return
      if (window.location.hash) history.replaceState(null, '', window.location.pathname + window.location.search)
    }
    open(window.location.href)
    const onMsg = (e) => e.data?.type === 'open' && open(e.data.url)
    navigator.serviceWorker?.addEventListener('message', onMsg)
    return () => navigator.serviceWorker?.removeEventListener('message', onMsg)
  }, [])
  const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0)
  const todayCount = state.events.filter((e) => e.start < dayStart.getTime() + 86400000 && e.end > dayStart.getTime()
    && (e.createdBy === state.me?.id || e.guests.some((g) => g.userId === state.me?.id && g.status !== 'no'))).length
  const liveCount = state.meetings.filter((m) => m.status === 'live').length
  const overdueCount = state.billing.invoices.filter((i) => statusOf(i) === 'overdue').length
  const openClients = (t) => { setSection('clients'); setBillTab(t); setRailOpen(false) }

  useEffect(() => setRailOpen(false), [state.activeWorkspaceId])
  useEffect(() => { if (state.me) prefetchPages() }, [!!state.me])
  // Escape closes the sidebar on small screens
  useEffect(() => {
    if (!railOpen) return
    const onKey = (e) => e.key === 'Escape' && setRailOpen(false)
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [railOpen])

  const tabs = ws?.myRole === 'client'
    ? CLIENT_TABS
    : TABS.filter((t) => (!t.ownerOnly || ws?.myRole === 'owner') && (!t.clientWs || ws?.isClientWs))
  const go = (t) => setTab(t)
  // a tab that doesn't exist here (e.g. after switching workspace) falls back to the first one
  const tabKey = tabs.some((t) => t.key === tab) ? tab : tabs[0]?.key
  const clientWsIds = new Set(state.billing.clients.map((c) => c.workspaceId).filter(Boolean))
  const openWorkspace = (id) => { dispatch({ type: 'selectWorkspace', id }); setSection('workspace'); setTab('overview'); setRailOpen(false) }
  const myRole = ws?.myRole

  return (
    <div className="shell">
      {railOpen && <div className="rail-scrim" onClick={() => setRailOpen(false)} aria-hidden="true" />}
      <aside className={`rail ${railOpen ? 'open' : ''}`}>
        <div className="rail-top">
          <div className="brand">
            LaunchFrame CRM
            <small>{isClient ? 'Client portal' : state.me?.isFounder ? 'Founder dashboard' : state.me?.isOwner ? 'Co-founder dashboard' : 'Team dashboard'}</small>
          </div>
          <button className="rail-close" onClick={() => setRailOpen(false)} aria-label="Close sidebar" title="Close"><IconX size={18} /></button>
        </div>

        {/* everything between the header and your profile scrolls; those two stay put */}
        <nav className="rail-body" aria-label="Sections">

        {founder && (
          <>
            <div className="eyebrow">Clients</div>
            <div className="ws-list rail-sched">
              <button className={`ws-item ${shown === 'clientsPage' ? 'active' : ''}`} onClick={() => { setSection('clientsPage'); setRailOpen(false) }}>
                <span className="ws-mark"><IconUsers size={15} /></span>
                <span className="name">Clients</span>
                {state.billing.clients.length > 0 && <span className="count">{state.billing.clients.length}</span>}
              </button>
            </div>
            <div className="eyebrow">Credentials</div>
            <div className="ws-list rail-sched">
              <button className={`ws-item ${shown === 'credentials' ? 'active' : ''}`} onClick={() => { setSection('credentials'); setRailOpen(false) }}>
                <span className="ws-mark"><IconLock size={15} /></span>
                <span className="name">Credentials</span>
              </button>
            </div>
            <div className="eyebrow">Finance</div>
            <div className="ws-list rail-sched">
              <button className={`ws-item ${shown === 'clients' && billTab !== 'tracker' ? 'active' : ''}`} onClick={() => openClients('overview')}>
                <span className="ws-mark"><IconFileText size={15} /></span>
                <span className="name">Invoices</span>
                {overdueCount > 0 && <span className="count rail-late" title="Unpaid invoices past their due date">{overdueCount} overdue</span>}
              </button>
              <button className={`ws-item ${shown === 'clients' && billTab === 'tracker' ? 'active' : ''}`} onClick={() => openClients('tracker')}>
                <span className="ws-mark"><IconTrend size={15} /></span>
                <span className="name">Tracker</span>
              </button>
            </div>
          </>
        )}

        {!isClient && <><div className="eyebrow">Plan</div>
        <div className="ws-list rail-sched">
          <button className={`ws-item ${shown === 'schedule' ? 'active' : ''}`} onClick={() => { setSection('schedule'); setRailOpen(false) }}>
            <span className="ws-mark"><IconCalendar size={15} /></span>
            <span className="name">Schedule</span>
            {todayCount > 0 && <span className="count" title="Events today">{todayCount} today</span>}
          </button>
          <button className={`ws-item ${shown === 'meetings' ? 'active' : ''}`} onClick={() => { setSection('meetings'); setRailOpen(false) }}>
            <span className="ws-mark"><IconVideo size={15} /></span>
            <span className="name">Meetings</span>
            {liveCount > 0 && <span className="count live-dot rail-live" title="Calls happening now">{liveCount} live</span>}
          </button>
        </div></>}

        <div className="eyebrow">{isClient ? 'Your workspace' : 'Workspaces'}</div>
        <div className="ws-list">
          {state.workspaces.map((w) => (
            <button
              key={w.id}
              className={`ws-item ${shown === 'workspace' && w.id === state.activeWorkspaceId ? 'active' : ''}`}
              onClick={() => openWorkspace(w.id)}
            >
              <span className="ws-mark">{w.name[0]?.toUpperCase()}</span>
              <span className="name">{w.name}</span>
              {clientWsIds.has(w.id) && <span className="ws-client-tag" title="Client workspace">Client</span>}
              {!isClient && <span className="count">{w.memberCount}</span>}
            </button>
          ))}
          {state.me?.isOwner && <button className="rail-new" onClick={() => setCreating(true)}><IconPlus size={15} />New workspace</button>}
        </div>
        </nav>

        <div className="rail-foot">
          <Avatar user={state.me} />
          <div className="who">
            <b>{state.me?.name}</b>
            <span>{isClient ? 'Client' : state.me?.isFounder ? 'Founder' : state.me?.isOwner || ws?.myRole === 'owner' ? 'Co-founder' : 'Teammate'}</span>
          </div>
          <button className="icon-btn" title="Phone notifications" aria-label="Phone notifications" onClick={() => setPushOpen(true)}><IconBell size={16} /></button>
          <button className="icon-btn" title="Sign out" aria-label="Sign out" onClick={() => dispatch({ type: 'signOut' })}><IconLogOut size={16} /></button>
        </div>
      </aside>

      <main className="main">
        <Suspense fallback={<div className="page-loading" aria-busy="true" />}>
        {shown === 'credentials' ? (
          <CredentialsPage openMenu={() => setRailOpen(true)} />
        ) : shown === 'clientsPage' ? (
          <ClientsPage openMenu={() => setRailOpen(true)} openWorkspace={openWorkspace} newInvoice={(c) => { setNewInvoiceFor(c); openClients('overview') }} />
        ) : shown === 'clients' ? (
          billTab === 'tracker'
            ? <Finance openMenu={() => setRailOpen(true)} />
            : <Clients openMenu={() => setRailOpen(true)} tab={billTab} setTab={setBillTab} newFor={newInvoiceFor} clearNewFor={() => setNewInvoiceFor(null)} openClientsPage={() => setSection('clientsPage')} />
        ) : shown === 'schedule' ? (
          <Schedule openMenu={() => setRailOpen(true)} />
        ) : shown === 'meetings' ? (
          <Meetings openMenu={() => setRailOpen(true)} callId={callId} onJoin={joinMeeting} />
        ) : ws ? (
          <>
            <header className="ws-head">
              <div className="ws-head-top">
                <div>
                  <button className="btn ghost sm menu-btn" onClick={() => setRailOpen(true)} style={{ marginBottom: 12 }}><IconMenu size={15} />Workspaces</button>
                  <div className="eyebrow" style={{ marginBottom: 10 }}>{myRole === 'client' ? 'Your workspace with LaunchFrame' : <>{ws.isClientWs ? 'Client workspace' : 'Workspace'} · {ws.ownerId === state.me?.id ? 'you’re founder' : myRole === 'owner' ? 'you’re co-founder' : 'teammate'}</>}</div>
                  <h1 className="ws-title">{ws.name}</h1>
                  {ws.description && <p className="ws-desc">{ws.description}</p>}
                </div>
                <div className="row" style={{ flex: 'none' }}>
                  <MemberStack ws={ws} onClick={() => myRole !== 'client' && go('members')} />
                </div>
              </div>
              <nav className="tabs" role="tablist" aria-label="Workspace sections">
                {tabs.map((t) => (
                  <button
                    key={t.key}
                    role="tab"
                    aria-selected={tabKey === t.key}
                    className={`tab ${tabKey === t.key ? 'active' : ''}`}
                    onClick={(e) => {
                      go(t.key)
                      e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' })
                    }}
                  >
                    {t.label}
                    {t.kind && unseenKind(ws, t.kind, state.me.id) > 0
                      ? <span className="unread-ct" title="Unread messages">{unseenKind(ws, t.kind, state.me.id)}</span>
                      : t.key === 'channels' && unseenTotal(ws, state.me.id) > 0
                      ? <span className="unread-ct" title="Unread messages">{unseenTotal(ws, state.me.id)}</span>
                      : t.key === 'inbox' && unreadDmsIn(ws, state.dms, state.me.id) > 0
                        ? <span className="unread-ct" title="Unread private messages">{unreadDmsIn(ws, state.dms, state.me.id)}</span>
                        : t.count && <span className="n">{t.count(ws)}</span>}
                  </button>
                ))}
              </nav>
            </header>

            {tabKey === 'overview' && <div key={tabKey} className="view"><Overview ws={ws} go={go} /></div>}
            {tabKey === 'channels' && <div key={tabKey} className="view flush"><Channels ws={ws} /></div>}
            {(tabKey === 'work' || tabKey === 'founders') && <div key={tabKey} className="view flush"><Channels key={tabKey} ws={ws} only={tabKey} /></div>}
            {tabKey === 'inbox' && <div key={tabKey} className="view flush"><Inbox ws={ws} /></div>}
            {tabKey === 'tasks' && <div key={tabKey} className="view"><Tasks ws={ws} /></div>}
            {tabKey === 'deliverables' && <div key={tabKey} className="view"><Deliverables ws={ws} /></div>}
            {tabKey === 'invoices' && <div key={tabKey} className="view"><ClientInvoices ws={ws} /></div>}
            {tabKey === 'timeline' && <div key={tabKey} className="view"><Timeline ws={ws} /></div>}
            {tabKey === 'members' && <div key={tabKey} className="view"><Members ws={ws} /></div>}
            {tabKey === 'settings' && myRole === 'owner' && <div key={tabKey} className="view"><Settings ws={ws} /></div>}
          </>
        ) : state.activeWorkspaceId ? (
          <div className="zero"><div className="muted">Loading workspace…</div></div>
        ) : (
          <div className="zero">
            <div>
              <button className="btn ghost sm menu-btn" onClick={() => setRailOpen(true)}><IconMenu size={15} />Menu</button>
              <h1>No<br />workspace<br />no work.</h1>
              {state.me?.isOwner ? (
                <>
                  <p>Create a workspace for a team, a client or a project. Then add teammates, open channels and hand out tasks.</p>
                  <button className="btn blue" onClick={() => setCreating(true)}><IconPlus size={16} />Create a workspace</button>
                </>
              ) : (
                <p>You’re not in any workspace yet. Ask the founder to add you.</p>
              )}
            </div>
          </div>
        )}
        </Suspense>
      </main>

      <CallLayer callId={callId} setCallId={setCallId} min={callMin} setMin={setCallMin} />
      {pushOpen && <PushSettings onClose={() => setPushOpen(false)} />}
      {creating && state.me?.isOwner && <CreateWorkspace onClose={() => setCreating(false)} onDone={() => { setCreating(false); setSection('workspace'); setTab('members') }} />}
    </div>
  )
}

function MemberStack({ ws, onClick }) {
  const { state } = useStore()
  const shown = ws.members.slice(0, 5)
  return (
    <button onClick={onClick} className="row" style={{ background: 'none', border: 0, gap: 0, padding: 0 }} title="Members">
      {shown.map((m, i) => (
        <span key={m.userId} style={{ marginLeft: i ? -8 : 0, borderRadius: '50%', boxShadow: '0 0 0 2px var(--paper)' }}>
          <Avatar user={state.users[m.userId]} />
        </span>
      ))}
      {ws.members.length > 5 && <span className="mono muted" style={{ marginLeft: 8, fontSize: 12 }}>+{ws.members.length - 5}</span>}
    </button>
  )
}

function CreateWorkspace({ onClose, onDone }) {
  const { state, dispatch } = useStore()
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (e) => {
    e?.preventDefault()
    if (!name.trim() || busy) return
    setBusy(true)
    const id = await dispatch({ type: 'createWorkspace', name: name.trim(), description: description.trim() })
    setBusy(false)
    if (id) onDone()
  }
  return (
    <Modal
      title="New workspace"
      onClose={onClose}
      footer={<><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn blue" onClick={submit} disabled={busy || !name.trim()}>{busy ? 'Creating…' : <>Create & add team <IconArrowRight size={15} /></>}</button></>}
    >
      <form onSubmit={submit} style={{ display: 'contents' }}>
        <div className="field">
          <label>Name</label>
          <input className="input" autoFocus={CAN_AUTOFOCUS} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Nova Rebrand, Social Team, Dev Squad" />
        </div>
        <div className="field">
          <label>What is it for?</label>
          <textarea className="textarea" maxLength={500} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Optional — shown under the workspace title" />
        </div>
        <p className="muted" style={{ margin: 0, fontSize: 13 }}>A <b>#general</b> channel is created for you. {state.me?.isFounder ? 'You’ll be its founder, with every permission.' : 'The founder owns it and you’ll be co-founder, with every permission.'}</p>
      </form>
    </Modal>
  )
}
