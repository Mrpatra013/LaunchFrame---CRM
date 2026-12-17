import { useMemo, useState } from 'react'
import { useStore } from '../store.jsx'
import { CAN_AUTOFOCUS, Modal, useConfirm } from './ui.jsx'
import { ClientModal } from './Clients.jsx'
import { money, statusOf } from '../lib/invoice.js'
import { IconArrowRight, IconCheck, IconCopy, IconEye, IconFileText, IconMenu, IconMoreVertical, IconPlus, IconRefresh, IconSearch, IconUsers } from './Icons.jsx'

/* Clients (founders only, migration 0024): onboard a client with a login and their own
 * workspace (Work + Founders channels, tasks, deliverables, invoices). The list is the same
 * `clients` table the Invoices page uses. */

// easy to read out loud: no 0/O, 1/l/I
const ALPHABET = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'
export const makePassword = (n = 12) => Array.from(crypto.getRandomValues(new Uint32Array(n)), (x) => ALPHABET[x % ALPHABET.length]).join('')

export default function ClientsPage({ openMenu, openWorkspace, newInvoice }) {
  const { state } = useStore()
  const { clients, invoices } = state.billing
  const [q, setQ] = useState('')
  const [adding, setAdding] = useState(null) // {} new client, or an existing client to give a login
  const [editing, setEditing] = useState(null)
  const [resetFor, setResetFor] = useState(null)
  const [removing, setRemoving] = useState(null)
  const [menuFor, setMenuFor] = useState(null)
  const [sent, setSent] = useState(null) // { name, email, password } shown once
  const [confirmNode, ask] = useConfirm()
  const { dispatch } = useStore()

  const sums = useMemo(() => {
    const m = new Map()
    invoices.forEach((i) => {
      if (!i.clientId || i.status === 'draft') return
      const x = m.get(i.clientId) || { billed: 0, open: 0, n: 0, currency: i.currency }
      if (i.currency === x.currency) { x.billed += i.total; if (['unpaid', 'overdue'].includes(statusOf(i))) x.open += i.total }
      x.n += 1
      m.set(i.clientId, x)
    })
    return m
  }, [invoices])
  const needle = q.trim().toLowerCase()
  const list = clients
    .filter((c) => !needle || [c.name, c.company, c.email, c.phone].some((x) => x?.toLowerCase().includes(needle)))
    .sort((a, b) => Number(b.hasLogin) - Number(a.hasLogin) || a.name.localeCompare(b.name))
  const withLogin = clients.filter((c) => c.hasLogin).length

  const removeLogin = async (c) => {
    setMenuFor(null)
    if (await ask({ title: 'Remove their login?', message: `${c.name} can no longer sign in. Their details, invoices and workspace stay. You can give them a new login later.`, confirmLabel: 'Remove login' })) {
      await dispatch({ type: 'removeClientLogin', clientId: c.id })
    }
  }

  return (
    <>
      <header className="ws-head bd-head">
        <div className="ws-head-top">
          <div>
            <button className="btn ghost sm menu-btn" onClick={openMenu} style={{ marginBottom: 12 }}><IconMenu size={15} />Menu</button>
            <div className="eyebrow sched-eyebrow">Clients · onboarding and portal</div>
            <h1 className="ws-title">Clients</h1>
          </div>
          <div className="bd-head-acts">
            <button className="btn blue bd-create" onClick={() => setAdding({})}><IconPlus size={15} /><span>Add client</span></button>
          </div>
        </div>
      </header>

      <div className="view cl-view">
        <div className="bd-sec-head">
          <div>
            <h2>{clients.length} client{clients.length === 1 ? '' : 's'}</h2>
            <p className="muted">{withLogin} with a portal login · each has their own workspace with Work, Founders, tasks, deliverables and invoices</p>
          </div>
          <div className="bd-sec-tools">
            <label className="bd-field bd-search"><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search clients" aria-label="Search clients" /><IconSearch size={15} /></label>
          </div>
        </div>

        {list.length ? (
          <div className="client-grid">
            {list.map((c) => {
              const s = sums.get(c.id)
              return (
                <article key={c.id} className={`card client-card cl-card ${c.hasLogin ? 'on' : ''}`}>
                  <div className="client-top">
                    <span className="bill-initial lg">{(c.name[0] || '?').toUpperCase()}</span>
                    <div className="grow">
                      <b>{c.name}</b>
                      {c.company && c.company !== c.name && <small>{c.company}</small>}
                    </div>
                    <span className="cl-menu">
                      <button className="icon-btn" aria-label={`Options for ${c.name}`} aria-haspopup="menu" aria-expanded={menuFor === c.id} onClick={() => setMenuFor(menuFor === c.id ? null : c.id)}><IconMoreVertical size={16} /></button>
                      {menuFor === c.id && (
                        <>
                          <div className="cl-scrim" onClick={() => setMenuFor(null)} />
                          <div className="menu" role="menu">
                            <button role="menuitem" onClick={() => { setMenuFor(null); setEditing(c) }}>Edit details</button>
                            <button role="menuitem" onClick={() => { setMenuFor(null); newInvoice(c) }}>New invoice</button>
                            {c.hasLogin
                              ? <>
                                <button role="menuitem" onClick={() => { setMenuFor(null); setResetFor(c) }}>Reset password</button>
                                <button role="menuitem" onClick={() => removeLogin(c)}>Remove login</button>
                              </>
                              : <button role="menuitem" onClick={() => { setMenuFor(null); setAdding(c) }}>Give login</button>}
                            <button role="menuitem" className="danger" onClick={() => { setMenuFor(null); setRemoving(c) }}>Remove client</button>
                          </div>
                        </>
                      )}
                    </span>
                  </div>
                  <div className="cl-badges">
                    {c.hasLogin ? <span className="cl-badge on"><IconCheck size={11} />Portal login</span> : <span className="cl-badge">No login</span>}
                    {c.workspaceId && <span className="cl-badge ws">Workspace</span>}
                  </div>
                  {(c.email || c.phone) && <p className="client-contact">{[c.email, c.phone].filter(Boolean).join(' · ')}</p>}
                  <dl className="client-nums">
                    <div><dt>Billed</dt><dd>{s ? money(s.billed, s.currency, { whole: true }) : '—'}</dd></div>
                    <div className={s?.open ? 'due' : ''}><dt>Outstanding</dt><dd>{s?.open ? money(s.open, s.currency, { whole: true }) : '—'}</dd></div>
                  </dl>
                  <div className="client-acts">
                    {c.workspaceId
                      ? <button className="btn blue sm" onClick={() => openWorkspace(c.workspaceId)}>Open workspace<IconArrowRight size={14} /></button>
                      : <button className="btn blue sm" onClick={() => setAdding(c)}><IconPlus size={14} />Give login</button>}
                    <button className="btn ghost sm" onClick={() => newInvoice(c)}><IconFileText size={14} />Invoice</button>
                  </div>
                </article>
              )
            })}
          </div>
        ) : (
          <div className="card cl-empty">
            <span className="cl-empty-ico"><IconUsers size={22} /></span>
            <b>{clients.length ? 'Nothing matches' : 'No clients yet'}</b>
            <p className="muted">{clients.length ? 'Try another search.' : 'Add a client to give them a login and their own workspace.'}</p>
            {!clients.length && <button className="btn blue" onClick={() => setAdding({})}><IconPlus size={15} />Add client</button>}
          </div>
        )}
      </div>

      {adding && <AddClient client={adding} onClose={() => setAdding(null)} onDone={(r) => { setAdding(null); setSent(r) }} />}
      {editing && <ClientModal client={editing} onClose={() => setEditing(null)} />}
      {resetFor && <ResetPassword client={resetFor} onClose={() => setResetFor(null)} onDone={(r) => { setResetFor(null); setSent(r) }} />}
      {removing && <RemoveClient client={removing} onClose={() => setRemoving(null)} />}
      {sent && <SendDetails {...sent} onClose={() => setSent(null)} />}
      {confirmNode}
    </>
  )
}

function PasswordField({ value, onChange }) {
  const [show, setShow] = useState(true)
  return (
    <div className="cl-pw">
      <input className="input mono" type={show ? 'text' : 'password'} autoComplete="new-password" minLength={8} maxLength={72} value={value} onChange={(e) => onChange(e.target.value)} placeholder="At least 8 characters" />
      <button type="button" className="icon-btn" title={show ? 'Hide' : 'Show'} aria-label={show ? 'Hide password' : 'Show password'} onClick={() => setShow((v) => !v)}><IconEye size={16} /></button>
      <button type="button" className="btn ghost sm" onClick={() => { onChange(makePassword()); setShow(true) }}><IconRefresh size={13} />Generate</button>
    </div>
  )
}

/** New client (details + login + workspace), or a login for a client you already bill. */
function AddClient({ client, onClose, onDone }) {
  const { dispatch } = useStore()
  const existing = !!client.id
  const [c, setC] = useState({ name: '', company: '', email: '', phone: '', address: '', gstin: '', notes: '', ...client })
  const [email, setEmail] = useState(client.email || '')
  const [emailTouched, setEmailTouched] = useState(!!client.email)
  const [password, setPassword] = useState(() => makePassword())
  const [busy, setBusy] = useState(false)
  const set = (p) => setC((x) => ({ ...x, ...p }))
  const loginEmail = emailTouched ? email : c.email
  const ok = c.name.trim() && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(loginEmail.trim()) && password.length >= 8
  const save = async (e) => {
    e?.preventDefault()
    if (!ok || busy) return
    setBusy(true)
    const r = await dispatch({ type: 'createClient', client: c, email: loginEmail.trim(), password, clientId: existing ? client.id : null })
    setBusy(false)
    if (r) onDone({ name: c.name.trim(), email: r.email, password })
  }
  return (
    <Modal title={existing ? `Give ${client.name} a login` : 'Add client'} onClose={onClose}
      footer={<><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn blue" onClick={save} disabled={busy || !ok}>{busy ? 'Setting up…' : existing ? 'Create login' : 'Add client'}</button></>}>
      <form onSubmit={save} style={{ display: 'contents' }}>
        {!existing && (
          <>
            <div className="grid2">
              <div className="field"><label>Name</label><input className="input" autoFocus={CAN_AUTOFOCUS} maxLength={200} value={c.name} onChange={(e) => set({ name: e.target.value })} placeholder="Contact or client name" /></div>
              <div className="field"><label>Company</label><input className="input" maxLength={200} value={c.company} onChange={(e) => set({ company: e.target.value })} placeholder="Names their workspace" /></div>
              <div className="field"><label>Email</label><input className="input" type="email" maxLength={200} value={c.email} onChange={(e) => set({ email: e.target.value })} placeholder="Printed on invoices" /></div>
              <div className="field"><label>Phone</label><input className="input" maxLength={60} value={c.phone} onChange={(e) => set({ phone: e.target.value })} placeholder="Optional" /></div>
            </div>
            <div className="field"><label>Address</label><textarea className="textarea inv-addr" maxLength={1000} value={c.address} onChange={(e) => set({ address: e.target.value })} placeholder="Optional, printed on invoices" /></div>
            <div className="grid2">
              <div className="field"><label>GSTIN</label><input className="input mono" maxLength={30} value={c.gstin} onChange={(e) => set({ gstin: e.target.value.toUpperCase() })} placeholder="Optional" /></div>
              <div className="field"><label>Private note</label><input className="input" maxLength={2000} value={c.notes} onChange={(e) => set({ notes: e.target.value })} placeholder="Only founders see this" /></div>
            </div>
          </>
        )}
        <div className="cl-login">
          <div className="cl-login-head"><b>Portal login</b><span className="muted">They sign in at {window.location.host} and see only their workspace.</span></div>
          <div className="field"><label>Login email</label><input className="input" type="email" autoComplete="off" maxLength={254} value={loginEmail} onChange={(e) => { setEmailTouched(true); setEmail(e.target.value) }} placeholder="name@company.com" /></div>
          <div className="field"><label>Password</label><PasswordField value={password} onChange={setPassword} /></div>
          <p className="muted cl-note">You’ll see the password once, to send it to them. It’s stored scrambled, so it can’t be looked up later; you can always set a new one.</p>
        </div>
        <button type="submit" hidden />
      </form>
    </Modal>
  )
}

function ResetPassword({ client, onClose, onDone }) {
  const { dispatch } = useStore()
  const [password, setPassword] = useState(() => makePassword())
  const [busy, setBusy] = useState(false)
  const save = async () => {
    if (password.length < 8 || busy) return
    setBusy(true)
    const ok = await dispatch({ type: 'clientPassword', clientId: client.id, password })
    setBusy(false)
    if (ok) onDone({ name: client.name, email: null, password, reset: true })
  }
  return (
    <Modal title={`New password for ${client.name}`} onClose={onClose}
      footer={<><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn blue" onClick={save} disabled={busy || password.length < 8}>{busy ? 'Saving…' : 'Set password'}</button></>}>
      <div className="field"><label>Password</label><PasswordField value={password} onChange={setPassword} /></div>
      <p className="muted cl-note">Their old password stops working straight away.</p>
    </Modal>
  )
}

function RemoveClient({ client, onClose }) {
  const { state, dispatch } = useStore()
  const [typed, setTyped] = useState('')
  const [dropWs, setDropWs] = useState(true)
  const [busy, setBusy] = useState(false)
  const n = state.billing.invoices.filter((i) => i.clientId === client.id).length
  const match = typed.trim().toLowerCase() === client.name.trim().toLowerCase()
  const go = async () => {
    if (!match || busy) return
    setBusy(true)
    const ok = await dispatch({ type: 'removeClient', clientId: client.id, deleteWorkspace: dropWs })
    setBusy(false)
    if (ok) onClose()
  }
  return (
    <Modal title={`Remove ${client.name}?`} onClose={onClose}
      footer={<><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn danger" onClick={go} disabled={!match || busy}>{busy ? 'Removing…' : 'Remove client'}</button></>}>
      <ul className="cl-remove-list">
        {client.hasLogin && <li>Their login is deleted and they’re signed out.</li>}
        <li>Their client details are deleted.</li>
        {client.workspaceId && <li>{dropWs ? 'Their workspace is deleted, with its Work and Founders chats, tasks and deliverables.' : 'Their workspace stays, without them in it.'}</li>}
        <li className="keep">{n ? `Their ${n} invoice${n === 1 ? '' : 's'} stay in Invoices and the Tracker, with the details printed on them.` : 'They have no invoices.'}</li>
      </ul>
      {client.workspaceId && (
        <label className="fin-check">
          <input type="checkbox" checked={dropWs} onChange={(e) => setDropWs(e.target.checked)} />
          <span><b>Also delete their workspace</b><small>Untick to keep the chat and task history.</small></span>
        </label>
      )}
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>This can’t be undone.</p>
      <div className="field"><label>Type <b>{client.name}</b> to confirm</label><input className="input" autoFocus={CAN_AUTOFOCUS} value={typed} onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && go()} /></div>
    </Modal>
  )
}

/** The login details, shown once to pass on to the client. */
function SendDetails({ name, email, password, reset, onClose }) {
  const { say } = useStore()
  const url = window.location.origin
  const text = [`Hi ${name.split(' ')[0]}, here’s your LaunchFrame login:`, url, email && `Email: ${email}`, `Password: ${password}`].filter(Boolean).join('\n')
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); say('Copied') } catch { say('Couldn’t copy: select the text instead') }
  }
  return (
    <Modal title={reset ? 'Password changed' : 'Client added'} onClose={onClose}
      footer={<><span /><div className="row"><button className="btn ghost" onClick={copy}><IconCopy size={14} />Copy</button><button className="btn blue" onClick={onClose}>Done</button></div></>}>
      <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>Send these to {name}. This is the only time the password is shown.</p>
      <dl className="cl-send">
        <div><dt>Sign in at</dt><dd>{url}</dd></div>
        {email && <div><dt>Email</dt><dd>{email}</dd></div>}
        <div><dt>Password</dt><dd className="mono">{password}</dd></div>
      </dl>
    </Modal>
  )
}
