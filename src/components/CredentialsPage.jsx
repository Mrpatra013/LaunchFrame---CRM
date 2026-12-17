import { useCallback, useEffect, useRef, useState } from 'react'
import { useStore } from '../store.jsx'
import { supabase } from '../lib/supabase.js'
import { CAN_AUTOFOCUS, Modal, useConfirm } from './ui.jsx'
import { makePassword } from './ClientsPage.jsx'
import { IconArrowUpRight, IconCopy, IconEye, IconLock, IconMenu, IconMoreVertical, IconPlus, IconRefresh, IconSearch } from './Icons.jsx'

/* Credentials (founders only, migration 0025): logins for the websites and apps the agency uses.
 * The list comes from public.credentials; passwords stay encrypted in Supabase Vault and are only
 * fetched (reveal_credential) when a founder clicks show or copy. */

export const CRED_CATEGORIES = [
  ['social', 'Social'], ['hosting', 'Hosting & domains'], ['design', 'Design'], ['email', 'Email'],
  ['finance', 'Finance & banking'], ['ads', 'Ads'], ['tools', 'Tools'], ['other', 'Other'],
]
const catLabel = (k) => CRED_CATEGORIES.find(([x]) => x === k)?.[1] || 'Other'
const HIDE_AFTER_MS = 30_000 // a shown password hides itself again

const toCred = (r) => ({
  id: r.id, name: r.name, url: r.url, category: r.category, username: r.username, email: r.email, notes: r.notes,
  hasPassword: !!r.secret_id, updatedAt: r.updated_at,
})
// links open only as http(s), "instagram.com" → https://instagram.com
const hrefOf = (url) => {
  const u = (url || '').trim()
  if (!u) return ''
  try { const x = new URL(/^[a-z][a-z0-9+.-]*:/i.test(u) ? u : `https://${u}`); return /^https?:$/.test(x.protocol) ? x.href : '' } catch { return '' }
}
const hostOf = (url) => { try { return new URL(hrefOf(url)).host.replace(/^www\./, '') } catch { return url } }

export default function CredentialsPage({ openMenu }) {
  const { say } = useStore()
  const [list, setList] = useState(null) // null = loading
  const [q, setQ] = useState('')
  const [cat, setCat] = useState('all')
  const [editing, setEditing] = useState(null)
  const [menuFor, setMenuFor] = useState(null)
  const [shown, setShown] = useState({}) // id → password currently on screen
  const timers = useRef({})
  const [confirmNode, ask] = useConfirm()

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('credentials').select('*').order('name')
    if (error) { say(error.message); setList((l) => l || []); return }
    setList(data.map(toCred))
  }, [say])

  useEffect(() => {
    load()
    const ch = supabase.channel('credentials').on('postgres_changes', { event: '*', schema: 'public', table: 'credentials' }, () => load()).subscribe()
    const t = timers.current
    return () => { supabase.removeChannel(ch); Object.values(t).forEach(clearTimeout) }
  }, [load])

  const reveal = async (id) => {
    const { data, error } = await supabase.rpc('reveal_credential', { p_id: id })
    if (error) { say(error.message); return null }
    return data || ''
  }
  const hide = (id) => { clearTimeout(timers.current[id]); setShown((s) => { const n = { ...s }; delete n[id]; return n }) }
  const toggle = async (c) => {
    if (c.id in shown) return hide(c.id)
    const pw = await reveal(c.id)
    if (pw == null) return
    setShown((s) => ({ ...s, [c.id]: pw }))
    clearTimeout(timers.current[c.id])
    timers.current[c.id] = setTimeout(() => hide(c.id), HIDE_AFTER_MS)
  }
  const copy = async (text, what) => {
    try { await navigator.clipboard.writeText(text); say(`${what} copied`) } catch { say('Couldn’t copy') }
  }
  const copyPassword = async (c) => {
    const pw = c.id in shown ? shown[c.id] : await reveal(c.id)
    if (pw) copy(pw, 'Password')
  }
  const remove = async (c) => {
    setMenuFor(null)
    if (await ask({ title: `Delete ${c.name}?`, message: 'Its username, email, password and notes are deleted for good. This can’t be undone.', confirmLabel: 'Delete' })) {
      const { error } = await supabase.rpc('delete_credential', { p_id: c.id })
      if (error) say(error.message)
      else { hide(c.id); setList((l) => l.filter((x) => x.id !== c.id)); say('Deleted') }
    }
  }

  const needle = q.trim().toLowerCase()
  const all = list || []
  const filtered = all
    .filter((c) => cat === 'all' || c.category === cat)
    .filter((c) => !needle || [c.name, c.url, c.username, c.email, c.notes].some((x) => x?.toLowerCase().includes(needle)))
  const usedCats = CRED_CATEGORIES.filter(([k]) => all.some((c) => c.category === k))

  return (
    <>
      <header className="ws-head bd-head">
        <div className="ws-head-top">
          <div>
            <button className="btn ghost sm menu-btn" onClick={openMenu} style={{ marginBottom: 12 }}><IconMenu size={15} />Menu</button>
            <div className="eyebrow sched-eyebrow">Credentials · founders only</div>
            <h1 className="ws-title">Credentials</h1>
          </div>
          <div className="bd-head-acts">
            <button className="btn blue bd-create" onClick={() => setEditing({})}><IconPlus size={15} /><span>Add credential</span></button>
          </div>
        </div>
      </header>

      <div className="view cr-view">
        <div className="bd-sec-head">
          <div>
            <h2>{all.length} login{all.length === 1 ? '' : 's'}</h2>
            <p className="muted"><IconLock size={12} /> Passwords are stored encrypted and only the founders can see them</p>
          </div>
          <div className="bd-sec-tools">
            <label className="bd-field bd-search"><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, site, username" aria-label="Search credentials" /><IconSearch size={15} /></label>
          </div>
        </div>

        {usedCats.length > 1 && (
          <div className="cr-cats" role="tablist" aria-label="Category">
            <button role="tab" aria-selected={cat === 'all'} className={cat === 'all' ? 'on' : ''} onClick={() => setCat('all')}>All <span>{all.length}</span></button>
            {usedCats.map(([k, label]) => (
              <button key={k} role="tab" aria-selected={cat === k} className={cat === k ? 'on' : ''} onClick={() => setCat(k)}>
                {label} <span>{all.filter((c) => c.category === k).length}</span>
              </button>
            ))}
          </div>
        )}

        {list === null ? (
          <div className="page-loading" />
        ) : filtered.length ? (
          <div className="cr-grid">
            {filtered.map((c) => {
              const href = hrefOf(c.url)
              const pw = shown[c.id]
              return (
                <article key={c.id} className="card cr-card">
                  <div className="cr-top">
                    <span className="bill-initial lg">{(c.name[0] || '?').toUpperCase()}</span>
                    <div className="grow">
                      <b>{c.name}</b>
                      {href
                        ? <a className="cr-link" href={href} target="_blank" rel="noopener noreferrer">{hostOf(c.url)}<IconArrowUpRight size={12} /></a>
                        : <small>{catLabel(c.category)}</small>}
                    </div>
                    <span className="cl-menu">
                      <button className="icon-btn" aria-label={`Options for ${c.name}`} aria-haspopup="menu" aria-expanded={menuFor === c.id} onClick={() => setMenuFor(menuFor === c.id ? null : c.id)}><IconMoreVertical size={16} /></button>
                      {menuFor === c.id && (
                        <>
                          <div className="cl-scrim" onClick={() => setMenuFor(null)} />
                          <div className="menu" role="menu">
                            <button role="menuitem" onClick={() => { setMenuFor(null); setEditing(c) }}>Edit</button>
                            <button role="menuitem" className="danger" onClick={() => remove(c)}>Delete</button>
                          </div>
                        </>
                      )}
                    </span>
                  </div>
                  <dl className="cr-fields">
                    {c.username && <Field label="Username" value={c.username} onCopy={() => copy(c.username, 'Username')} />}
                    {c.email && <Field label="Email" value={c.email} onCopy={() => copy(c.email, 'Email')} />}
                    <div className="cr-field">
                      <dt>Password</dt>
                      {c.hasPassword ? (
                        <>
                          <dd className={`mono ${pw != null ? 'shown' : 'dots'}`}>{pw != null ? pw : '••••••••••'}</dd>
                          <span className="cr-acts">
                            <button className="icon-btn" title={pw != null ? 'Hide' : 'Show'} aria-label={pw != null ? `Hide ${c.name} password` : `Show ${c.name} password`} onClick={() => toggle(c)}><IconEye size={15} /></button>
                            <button className="icon-btn" title="Copy" aria-label={`Copy ${c.name} password`} onClick={() => copyPassword(c)}><IconCopy size={15} /></button>
                          </span>
                        </>
                      ) : <dd className="muted">Not saved</dd>}
                    </div>
                  </dl>
                  {c.notes && <p className="cr-notes">{c.notes}</p>}
                  <div className="cr-foot"><span className="cl-badge">{catLabel(c.category)}</span></div>
                </article>
              )
            })}
          </div>
        ) : (
          <div className="card cl-empty">
            <span className="cl-empty-ico"><IconLock size={22} /></span>
            <b>{all.length ? 'Nothing matches' : 'No credentials yet'}</b>
            <p className="muted">{all.length ? 'Try another search or category.' : 'Save the logins for the sites and apps the agency uses.'}</p>
            {!all.length && <button className="btn blue" onClick={() => setEditing({})}><IconPlus size={15} />Add credential</button>}
          </div>
        )}
      </div>

      {editing && <CredentialModal cred={editing} reveal={reveal} onClose={() => setEditing(null)}
        onSaved={(c) => { hide(c.id); setList((l) => [...(l || []).filter((x) => x.id !== c.id), c].sort((a, b) => a.name.localeCompare(b.name))); setEditing(null) }} />}
      {confirmNode}
    </>
  )
}

function Field({ label, value, onCopy }) {
  return (
    <div className="cr-field">
      <dt>{label}</dt>
      <dd>{value}</dd>
      <span className="cr-acts"><button className="icon-btn" title="Copy" aria-label={`Copy ${label.toLowerCase()}`} onClick={onCopy}><IconCopy size={15} /></button></span>
    </div>
  )
}

function CredentialModal({ cred, reveal, onClose, onSaved }) {
  const { say } = useStore()
  const existing = !!cred.id
  const [c, setC] = useState({ name: '', url: '', category: 'other', username: '', email: '', notes: '', ...cred })
  const [password, setPassword] = useState('')
  const [original, setOriginal] = useState(existing ? null : '') // null while the saved password loads
  const [show, setShow] = useState(!existing)
  const [busy, setBusy] = useState(false)
  const set = (p) => setC((x) => ({ ...x, ...p }))

  // editing: fill in the saved password so it can be seen and changed
  useEffect(() => {
    if (!existing) return
    let live = true
    ;(cred.hasPassword ? reveal(cred.id) : Promise.resolve('')).then((pw) => { if (live) { setPassword(pw || ''); setOriginal(pw || '') } })
    return () => { live = false }
  }, [existing, cred.id, cred.hasPassword, reveal])

  const save = async (e) => {
    e?.preventDefault()
    if (!c.name.trim() || busy || original === null) return
    setBusy(true)
    const { data, error } = await supabase.rpc('save_credential', {
      p_id: cred.id || null, p_name: c.name, p_url: c.url, p_category: c.category, p_username: c.username, p_email: c.email, p_notes: c.notes,
      p_password: existing && password === original ? null : password, // null = unchanged
    })
    setBusy(false)
    if (error) { say(error.message); return }
    say(existing ? 'Saved' : 'Credential added')
    onSaved(toCred(data))
  }

  return (
    <Modal title={existing ? `Edit ${cred.name}` : 'Add credential'} onClose={onClose}
      footer={<><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn blue" onClick={save} disabled={busy || !c.name.trim() || original === null}>{busy ? 'Saving…' : existing ? 'Save' : 'Add credential'}</button></>}>
      <form onSubmit={save} style={{ display: 'contents' }} autoComplete="off">
        <div className="grid2">
          <div className="field"><label>Name</label><input className="input" autoFocus={CAN_AUTOFOCUS && !existing} maxLength={120} value={c.name} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. Instagram, GoDaddy, Figma" /></div>
          <div className="field"><label>Category</label>
            <select className="input" value={c.category} onChange={(e) => set({ category: e.target.value })}>
              {CRED_CATEGORIES.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
            </select>
          </div>
        </div>
        <div className="field"><label>Website or app link</label><input className="input" maxLength={500} value={c.url} onChange={(e) => set({ url: e.target.value })} placeholder="Optional, e.g. instagram.com" /></div>
        <div className="grid2">
          <div className="field"><label>Username</label><input className="input" autoComplete="off" maxLength={200} value={c.username} onChange={(e) => set({ username: e.target.value })} placeholder="Optional" /></div>
          <div className="field"><label>Email</label><input className="input" type="email" autoComplete="off" maxLength={254} value={c.email} onChange={(e) => set({ email: e.target.value })} placeholder="Optional" /></div>
        </div>
        <div className="field"><label>Password</label>
          <div className="cl-pw">
            <input className="input mono" type={show ? 'text' : 'password'} autoComplete="new-password" maxLength={500} value={password} disabled={original === null}
              onChange={(e) => setPassword(e.target.value)} placeholder={original === null ? 'Loading…' : 'Optional'} />
            <button type="button" className="icon-btn" title={show ? 'Hide' : 'Show'} aria-label={show ? 'Hide password' : 'Show password'} onClick={() => setShow((v) => !v)}><IconEye size={16} /></button>
            <button type="button" className="btn ghost sm" onClick={() => { setPassword(makePassword(16)); setShow(true) }}><IconRefresh size={13} />Generate</button>
          </div>
        </div>
        <div className="field"><label>Notes</label><textarea className="textarea" maxLength={2000} value={c.notes} onChange={(e) => set({ notes: e.target.value })} placeholder="Optional: 2FA phone, recovery email, who uses it…" /></div>
        <button type="submit" hidden />
      </form>
    </Modal>
  )
}
