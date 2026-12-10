import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { dmsIn, inboxPeopleIds, lastSeenLabel, unreadDms, useStore } from '../store.jsx'
import { Avatar, EmojiPicker, Linkify, fmtTime, insertAtCursor, useConfirm } from './ui.jsx'
import { IconArrowLeft, IconCheck, IconChecks, IconLock, IconMoreVertical, IconSearch, IconSmile, IconX } from './Icons.jsx'

/** Senders can delete their own private messages for this long (same as channels). */
const DELETE_WINDOW_MS = 5 * 60 * 60 * 1000
const EDIT_WINDOW_MS = 15 * 60 * 1000 // matches edit_dm() in 0016_edit_messages.sql

const tagOf = (u) => (u?.isFounder ? 'Founder' : u?.isOwner ? 'Co-founder' : null)
const RoleTag = ({ user }) => {
  const t = tagOf(user)
  return t ? <span className={`role-tag ${t === 'Founder' ? 'founder' : 'cofounder'}`}>{t}</span> : null
}
const dayLabel = (ms) => {
  const d = new Date(ms)
  const today = new Date()
  const yest = new Date(); yest.setDate(today.getDate() - 1)
  if (d.toDateString() === today.toDateString()) return 'Today'
  if (d.toDateString() === yest.toDateString()) return 'Yesterday'
  return d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' })
}

/** Private one-to-one messages. Only the two people in a conversation can read it. */
export default function Inbox({ ws }) {
  const { state, dispatch, online } = useStore()
  const me = state.me.id
  const [withId, setWithId] = useState(null) // the person whose conversation is open
  // this workspace's private messages only: each workspace is its own private space
  const wsDms = useMemo(() => dmsIn(ws, state.dms), [ws?.id, state.dms]) // eslint-disable-line react-hooks/exhaustive-deps
  const [query, setQuery] = useState('')
  const [text, setText] = useState('')
  const [menuFor, setMenuFor] = useState(null)
  const [emoji, setEmoji] = useState(false)
  const [editing, setEditing] = useState(null) // your message being edited in the composer
  const [replyTo, setReplyTo] = useState(null) // message being replied to
  const [confirmNode, ask] = useConfirm()
  const composerRef = useRef(null)
  const endRef = useRef(null)

  // conversations: everyone you can message, latest chat first
  const people = useMemo(() => {
    const last = {}
    wsDms.forEach((d) => { const other = d.from === me ? d.to : d.from; last[other] = d })
    const allowed = inboxPeopleIds(ws, me) // only this workspace's members
    return state.contacts
      .filter((u) => allowed.has(u.id))
      .map((u) => ({ user: u, last: last[u.id] || null, unread: unreadDms(wsDms, me, u.id) }))
      .sort((a, b) => (b.last?.at || 0) - (a.last?.at || 0) || a.user.name.localeCompare(b.user.name))
  }, [state.contacts, wsDms, me, ws])
  const shown = query.trim()
    ? people.filter((p) => `${p.user.name} ${p.user.email || ''} ${p.user.username || ''}`.toLowerCase().includes(query.trim().toLowerCase()))
    : people

  // switching workspace closes the open chat: each workspace has its own conversations
  useEffect(() => { setWithId(null); setDivider(null) }, [ws?.id])

  const other = withId && (state.users[withId] || state.contacts.find((u) => u.id === withId))
  const thread = useMemo(
    () => (withId ? wsDms.filter((d) => (d.from === me && d.to === withId) || (d.from === withId && d.to === me)) : []),
    [wsDms, withId, me],
  )
  const pending = withId ? unreadDms(wsDms, me, withId) : 0

  // "New messages" divider: first unread message when you opened this chat
  const [divider, setDivider] = useState(null) // { withId, id, count }
  useEffect(() => {
    if (!withId || divider?.withId === withId) return
    const first = thread.find((d) => d.to === me && !d.readAt)
    setDivider({ withId, id: first?.id || null, count: pending })
  }, [withId, pending]) // eslint-disable-line react-hooks/exhaustive-deps

  // mark as read while the page is visible
  useEffect(() => {
    if (!withId || !pending) return
    const mark = () => document.visibilityState === 'visible' && dispatch({ type: 'markDmRead', from: withId, wsId: ws.id })
    mark()
    document.addEventListener('visibilitychange', mark)
    return () => document.removeEventListener('visibilitychange', mark)
  }, [withId, pending]) // eslint-disable-line react-hooks/exhaustive-deps

  // scroll to the newest message
  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }) }, [withId, thread.length])

  // re-render every 30s so Delete disappears after 5 hours
  const [now, setNow] = useState(Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t) }, [])

  // close popups on outside click / Escape
  useEffect(() => {
    if (!menuFor && !emoji) return
    const close = (e) => {
      if (e.type === 'keydown' ? e.key === 'Escape' : !e.target.closest('.msg-menu, .composer-emoji')) { setMenuFor(null); setEmoji(false) }
    }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', close)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close) }
  }, [menuFor, emoji])

  const open = (id) => { setWithId(id); setText(''); setMenuFor(null); setEmoji(false) }

  const focusComposer = () => requestAnimationFrame(() => { const el = composerRef.current; if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length) } })
  const startReply = (d) => {
    setMenuFor(null)
    if (editing) { setEditing(null); setText('') }
    setReplyTo(d)
    focusComposer()
  }
  const jumpTo = (id) => {
    const el = document.getElementById(`d-${id}`)
    if (!el) return
    el.scrollIntoView({ block: 'center', behavior: 'smooth' })
    el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash')
  }
  const whoName = (id) => (id === me ? 'You' : (state.users[id] || state.contacts.find((u) => u.id === id))?.name || 'Them')
  const startEdit = (d) => {
    setMenuFor(null)
    setReplyTo(null)
    setEditing(d)
    setText(d.text)
    requestAnimationFrame(() => { const el = composerRef.current; if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length) } })
  }
  const cancelEdit = () => { setEditing(null); setText('') }
  // switching conversation cancels an edit in progress
  useEffect(() => { setEditing((e) => (e ? null : e)); setReplyTo(null) }, [withId])

  const send = async (e) => {
    e?.preventDefault()
    const body = text.trim()
    if (!body || !withId) return
    if (editing) {
      const d = editing
      setEditing(null)
      setText('')
      if (body === d.text) return
      const ok = await dispatch({ type: 'editDm', id: d.id, text: body })
      if (!ok) { setEditing(d); setText(body) }
      return
    }
    setText('')
    setDivider({ withId, id: null, count: 0 })
    const reply = replyTo
    setReplyTo(null)
    const ok = await dispatch({ type: 'sendDm', wsId: ws.id, to: withId, text: body, replyTo: reply?.id })
    if (!ok) { setText(body); setReplyTo(reply) }
  }

  const remove = async (d) => {
    setMenuFor(null)
    if (await ask({ title: 'Delete message?', message: `It will be removed for you and ${other?.name || 'them'}. This can’t be undone.` }))
      dispatch({ type: 'deleteDm', id: d.id })
  }

  return (
    <div className={`inbox ${withId ? 'has-open' : ''}`}>
      <aside className="inbox-side">
        <div className="inbox-side-head">
          <span className="eyebrow">Inbox</span>
          <span className="muted inbox-private"><IconLock size={12} /> Private</span>
        </div>
        <label className="inbox-search">
          <IconSearch size={15} />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search people" aria-label="Search people" />
        </label>
        <div className="inbox-list">
          {shown.map(({ user: u, last, unread }) => (
            <button key={u.id} className={`inbox-item ${u.id === withId ? 'active' : ''} ${unread ? 'unread' : ''}`} onClick={() => open(u.id)}>
              <Avatar user={u} />
              <span className="inbox-item-main">
                <span className="inbox-item-top">
                  <b>{u.name}</b>
                  {last && <time>{fmtTime(last.at).split(' · ')[0]}</time>}
                </span>
                <span className="inbox-item-bottom">
                  <span className="preview">
                    {last ? <>{last.from === me && <span className="you">You: </span>}{last.text}</> : <span className="muted">{tagOf(u) || 'Teammate'} · say hi</span>}
                  </span>
                  {unread > 0 && <span className="unread-ct" title={`${unread} unread`}>{unread}</span>}
                </span>
              </span>
            </button>
          ))}
          {shown.length === 0 && (
            <p className="muted" style={{ fontSize: 13, padding: '8px 6px' }}>
              {people.length ? 'Nobody matches that search.' : 'Nobody to message yet. You can message anyone you share a workspace with.'}
            </p>
          )}
        </div>
      </aside>

      {other ? (
        <section className="chat">
          <div className="chat-head inbox-head">
            <button className="icon-btn inbox-back" onClick={() => setWithId(null)} aria-label="Back to Inbox"><IconArrowLeft size={18} /></button>
            <Avatar user={other} />
            <div style={{ minWidth: 0, flex: 1 }}>
              <div className="name-line inbox-who"><b>{other.name}</b><RoleTag user={other} /></div>
              <p>
                <span className={`status-line ${online.has(other.id) ? 'on' : ''}`}>{online.has(other.id) ? 'Online' : lastSeenLabel(state.users[other.id]?.lastSeen)}</span>
                <span className="inbox-private-note"><IconLock size={11} /> Private · only you two</span>
              </p>
            </div>
          </div>

          <div className="msgs">
            {thread.length === 0 && (
              <div className="muted" style={{ margin: 'auto', textAlign: 'center', maxWidth: 320 }}>
                <div style={{ font: '400 40px/1 var(--display)', color: 'var(--blue)', textTransform: 'uppercase' }}>Say hello</div>
                <p>Messages here are private between you and {other.name}. Nobody else can read them.</p>
              </div>
            )}
            {thread.map((d, i) => {
              const mine = d.from === me
              const newDay = i === 0 || new Date(thread[i - 1].at).toDateString() !== new Date(d.at).toDateString()
              const canDelete = mine && now - d.at < DELETE_WINDOW_MS
              const canEdit = mine && now - d.at < EDIT_WINDOW_MS
              const quoted = d.replyTo && thread.find((x) => x.id === d.replyTo)
              return (
                <Fragment key={d.id}>
                  {newDay && <div className="day-sep"><span>{dayLabel(d.at)}</span></div>}
                  {divider?.withId === withId && divider.id === d.id && (
                    <div className="new-divider" role="separator"><span>{divider.count} new message{divider.count === 1 ? '' : 's'}</span></div>
                  )}
                  <div id={`d-${d.id}`} className={`msg ${mine ? 'mine' : 'theirs'} ${editing?.id === d.id ? 'editing' : ''} ${menuFor === d.id ? 'menu-open' : ''} ${i < 2 ? 'near-top' : ''}`}>
                    <div className="bubble">
                      {true && (
                        <div className="meta">
                          <span className="msg-menu">
                            <button className="msg-dots" aria-label="Message options" aria-haspopup="menu" aria-expanded={menuFor === d.id}
                              onClick={() => setMenuFor(menuFor === d.id ? null : d.id)}><IconMoreVertical size={15} /></button>
                            {menuFor === d.id && (
                              <div className={`menu ${mine ? 'right' : ''} ${i >= thread.length - 2 && thread.length > 2 ? 'up' : ''}`} role="menu">
                                <button role="menuitem" onClick={() => startReply(d)}>Reply</button>
                                {canEdit && <button role="menuitem" onClick={() => startEdit(d)}>Edit</button>}
                                {canDelete && <button role="menuitem" className="danger" onClick={() => remove(d)}>Delete</button>}
                              </div>
                            )}
                          </span>
                        </div>
                      )}
                      {quoted && (
                        <button type="button" className="quote" onClick={() => jumpTo(quoted.id)}>
                          <b>{whoName(quoted.from)}</b>
                          <span>{quoted.text}</span>
                        </button>
                      )}
                      {d.replyTo && !quoted && <div className="quote"><span>Replying to an earlier message</span></div>}
                      <p><Linkify text={d.text} /></p>
                      <div className="stamp">
                        {d.editedAt && <span className="edited">edited</span>}
                        <time>{new Date(d.at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}</time>
                        {mine && (
                          <span className={`ticks ${d.readAt ? 'all' : ''}`} title={d.readAt ? `Seen ${fmtTime(d.readAt)}` : 'Sent, not seen yet'}
                            aria-label={d.readAt ? 'Seen' : 'Sent'}>{d.readAt ? <IconChecks size={14} /> : <IconCheck size={13} />}</span>
                        )}
                      </div>
                    </div>
                  </div>
                </Fragment>
              )
            })}
            <div ref={endRef} />
          </div>

          <div className="composer">
            {replyTo && !editing && (
              <div className="edit-bar reply-bar">
                <span><b>Replying to {replyTo.from === me ? 'yourself' : whoName(replyTo.from)}</b>{replyTo.text}</span>
                <button type="button" className="reply-x" aria-label="Cancel reply" title="Cancel reply" onClick={() => setReplyTo(null)}><IconX size={16} /></button>
              </div>
            )}
            {editing && (
              <div className="edit-bar">
                <span><b>Editing message</b>{editing.text}</span>
                <button type="button" className="btn ghost sm" onClick={cancelEdit}>Cancel</button>
              </div>
            )}
            <form onSubmit={send}>
              <span className="composer-emoji">
                <button type="button" className="emoji-btn" aria-label="Insert emoji" aria-expanded={emoji} onClick={() => setEmoji((v) => !v)}><IconSmile size={18} /></button>
                {emoji && <EmojiPicker className="up" onPick={(e) => setText((t) => insertAtCursor(composerRef.current, t, e))} />}
              </span>
              <textarea ref={composerRef} rows={1} value={text} maxLength={4000}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) send(e); else if (e.key === 'Escape') { if (editing) cancelEdit(); else setReplyTo(null) } }}
                placeholder={`Message ${other.name}`} />
              <button className="btn blue sm" type="submit" disabled={!text.trim()}>{editing ? 'Save' : 'Send'}</button>
            </form>
            <div className="as">Enter to send · Shift+Enter for a new line</div>
          </div>
        </section>
      ) : (
        <div className="zero inbox-empty">
          <div>
            <h1 style={{ fontSize: 56 }}>Inbox</h1>
            <p>Pick someone to message. Conversations are private: only the two of you can read them.</p>
          </div>
        </div>
      )}
      {confirmNode}
    </div>
  )
}
