import { useState } from 'react'
import { DEFAULT_PERMS, PERMISSIONS, lastSeenLabel, roleTag, roleTagClass, useStore } from '../store.jsx'
import { Avatar, CAN_AUTOFOCUS, Modal, useConfirm } from './ui.jsx'
import { IconPencil, IconPlus, IconRefresh, IconStar } from './Icons.jsx'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

/** Strong-enough random password to hand out. */
function generatePassword() {
  const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const bytes = crypto.getRandomValues(new Uint8Array(12))
  return [...bytes].map((b) => chars[b % chars.length]).join('')
}

const permCount = (perms) => PERMISSIONS.filter((p) => perms?.[p.key]).length

/** One switch per permission. */
function PermList({ perms, onChange, disabled }) {
  return (
    <div className="perm-list">
      {PERMISSIONS.map((p) => (
        <label key={p.key} className="perm-row">
          <span><b>{p.label}</b><small>{p.hint}</small></span>
          <input type="checkbox" className="toggle" disabled={disabled} checked={!!perms[p.key]}
            onChange={() => onChange({ ...perms, [p.key]: !perms[p.key] })} />
        </label>
      ))}
    </div>
  )
}

export default function Members({ ws }) {
  const { state, dispatch, say, online } = useStore()
  const isOwner = ws.myRole === 'owner' // main owner or co-owner
  const isMain = ws.ownerId === state.me.id
  const [adding, setAdding] = useState(false)
  const [pwFor, setPwFor] = useState(null)
  const [permsFor, setPermsFor] = useState(null) // member row being edited
  const [confirmNode, ask] = useConfirm()

  const memberIds = new Set(ws.members.map((m) => m.userId))
  const clientIds = new Set(state.billing.clients.map((c) => c.userId).filter(Boolean)) // client logins never join as teammates
  const others = state.team.filter((u) => !memberIds.has(u.id) && !u.isFounder && !clientIds.has(u.id))

  return (
    <>
      <div className="section-head">
        <div>
          <h2>Team <span className="muted mono" style={{ fontSize: 14 }}>{ws.members.length}</span></h2>
          {isOwner && <p className="muted" style={{ margin: '6px 0 0', fontSize: 13 }}>Tap a name for permissions{isMain ? ', co-founder,' : ','} new password and remove.</p>}
        </div>
        {isOwner && <button className="btn blue" onClick={() => setAdding(true)}><IconPlus size={15} />Add teammate</button>}
      </div>
      <div className="card" style={{ overflowX: 'auto' }}>
        <table className="table">
          <thead><tr><th>Person</th><th>Roles</th><th>Permissions</th></tr></thead>
          <tbody>
            {ws.members.map((m) => {
              const u = state.users[m.userId] || { id: m.userId, name: 'Unknown' }
              const isMe = m.userId === state.me.id
              const tag = roleTag(ws, m)
              // founder: tap anyone but yourself · co-founder: tap teammates
              const clickable = !isMe && m.role !== 'client' && m.userId !== ws.ownerId && (isMain || (isOwner && m.role !== 'owner'))
              const person = (
                <div className="person">
                  <Avatar user={u} />
                  <div>
                    <b className="name-line">{u.name}{isMe && ' (you)'}</b>
                    <span>{u.username ? `@${u.username}` : u.email}</span>
                    <span className={`status-line ${online.has(m.userId) ? 'on' : ''}`}>{online.has(m.userId) ? 'Online' : lastSeenLabel(u.lastSeen)}</span>
                  </div>
                </div>
              )
              return (
                <tr key={m.userId}>
                  <td>
                    {clickable
                      ? <button className="person-btn" onClick={() => setPermsFor(m)} title="Permissions and options">{person}</button>
                      : person}
                  </td>
                  <td>
                    {tag
                      ? <span className={`role-tag ${roleTagClass(tag)}`}>{tag}</span>
                      : <span className="muted mono">—</span>}
                  </td>
                  <td>
                    {m.role === 'owner'
                      ? <span className="chip">All</span>
                      : m.role === 'client'
                        ? <span className="chip" title="Managed from the Clients page">Client portal</span>
                      : clickable
                        ? <button className="chip outline perm-chip" onClick={() => setPermsFor(m)}>{permCount(m.perms)} of {PERMISSIONS.length}<IconPencil size={11} /></button>
                        : <span className="chip">{permCount(m.perms)} of {PERMISSIONS.length}</span>}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {!isOwner && (
        <>
          <div className="section-head" style={{ marginTop: 28 }}><h2>What you can do here</h2></div>
          <div className="card" style={{ padding: '6px 18px' }}>
            <PermList perms={ws.myPerms} disabled onChange={() => {}} />
          </div>
          <p className="muted" style={{ fontSize: 13 }}>Only the founder and co-founders can change these.</p>
        </>
      )}

      {confirmNode}
      {adding && <AddTeammate ws={ws} others={others} onClose={() => setAdding(false)} say={say} />}
      {pwFor && <NewPassword user={pwFor} onClose={() => setPwFor(null)} say={say} />}
      {permsFor && <EditPerms ws={ws} member={permsFor} user={state.users[permsFor.userId]} isMain={isMain} onClose={() => setPermsFor(null)} say={say} onPassword={(u) => { setPermsFor(null); setPwFor(u) }} />}
    </>
  )
}

function EditPerms({ ws, member, user, isMain, onClose, say, onPassword }) {
  const { dispatch } = useStore()
  const [perms, setPerms] = useState({ ...DEFAULT_PERMS, ...Object.fromEntries(PERMISSIONS.map((p) => [p.key, !!member.perms?.[p.key]])) })
  const [busy, setBusy] = useState(false)
  const [confirmNode, ask] = useConfirm()
  const isCo = member.role === 'owner'
  const name = user?.name || 'Teammate'
  const save = async () => {
    setBusy(true)
    const ok = await dispatch({ type: 'setPerms', wsId: ws.id, userId: member.userId, perms })
    setBusy(false)
    if (ok) { say('Permissions saved'); onClose() }
  }
  const setCo = async (on) => {
    const yes = await ask(on
      ? { title: `Make ${name} co-founder?`, message: `They’ll get every permission in ${ws.name}: teammates and their logins, channels, tasks and settings. They can’t change co-founders, remove you or delete the workspace. You can undo this any time.`, confirmLabel: 'Make co-founder', danger: false }
      : { title: `Remove ${name} as co-founder?`, message: `They’ll be a teammate in ${ws.name} again, with the permissions they had before.`, confirmLabel: 'Remove co-founder' })
    if (yes && (await dispatch({ type: 'setOwner', wsId: ws.id, userId: member.userId, owner: on }))) { say(on ? `${name} is now co-founder` : `${name} is a teammate again`); onClose() }
  }
  const remove = async () => {
    const yes = await ask({ title: `Remove ${name}?`, message: `They’ll lose access to ${ws.name} and their tasks here become unassigned. If they’re in no other workspace, their login is deleted too.`, confirmLabel: 'Remove' })
    if (yes && (await dispatch({ type: 'removeMember', wsId: ws.id, userId: member.userId }))) onClose()
  }
  return (
    <Modal title={name} onClose={onClose}
      footer={isCo
        ? <><span /><button className="btn ghost" onClick={onClose}>Close</button></>
        : <><button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn blue" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save permissions'}</button></>}>
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>
        {user?.email}{isCo && <span className="role-tag cofounder">Co-founder</span>}
      </p>
      {isCo
        ? <p style={{ margin: 0, fontSize: 14 }}>As co-founder, {name} has every permission in <b>{ws.name}</b>.</p>
        : <>
            <p className="muted" style={{ margin: 0, fontSize: 13 }}>What they can do in <b>{ws.name}</b>. Changes apply when you save.</p>
            <PermList perms={perms} onChange={setPerms} />
          </>}
      <div className="member-actions">
        {isMain && (isCo
          ? <button type="button" className="btn ghost sm" onClick={() => setCo(false)}>Remove co-founder</button>
          : <button type="button" className="btn ghost sm" onClick={() => setCo(true)}><IconStar size={14} />Make co-founder</button>)}
        {!isCo && <button type="button" className="btn ghost sm" onClick={() => onPassword(user)}>New password</button>}
        {!isCo && <button type="button" className="btn danger sm" onClick={remove}>Remove from {ws.name}</button>}
      </div>
      {confirmNode}
    </Modal>
  )
}

function AddTeammate({ ws, others, onClose, say }) {
  const { dispatch } = useStore()
  const [mode, setMode] = useState('new')
  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState(generatePassword)
  const [perms, setPerms] = useState(DEFAULT_PERMS)
  const [existing, setExisting] = useState(others[0]?.id || '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [created, setCreated] = useState(null) // { email, password } shown once

  const submit = async () => {
    setError('')
    if (mode === 'existing') {
      if (!existing) return
      setBusy(true)
      const ok = await dispatch({ type: 'addMember', wsId: ws.id, userId: existing, perms })
      setBusy(false)
      if (ok) { say('Teammate added'); onClose() }
      return
    }
    const name = fullName.trim()
    const e = email.trim().toLowerCase()
    if (!name) return setError('Enter their name.')
    if (!EMAIL_RE.test(e)) return setError('Enter a valid email address.')
    if (password.length < 8) return setError('Password needs at least 8 characters.')
    setBusy(true)
    const r = await dispatch({ type: 'createMember', wsId: ws.id, email: e, password, fullName: name, perms })
    setBusy(false)
    if (r) setCreated({ email: e, password })
  }

  if (created) {
    const text = `LaunchFrame CRM login\nLink: ${location.origin}\nEmail: ${created.email}\nPassword: ${created.password}`
    return (
      <Modal title="Login created" onClose={onClose}
        footer={<><span /><button className="btn blue" onClick={onClose}>Done</button></>}>
        <p style={{ margin: 0 }}>Send these to your teammate. <b>This is the only time the password is shown</b>. It’s stored hashed in Supabase and can’t be read back (you can always set a new one).</p>
        <pre className="cred">{text}</pre>
        <button className="btn ghost" style={{ alignSelf: 'flex-start' }}
          onClick={() => navigator.clipboard?.writeText(text).then(() => say('Login details copied'), () => {})}>
          Copy login details
        </button>
      </Modal>
    )
  }

  return (
    <Modal title="Add teammate" onClose={onClose}
      footer={<><button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn blue" onClick={submit} disabled={busy}>{busy ? 'Saving…' : mode === 'new' ? 'Create login & add' : 'Add to workspace'}</button></>}>
      {others.length > 0 && (
        <div className="seg" style={{ alignSelf: 'flex-start' }}>
          <button type="button" className={mode === 'new' ? 'on' : ''} onClick={() => setMode('new')}>New login</button>
          <button type="button" className={mode === 'existing' ? 'on' : ''} onClick={() => setMode('existing')}>Existing teammate</button>
        </div>
      )}

      {mode === 'new' ? (
        <>
          <div className="field">
            <label>Name</label>
            <input className="input" autoFocus={CAN_AUTOFOCUS} value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Shown in chat and on tasks" maxLength={80} />
          </div>
          <div className="field">
            <label>Email</label>
            <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value.replace(/\s+/g, ''))}
              placeholder="they’ll sign in with this" autoCapitalize="none" spellCheck={false} autoComplete="off" />
          </div>
          <div className="field">
            <label>Password</label>
            <div className="row" style={{ gap: 6 }}>
              <input className="input mono" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
              <button type="button" className="icon-btn" title="Generate another" aria-label="Generate another password" onClick={() => setPassword(generatePassword())}><IconRefresh size={16} /></button>
            </div>
          </div>
        </>
      ) : (
        <div className="field">
          <label>Teammate</label>
          <select className="select" value={existing} onChange={(e) => setExisting(e.target.value)}>
            {others.map((u) => <option key={u.id} value={u.id}>{u.name} ({u.username ? `@${u.username}` : u.email})</option>)}
          </select>
        </div>
      )}

      <div className="field">
        <label>Permissions in {ws.name}</label>
        <PermList perms={perms} onChange={setPerms} />
      </div>
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>They’ll only see the workspaces you add them to. You can change these any time by clicking their name.</p>
      {error && <div className="form-error">{error}</div>}
    </Modal>
  )
}

function NewPassword({ user, onClose, say }) {
  const { dispatch } = useStore()
  const [password, setPassword] = useState(generatePassword)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const save = async () => {
    if (password.length < 8) return
    setBusy(true)
    const ok = await dispatch({ type: 'setPassword', userId: user.id, password })
    setBusy(false)
    if (ok) setDone(true)
  }
  const text = `Login: ${user.username || user.email}\nNew password: ${password}`
  return (
    <Modal title="New password" onClose={onClose}
      footer={done
        ? <><span /><button className="btn blue" onClick={onClose}>Done</button></>
        : <><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn blue" onClick={save} disabled={busy || password.length < 8}>{busy ? 'Saving…' : 'Set password'}</button></>}>
      {done ? (
        <>
          <p style={{ margin: 0 }}>Password changed for <b>{user.name}</b>. Their old password no longer works.</p>
          <pre className="cred">{text}</pre>
          <button className="btn ghost" style={{ alignSelf: 'flex-start' }}
            onClick={() => navigator.clipboard?.writeText(text).then(() => say('Copied'), () => {})}>Copy</button>
        </>
      ) : (
        <div className="field">
          <label>New password for {user.username ? `@${user.username}` : user.email}</label>
          <div className="row" style={{ gap: 6 }}>
            <input className="input mono" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
            <button type="button" className="icon-btn" title="Generate another" aria-label="Generate another password" onClick={() => setPassword(generatePassword())}><IconRefresh size={16} /></button>
          </div>
        </div>
      )}
    </Modal>
  )
}
