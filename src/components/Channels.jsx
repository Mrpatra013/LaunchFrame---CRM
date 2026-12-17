import { Fragment, useEffect, useRef, useState } from 'react'
import { can, roleTag, roleTagClass, unseenIn, useStore } from '../store.jsx'
import { Avatar, CAN_AUTOFOCUS, EmojiPicker, Modal, MessageText, QUICK_REACTIONS, dayLabel, fmtTime, insertAtCursor, mentionAtCursor, useConfirm } from './ui.jsx'
import { IconBuilding, IconCheck, IconChecks, IconHash, IconLock, IconMoreVertical, IconPlus, IconSmile, IconStar, IconX } from './Icons.jsx'

/** Teammates can delete their own messages for this long; the owner can delete any message, any time. */
const DELETE_WINDOW_MS = 5 * 60 * 60 * 1000
const EDIT_WINDOW_MS = 15 * 60 * 1000 // matches edit_message() in 0016_edit_messages.sql

/** Members who can read a channel: same rule as public.channel_visible() (migration 0024).
 * Work: everyone. Founders: the founders and the client. Others: never the client; private ones for
 * the owner + teammates allowed to manage channels. */
const audienceOf = (ws, channel) => ws.members.filter((m) => {
  if (channel.kind === 'work') return true
  if (channel.kind === 'founders') return m.role === 'owner' || m.role === 'client'
  if (m.role === 'client') return false
  return !channel.private || m.role === 'owner' || m.perms?.manageChannels
})

/** Work and Founders (client workspaces) show as names, not #slugs. */
export const channelLabel = (c) => (c?.kind === 'work' ? 'Work' : c?.kind === 'founders' ? 'Founders' : c?.name)
const ChannelIcon = ({ c, size = 15 }) =>
  c.kind === 'work' ? <IconBuilding size={size} /> : c.kind === 'founders' ? <IconStar size={size} /> : c.private ? <IconLock size={size - 1} /> : <IconHash size={size} />

/** `only`: 'work' | 'founders' shows just that channel, with no channel list (the client's tabs). */
export default function Channels({ ws, only }) {
  const { state, dispatch } = useStore()
  const me = state.me.id
  const [activeId, setActiveId] = useState(() => (only ? ws.channels.find((c) => c.kind === only)?.id : (ws.channels.find((c) => c.kind === 'work') || ws.channels[0])?.id))
  const [creating, setCreating] = useState(false)
  const [text, setText] = useState('')
  const [menuFor, setMenuFor] = useState(null) // message id whose ⋮ menu is open
  const [reactFor, setReactFor] = useState(null) // { id, full } message whose reaction bar is open
  const [composerEmoji, setComposerEmoji] = useState(false)
  const composerRef = useRef(null)
  const [infoFor, setInfoFor] = useState(null) // message shown in the Info panel
  const [editing, setEditing] = useState(null) // your message being edited in the composer
  const [replyTo, setReplyTo] = useState(null) // message being replied to
  const [mention, setMention] = useState(null) // { start, query } while typing @name
  const [mentionIdx, setMentionIdx] = useState(0)
  const [renaming, setRenaming] = useState(false)
  const [chanMenu, setChanMenu] = useState(false) // channel ⋮ menu (Rename / Delete)
  // "New messages" divider: the first message you hadn't seen when you opened the channel.
  // It stays put while you're in the channel (like WhatsApp) and resets when you switch or reply.
  const [divider, setDivider] = useState(null) // { channelId, messageId, count }
  const [confirmNode, ask] = useConfirm()
  const endRef = useRef(null)

  const channel = only ? ws.channels.find((c) => c.kind === only) : (ws.channels.find((c) => c.id === activeId) || ws.channels[0])
  const manage = can(ws, 'manageChannels')
  const isOwner = ws.myRole === 'owner'
  const special = channel && channel.kind !== 'normal' // Work and Founders keep their name and can't be deleted
  const canRename = (can(ws, 'renameChannels') || manage) && !special

  // re-render every 30s so Delete disappears once a message passes 5 hours
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(t)
  }, [])
  const canDelete = (m) => isOwner || (m.userId === me && now - m.at < DELETE_WINDOW_MS)
  const canInfo = (m) => isOwner || m.userId === me
  const canEdit = (m) => m.userId === me && now - m.at < EDIT_WINDOW_MS
  const unseenByMe = (c) => unseenIn(c, me)

  // mark the open channel as seen while the page is visible
  const pending = channel ? unseenByMe(channel) : 0

  // place the divider before the first unseen message (computed before reads are recorded)
  useEffect(() => {
    if (!channel) return
    if (divider?.channelId === channel.id) return
    const first = channel.messages.find((m) => m.userId !== me && !m.reads.some((r) => r.userId === me))
    setDivider(first ? { channelId: channel.id, messageId: first.id, count: pending } : { channelId: channel.id, messageId: null, count: 0 })
  }, [channel?.id, pending]) // eslint-disable-line react-hooks/exhaustive-deps
  // new messages arriving while you're away from the tab get a divider too
  useEffect(() => {
    if (channel && divider?.channelId === channel.id && !divider.messageId && pending && document.visibilityState !== 'visible') {
      const first = channel.messages.find((m) => m.userId !== me && !m.reads.some((r) => r.userId === me))
      if (first) setDivider({ channelId: channel.id, messageId: first.id, count: pending })
    }
  }, [pending]) // eslint-disable-line react-hooks/exhaustive-deps

  // scroll: to the divider when opening a channel with unread messages, otherwise to the bottom
  const dividerRef = useRef(null)
  const scrolledFor = useRef(null)
  useEffect(() => {
    if (!channel || divider?.channelId !== channel.id) return
    if (scrolledFor.current !== channel.id && dividerRef.current) {
      dividerRef.current.scrollIntoView({ block: 'center' })
    } else {
      endRef.current?.scrollIntoView({ block: 'end' })
    }
    scrolledFor.current = channel.id
  }, [channel?.id, channel?.messages.length, divider?.channelId]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!channel || !pending) return
    const mark = () => document.visibilityState === 'visible' && dispatch({ type: 'markRead', wsId: ws.id, channelId: channel.id })
    mark()
    document.addEventListener('visibilitychange', mark)
    return () => document.removeEventListener('visibilitychange', mark)
  }, [channel?.id, pending]) // eslint-disable-line react-hooks/exhaustive-deps

  // close the ⋮ menus on outside click / Escape
  useEffect(() => { setChanMenu(false) }, [channel?.id])
  useEffect(() => {
    if (!menuFor && !chanMenu && !reactFor && !composerEmoji) return
    const close = (e) => {
      if (e.type === 'keydown' ? e.key === 'Escape' : !e.target.closest('.msg-menu, .chan-menu, .react-wrap, .composer-emoji')) { setMenuFor(null); setChanMenu(false); setReactFor(null); setComposerEmoji(false) }
    }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', close)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close) }
  }, [menuFor, chanMenu, reactFor, composerEmoji])

  const react = (messageId, emoji) => { setReactFor(null); dispatch({ type: 'react', wsId: ws.id, messageId, emoji }) }

  const focusComposer = () => requestAnimationFrame(() => { const el = composerRef.current; if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length) } })
  const startReply = (m) => {
    setMenuFor(null)
    if (editing) { setEditing(null); setText('') }
    setReplyTo(m)
    focusComposer()
  }
  // tapping a quote scrolls to the original and flashes it
  const jumpTo = (id) => {
    const el = document.getElementById(`m-${id}`)
    if (!el) return
    el.scrollIntoView({ block: 'center', behavior: 'smooth' })
    el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash')
  }
  const startEdit = (m) => {
    setMenuFor(null)
    setReplyTo(null)
    setEditing(m)
    setText(m.text)
    requestAnimationFrame(() => { const el = composerRef.current; if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length) } })
  }
  const cancelEdit = () => { setEditing(null); setText('') }
  // leaving the channel cancels an edit in progress
  useEffect(() => { setEditing((e) => (e ? null : e)); setReplyTo(null) }, [channel?.id])

  const send = async (e) => {
    e?.preventDefault()
    const body = text.trim()
    if (!body || !channel) return
    if (editing) {
      const m = editing
      setEditing(null)
      setText('')
      if (body === m.text) return
      const ok = await dispatch({ type: 'editMessage', wsId: ws.id, messageId: m.id, text: body })
      if (!ok) { setEditing(m); setText(body) }
      return
    }
    setText('')
    setDivider({ channelId: channel.id, messageId: null, count: 0 }) // replying clears "New messages"
    const reply = replyTo
    setReplyTo(null)
    const ok = await dispatch({ type: 'postMessage', wsId: ws.id, channelId: channel.id, text: body, replyTo: reply?.id })
    if (!ok) { setText(body); setReplyTo(reply) }
  }

  const deleteMessage = async (m) => {
    setMenuFor(null)
    const ok = await ask({
      title: 'Delete message?',
      message: m.userId === me ? 'It will be removed for everyone. This can’t be undone.' : `This removes ${state.users[m.userId]?.name || 'their'}’s message for everyone. This can’t be undone.`,
    })
    if (ok) dispatch({ type: 'deleteMessage', wsId: ws.id, messageId: m.id })
  }

  const deleteChannel = async () => {
    const ok = await ask({ title: `Delete #${channel.name}?`, message: 'The channel and all its messages are deleted for everyone. This can’t be undone.', confirmLabel: 'Delete channel' })
    if (ok) dispatch({ type: 'deleteChannel', wsId: ws.id, channelId: channel.id })
  }

  const audience = channel ? audienceOf(ws, channel) : []
  // @mentions: anyone in this workspace (highlighting); the picker offers people who can see this channel
  const people = ws.members.map((m) => ({ id: m.userId, name: state.users[m.userId]?.name })).filter((p) => p.name)
  const mentionable = audience.filter((a) => a.userId !== me).map((a) => state.users[a.userId]).filter(Boolean)
  const q = mention?.query.toLowerCase() || ''
  const suggestions = mention
    ? mentionable
      .filter((u) => !q || u.name.toLowerCase().includes(q) || u.username?.toLowerCase().startsWith(q))
      .sort((a, b) => Number(!a.name.toLowerCase().startsWith(q)) - Number(!b.name.toLowerCase().startsWith(q)) || a.name.localeCompare(b.name))
      .slice(0, 6)
    : []
  const trackMention = (el) => { const m = mentionAtCursor(el.value, el.selectionStart); setMention(m); if (!m) setMentionIdx(0) }
  const pickMention = (u) => {
    const el = composerRef.current
    const caret = el?.selectionStart ?? text.length
    const next = `${text.slice(0, mention.start)}@${u.name} ${text.slice(caret)}`
    const pos = mention.start + u.name.length + 2
    setText(next)
    setMention(null)
    setMentionIdx(0)
    requestAnimationFrame(() => { if (el) { el.focus(); el.setSelectionRange(pos, pos) } })
  }

  return (
    <>
      {!only && <aside className="chan-side">
        <div className="row" style={{ justifyContent: 'space-between', padding: '0 6px 8px' }}>
          <span className="eyebrow">Channels</span>
          {manage && <button className="icon-btn" title="New channel" aria-label="New channel" onClick={() => setCreating(true)}><IconPlus size={16} /></button>}
        </div>
        {ws.channels.map((c) => {
          const unread = c.id === channel?.id ? 0 : unseenByMe(c)
          return (
            <button key={c.id} className={`chan-btn ${c.id === channel?.id ? 'active' : ''} ${unread ? 'unread' : ''}`} onClick={() => setActiveId(c.id)}>
              <span className="hash"><ChannelIcon c={c} /></span>
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{channelLabel(c)}</span>
              {unread > 0 && <span className="unread-ct" title={`${unread} unread`}>{unread}</span>}
            </button>
          )
        })}
        {manage && <button className="chan-btn" onClick={() => setCreating(true)} style={{ color: 'var(--blue)', fontWeight: 600 }}><span className="hash"><IconPlus size={15} /></span><span>Add channel</span></button>}
      </aside>}

      {channel ? (
        <section className="chat">
          <div className="chat-head">
            <div style={{ minWidth: 0 }}>
              <div className="chan-title">
                <h3><ChannelIcon c={channel} size={19} /><span>{channelLabel(channel)}</span></h3>
                {(canRename || (manage && !special)) && (
                  <span className="chan-menu">
                    <button className="chan-dots" aria-label="Channel options" aria-haspopup="menu" aria-expanded={chanMenu}
                      onClick={() => setChanMenu((v) => !v)}><IconMoreVertical size={17} /></button>
                    {chanMenu && (
                      <div className="menu" role="menu">
                        {canRename && <button role="menuitem" onClick={() => { setChanMenu(false); setRenaming(true) }}>Rename</button>}
                        {manage && !special && <button role="menuitem" className="danger" onClick={() => { setChanMenu(false); deleteChannel() }}>Delete</button>}
                      </div>
                    )}
                  </span>
                )}
              </div>
              <p>{channel.topic || 'No topic'}{channel.kind === 'founders' ? ' · Only you and the founders' : channel.private ? ' · Private' : ''}</p>
            </div>
          </div>

          <div className="msgs">
            {channel.messages.length === 0 && (
              <div className="muted" style={{ margin: 'auto', textAlign: 'center' }}>
                <div style={{ font: '400 40px/1 var(--display)', color: 'var(--blue)', textTransform: 'uppercase' }}>Say hello</div>
                <p>This is the very beginning of {special ? channelLabel(channel) : `#${channel.name}`}.</p>
              </div>
            )}
            {channel.messages.map((m, i) => {
              const u = state.users[m.userId]
              const mine = m.userId === me
              const others = audience.filter((a) => a.userId !== m.userId)
              const seen = m.reads.filter((r) => others.some((o) => o.userId === r.userId)).length
              const showMenu = !m.pending // Reply is always there (once it's saved)
              const quoted = m.replyTo && channel.messages.find((x) => x.id === m.replyTo)
              const isFirstNew = divider?.channelId === channel.id && divider.messageId === m.id
              const newDay = i === 0 || new Date(channel.messages[i - 1].at).toDateString() !== new Date(m.at).toDateString()
              return (
                <Fragment key={m.id}>
                {newDay && <div className="day-sep"><span>{dayLabel(m.at)}</span></div>}
                {isFirstNew && (
                  <div className="new-divider" ref={dividerRef} role="separator">
                    <span>{divider.count} new message{divider.count === 1 ? '' : 's'}</span>
                  </div>
                )}
                <div id={`m-${m.id}`} className={`msg ${mine ? 'mine' : 'theirs'} ${editing?.id === m.id ? 'editing' : ''} ${menuFor === m.id || reactFor?.id === m.id ? 'menu-open' : ''} ${m.reactions.length ? 'has-reacts' : ''} ${i < 2 ? 'near-top' : ''} ${m.pending ? 'pending' : ''}`}>
                  {!mine && <Avatar user={u} />}
                  <div className="bubble">
                    <div className="meta">
                      {!mine && <b>{u?.name || 'Former member'}</b>}
                      {!mine && (() => { const mem = ws.members.find((x) => x.userId === m.userId); const t = mem && roleTag(ws, mem); return t && <span className={`role-tag ${roleTagClass(t)}`}>{t}</span> })()}
                      {showMenu && (
                        <span className="msg-menu">
                          <button className="msg-dots" aria-label="Message options" aria-haspopup="menu" aria-expanded={menuFor === m.id}
                            onClick={() => setMenuFor(menuFor === m.id ? null : m.id)}><IconMoreVertical size={15} /></button>
                          {menuFor === m.id && (
                            <div className={`menu ${mine ? 'right' : ''} ${i >= channel.messages.length - 2 && channel.messages.length > 2 ? 'up' : ''}`} role="menu">
                              <button role="menuitem" onClick={() => startReply(m)}>Reply</button>
                              {canInfo(m) && <button role="menuitem" onClick={() => { setMenuFor(null); setInfoFor(m) }}>Info</button>}
                              {canEdit(m) && <button role="menuitem" onClick={() => startEdit(m)}>Edit</button>}
                              {canDelete(m) && <button role="menuitem" className="danger" onClick={() => deleteMessage(m)}>Delete</button>}
                            </div>
                          )}
                        </span>
                      )}
                    </div>
                    {quoted && (
                      <button type="button" className="quote" onClick={() => jumpTo(quoted.id)}>
                        <b>{quoted.userId === me ? 'You' : state.users[quoted.userId]?.name || 'Former member'}</b>
                        <span>{quoted.text}</span>
                      </button>
                    )}
                    {m.replyTo && !quoted && <div className="quote"><span>Replying to an earlier message</span></div>}
                    <p><MessageText text={m.text} people={people} me={me} /></p>
                    <div className="stamp">
                      {m.editedAt && <span className="edited">edited</span>}
                      <time>{new Date(m.at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}</time>
                      {mine && <Ticks seen={seen} total={others.length} />}
                    </div>
                    {m.reactions.length > 0 && <Reactions reactions={m.reactions} me={me} users={state.users} onToggle={(e) => react(m.id, e)} />}
                  </div>
                  {!m.pending && <span className="react-wrap">
                    <button className="react-btn" aria-label="React to message" title="React" aria-expanded={reactFor?.id === m.id}
                      onClick={() => setReactFor(reactFor?.id === m.id ? null : { id: m.id, full: false })}><IconSmile size={17} /></button>
                    {reactFor?.id === m.id && (
                      reactFor.full
                        ? <EmojiPicker className={`react-picker ${mine ? 'right' : ''} ${i >= channel.messages.length - 3 && channel.messages.length > 3 ? 'up' : ''}`} onPick={(e) => react(m.id, e)} />
                        : (
                          <div className={`react-bar ${mine ? 'right' : ''}`} role="menu">
                            {QUICK_REACTIONS.map((e) => (
                              <button key={e} role="menuitem" aria-label={`React ${e}`}
                                className={m.reactions.some((r) => r.userId === me && r.emoji === e) ? 'on' : ''}
                                onClick={() => react(m.id, e)}>{e}</button>
                            ))}
                            <button role="menuitem" className="more" aria-label="More emoji" onClick={() => setReactFor({ id: m.id, full: true })}><IconPlus size={15} /></button>
                          </div>
                        )
                    )}
                  </span>}
                </div>
                </Fragment>
              )
            })}
            <div ref={endRef} />
          </div>

          <div className="composer">
            {replyTo && !editing && (
              <div className="edit-bar reply-bar">
                <span><b>Replying to {replyTo.userId === me ? 'yourself' : state.users[replyTo.userId]?.name || 'Former member'}</b>{replyTo.text}</span>
                <button type="button" className="reply-x" aria-label="Cancel reply" title="Cancel reply" onClick={() => setReplyTo(null)}><IconX size={16} /></button>
              </div>
            )}
            {editing && (
              <div className="edit-bar">
                <span><b>Editing message</b>{editing.text}</span>
                <button type="button" className="btn ghost sm" onClick={cancelEdit}>Cancel</button>
              </div>
            )}
            {suggestions.length > 0 && (
              <div className="mention-pop" role="listbox" aria-label="Mention someone">
                {suggestions.map((u, i) => (
                  <button key={u.id} type="button" role="option" aria-selected={i === Math.min(mentionIdx, suggestions.length - 1)}
                    className={i === Math.min(mentionIdx, suggestions.length - 1) ? 'on' : ''}
                    onMouseDown={(e) => { e.preventDefault(); pickMention(u) }} onMouseEnter={() => setMentionIdx(i)}>
                    <Avatar user={u} size="sm" status={false} />
                    <span>{u.name}</span>
                  </button>
                ))}
              </div>
            )}
            <form onSubmit={send}>
              <span className="composer-emoji">
                <button type="button" className="emoji-btn" aria-label="Insert emoji" aria-expanded={composerEmoji} onClick={() => setComposerEmoji((v) => !v)}><IconSmile size={18} /></button>
                {composerEmoji && <EmojiPicker className="up" onPick={(e) => setText((t) => insertAtCursor(composerRef.current, t, e))} />}
              </span>
              <textarea
                ref={composerRef}
                rows={1}
                value={text}
                onChange={(e) => { setText(e.target.value); trackMention(e.target) }}
                onSelect={(e) => trackMention(e.target)}
                onBlur={() => setTimeout(() => setMention(null), 150)}
                onKeyDown={(e) => {
                  if (suggestions.length) {
                    if (e.key === 'ArrowDown') { e.preventDefault(); setMentionIdx((i) => (i + 1) % suggestions.length); return }
                    if (e.key === 'ArrowUp') { e.preventDefault(); setMentionIdx((i) => (i - 1 + suggestions.length) % suggestions.length); return }
                    if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') { e.preventDefault(); pickMention(suggestions[Math.min(mentionIdx, suggestions.length - 1)]); return }
                    if (e.key === 'Escape') { e.preventDefault(); setMention(null); return }
                  }
                  if (e.key === 'Enter' && !e.shiftKey) send(e); else if (e.key === 'Escape') { if (editing) cancelEdit(); else setReplyTo(null) }
                }}
                placeholder={`Message ${special ? channelLabel(channel) : `#${channel.name}`} · @ to mention`}
              />
              <button className="btn blue sm" type="submit" disabled={!text.trim()}>{editing ? 'Save' : 'Send'}</button>
            </form>
            <div className="as">Enter to send · Shift+Enter for a new line</div>
          </div>
        </section>
      ) : (
        <div className="zero"><div><h1 style={{ fontSize: 64 }}>No channels</h1>{manage && <button className="btn blue" onClick={() => setCreating(true)}><IconPlus size={15} />Create a channel</button>}</div></div>
      )}

      {infoFor && channel && (
        <MessageInfo
          message={channel.messages.find((m) => m.id === infoFor.id) || infoFor}
          audience={audience.filter((a) => a.userId !== infoFor.userId)}
          users={state.users}
          onClose={() => setInfoFor(null)}
        />
      )}
      {confirmNode}
      {renaming && channel && (
        <RenameChannel
          ws={ws}
          channel={channel}
          onClose={() => setRenaming(false)}
          onSave={async (name) => { if (await dispatch({ type: 'renameChannel', wsId: ws.id, channelId: channel.id, name })) setRenaming(false) }}
        />
      )}

      {creating && (
        <NewChannel
          ws={ws}
          onClose={() => setCreating(false)}
          onCreate={async (data) => {
            const id = await dispatch({ type: 'createChannel', wsId: ws.id, ...data })
            if (id) { setActiveId(id); setCreating(false) }
          }}
        />
      )}
    </>
  )
}

/** Reaction chips under a message: one per emoji with a count; tap to add/remove yours. */
function Reactions({ reactions, me, users, onToggle }) {
  const groups = []
  reactions.forEach((r) => {
    let g = groups.find((x) => x.emoji === r.emoji)
    if (!g) groups.push((g = { emoji: r.emoji, who: [] }))
    g.who.push(r.userId)
  })
  return (
    <div className="reacts">
      {groups.map((g) => {
        const mineToo = g.who.includes(me)
        const names = g.who.map((id) => (id === me ? 'You' : users[id]?.name || 'Former member')).join(', ')
        return (
          <button key={g.emoji} type="button" className={`react-chip ${mineToo ? 'on' : ''}`} title={`${names}${mineToo ? ' · tap to remove' : ''}`}
            aria-label={`${g.emoji} ${g.who.length}: ${names}`} onClick={() => onToggle(g.emoji)}>
            <span>{g.emoji}</span>{g.who.length > 1 && <b>{g.who.length}</b>}
          </button>
        )
      })}
    </div>
  )
}

/** ✓ sent · grey ✓✓ seen by some · blue ✓✓ seen by everyone */
function Ticks({ seen, total }) {
  const all = total > 0 && seen >= total
  const label = total === 0 ? 'Sent' : all ? 'Seen by everyone' : seen > 0 ? `Seen by ${seen} of ${total}` : 'Sent, not seen yet'
  return <span className={`ticks ${all ? 'all' : ''}`} title={label} aria-label={label}>{seen > 0 ? <IconChecks size={14} /> : <IconCheck size={13} />}</span>
}

function MessageInfo({ message, audience, users, onClose }) {
  const readAt = Object.fromEntries(message.reads.map((r) => [r.userId, r.at]))
  const seen = audience.filter((a) => readAt[a.userId]).sort((a, b) => readAt[b.userId] - readAt[a.userId])
  const notSeen = audience.filter((a) => !readAt[a.userId])
  const Row = ({ id, right }) => (
    <div className="info-row">
      <div className="person"><Avatar user={users[id]} /><div><b>{users[id]?.name || 'Former member'}</b><span>{users[id]?.email}</span></div></div>
      <span className="mono muted" style={{ fontSize: 12 }}>{right}</span>
    </div>
  )
  return (
    <Modal title="Message info" onClose={onClose}>
      <div className="info-bubble">
        <p>{message.text}</p>
        <time>Sent {fmtTime(message.at)}</time>
      </div>
      <div className="info-sec">
        <h4><span className="ticks all"><IconChecks size={14} /></span> Seen by <span className="muted">{seen.length}</span></h4>
        {seen.length ? seen.map((a) => <Row key={a.userId} id={a.userId} right={fmtTime(readAt[a.userId])} />)
          : <p className="muted" style={{ margin: 0, fontSize: 13 }}>Nobody yet.</p>}
      </div>
      <div className="info-sec">
        <h4><span className="ticks"><IconCheck size={13} /></span> Not seen yet <span className="muted">{notSeen.length}</span></h4>
        {notSeen.length ? notSeen.map((a) => <Row key={a.userId} id={a.userId} right="—" />)
          : <p className="muted" style={{ margin: 0, fontSize: 13 }}>{audience.length ? 'Everyone has seen it.' : 'Nobody else is in this channel yet.'}</p>}
      </div>
    </Modal>
  )
}

function RenameChannel({ ws, channel, onClose, onSave }) {
  const [name, setName] = useState(channel.name)
  const [busy, setBusy] = useState(false)
  const slug = name.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)
  const taken = ws.channels.some((c) => c.name === slug && c.id !== channel.id)
  const unchanged = slug === channel.name
  const submit = async () => {
    if (!slug || taken || unchanged || busy) return
    setBusy(true)
    await onSave(slug)
    setBusy(false)
  }
  return (
    <Modal title={`Rename #${channel.name}`} onClose={onClose}
      footer={<><button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn blue" onClick={submit} disabled={!slug || taken || unchanged || busy}>{busy ? 'Saving…' : 'Rename'}</button></>}>
      <div className="field">
        <label>New name</label>
        <input className="input" autoFocus={CAN_AUTOFOCUS} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && submit()} maxLength={60} />
        {slug && !unchanged && <span className="mono muted" style={{ fontSize: 12 }}>{taken ? `#${slug} already exists` : `Will be #${slug}`}</span>}
      </div>
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>Messages stay as they are. Everyone sees the new name right away.</p>
    </Modal>
  )
}

function NewChannel({ ws, onClose, onCreate }) {
  const [name, setName] = useState('')
  const [topic, setTopic] = useState('')
  const [isPrivate, setPrivate] = useState(false)
  const slug = name.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  const taken = ws.channels.some((c) => c.name === slug)
  const submit = () => slug && !taken && onCreate({ name: slug, topic: topic.trim(), private: isPrivate })
  return (
    <Modal
      title="New channel"
      onClose={onClose}
      footer={<><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn blue" onClick={submit} disabled={!slug || taken}>Create channel</button></>}
    >
      <div className="field">
        <label>Name</label>
        <input className="input" autoFocus={CAN_AUTOFOCUS} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && submit()} placeholder="e.g. client-nova, design-crit" />
        {slug && <span className="mono muted" style={{ fontSize: 12 }}>{taken ? `#${slug} already exists` : `Will be #${slug}`}</span>}
      </div>
      <div className="field">
        <label>Topic</label>
        <input className="input" value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="What's this channel about?" />
      </div>
      <label className="check">
        <input type="checkbox" checked={isPrivate} onChange={(e) => setPrivate(e.target.checked)} />
        Private: only you and teammates allowed to manage channels see it
      </label>
    </Modal>
  )
}
