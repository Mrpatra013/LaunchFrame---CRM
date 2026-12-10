import { useEffect, useState } from 'react'
import { initials, lastSeenLabel, useStore } from '../store.jsx'
import { IconX } from './Icons.jsx'

export const CAN_AUTOFOCUS = typeof window !== 'undefined' && !window.matchMedia?.('(pointer: coarse)').matches

const ALTS = ['', 'alt1', 'alt2', 'alt3']
const hash = (s = '') => [...s].reduce((a, c) => a + c.charCodeAt(0), 0)

/** Round initials avatar with a ClickUp-style status dot: green = online, grey = offline. */
export function Avatar({ user, size = '', invited = false, status = true }) {
  const store = useStore()
  if (!user) return <span className={`avatar ${size} invited`}>?</span>
  const alt = invited ? 'invited' : ALTS[hash(user.id) % ALTS.length]
  const online = !!store?.online?.has(user.id)
  const seen = store?.state?.users?.[user.id]?.lastSeen ?? user.lastSeen
  return (
    <span className={`avatar ${size} ${alt}`} title={status ? `${user.name} · ${online ? 'Online' : lastSeenLabel(seen)}` : user.name}>
      {initials(user.name || user.email)}
      {status && !invited && <i className={`presence ${online ? 'on' : 'off'}`} aria-label={online ? 'Online' : 'Offline'} />}
    </span>
  )
}

export function Modal({ title, onClose, children, footer }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-label={title}>
        <div className="modal-head">
          <h3>{title}</h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><IconX size={18} /></button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  )
}

/* ---------- emoji ---------- */
export const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏']
export const EMOJI_GROUPS = [
  ['Smileys', '😀 😃 😄 😁 😆 😅 🤣 😂 🙂 😉 😊 😇 🥰 😍 🤩 😘 😋 😜 🤪 😎 🤓 🧐 🤔 🤨 😐 😑 😶 🙄 😏 😬 😌 😴 🤯 🥳 😮 😲 😳 🥺 😢 😭 😤 😡 🤬 😱 😨 😰 🤗 🤭 🤫 🫡'],
  ['Gestures', '👍 👎 👌 ✌️ 🤞 🤟 🤘 👏 🙌 👐 🤝 🙏 💪 👀 👋 ✋ 🫶 ☝️ 👉 👈 👆 👇 ✍️'],
  ['Work', '✅ ☑️ ❌ ⚠️ ❗ ❓ 💯 🔥 ⭐ ✨ 🎉 🎯 🚀 📌 📍 📎 🔗 📝 📅 ⏰ ⏳ 💡 📊 📈 📉 💼 📁 📂 🗂️ 🖥️ 💻 📱 🎨 🎬 📷 🎥 🎧 🎤 📣 💬 💰 🧾 🔒 🔑 🛠️ 🐛'],
  ['Hearts', '❤️ 🧡 💛 💚 💙 💜 🖤 🤍 💔 ❣️ 💕 💖'],
].map(([name, list]) => [name, list.split(' ')])

/** A small emoji grid. Calls onPick(emoji). */
export function EmojiPicker({ onPick, className = '' }) {
  return (
    <div className={`emoji-picker ${className}`} role="dialog" aria-label="Pick an emoji" onMouseDown={(e) => e.preventDefault()}>
      {EMOJI_GROUPS.map(([name, list]) => (
        <div key={name}>
          <div className="emoji-group">{name}</div>
          <div className="emoji-grid">
            {list.map((e) => <button key={e} type="button" onClick={() => onPick(e)} aria-label={e}>{e}</button>)}
          </div>
        </div>
      ))}
    </div>
  )
}

/** Inserts text at the cursor of a textarea/input; returns the new value and moves the cursor after it. */
export function insertAtCursor(el, value, insert) {
  if (!el) return value + insert
  const start = el.selectionStart ?? value.length, end = el.selectionEnd ?? value.length
  const next = value.slice(0, start) + insert + value.slice(end)
  requestAnimationFrame(() => { el.focus(); el.setSelectionRange(start + insert.length, start + insert.length) })
  return next
}

/* ---------- clickable links in plain text ---------- */
const URL_RE = /(https?:\/\/[^\s<>"]+|www\.[^\s<>"]+\.[^\s<>"]+)/gi
const TRAIL_RE = /[.,!?;:'")\]}]+$/
/** Finds http(s) and www. links in text. Returns [{ text, href? }] pieces. */
export function splitLinks(text = '') {
  const out = []
  let last = 0
  for (const m of text.matchAll(URL_RE)) {
    let url = m[0]
    const trail = url.match(TRAIL_RE)?.[0] || ''
    if (trail) url = url.slice(0, -trail.length)
    if (m.index > last) out.push({ text: text.slice(last, m.index) })
    out.push({ text: url, href: /^https?:/i.test(url) ? url : `https://${url}` })
    last = m.index + url.length
  }
  if (last < text.length) out.push({ text: text.slice(last) })
  return out
}
/** Renders text with its links clickable (opening in a new tab). */
export function Linkify({ text }) {
  return splitLinks(text).map((p, i) => p.href
    ? <a key={i} href={p.href} target="_blank" rel="noopener noreferrer" className="link-out" onClick={(e) => e.stopPropagation()}>{p.text}</a>
    : <span key={i}>{p.text}</span>)
}

/* ---------- @mentions (channels) ----------
 * Stored as plain text, "@Ranit". A mention counts when "@" starts a word and is followed by
 * a member's full name (longest names first, so "@Ranit Das" beats "@Ranit").
 */
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
export function mentionRegex(people) {
  const names = [...new Set(people.map((p) => p.name).filter(Boolean))].sort((a, b) => b.length - a.length)
  if (!names.length) return null
  return new RegExp(`(^|\\s)@(${names.map(escapeRe).join('|')})(?=$|[\\s.,!?;:)\\]'"])`, 'gi')
}
/** Ids of the people @mentioned in a text. */
export function mentionedIds(text, people) {
  const re = mentionRegex(people)
  if (!re) return []
  const ids = new Set()
  for (const m of text.matchAll(re)) {
    const p = people.find((x) => x.name.toLowerCase() === m[2].toLowerCase())
    if (p) ids.add(p.id)
  }
  return [...ids]
}
/** The @word being typed just before the cursor, if any: { start, query }. */
export function mentionAtCursor(text, caret) {
  const m = text.slice(0, caret).match(/(^|\s)@([^\s@]{0,30}(?: [^\s@]{1,30})?)$/)
  if (!m) return null
  return { start: caret - m[2].length - 1, query: m[2] }
}
/** Message text with @mentions highlighted (yours stand out) and links clickable. */
export function MessageText({ text, people = [], me }) {
  const re = mentionRegex(people)
  if (!re) return <Linkify text={text} />
  const out = []
  let last = 0
  for (const m of text.matchAll(re)) {
    const at = m.index + m[1].length
    if (at > last) out.push(<Linkify key={`t${last}`} text={text.slice(last, at)} />)
    const p = people.find((x) => x.name.toLowerCase() === m[2].toLowerCase())
    out.push(<span key={`m${at}`} className={`mention ${p?.id === me ? 'me' : ''}`}>@{p?.name || m[2]}</span>)
    last = at + 1 + m[2].length
  }
  if (last < text.length) out.push(<Linkify key={`t${last}`} text={text.slice(last)} />)
  return out
}

/**
 * In-app confirmation instead of the browser's confirm().
 *   const [confirmNode, ask] = useConfirm()
 *   if (await ask({ title, message, confirmLabel })) { ... }
 *   ...render {confirmNode}
 */
export function useConfirm() {
  const [req, setReq] = useState(null)
  const ask = (opts) => new Promise((resolve) => setReq({ ...opts, resolve }))
  const close = (ok) => { req?.resolve(ok); setReq(null) }
  const node = req && (
    <Modal title={req.title || 'Are you sure?'} onClose={() => close(false)}
      footer={<>
        <button type="button" className="btn ghost" onClick={() => close(false)}>Cancel</button>
        <button type="button" className={`btn ${req.danger === false ? 'blue' : 'danger'}`} autoFocus onClick={() => close(true)}>{req.confirmLabel || 'Delete'}</button>
      </>}>
      <p style={{ margin: 0 }}>{req.message}</p>
    </Modal>
  )
  return [node, ask]
}

export function useToast() {
  const [msg, setMsg] = useState(null)
  useEffect(() => {
    if (!msg) return
    const t = setTimeout(() => setMsg(null), 2600)
    return () => clearTimeout(t)
  }, [msg])
  const node = msg ? <div className="toast">{msg}</div> : null
  return [node, setMsg]
}

/* ---------- dates ---------- */
export const today = () => {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  return d
}
export const parseDay = (s) => (s ? new Date(s + 'T00:00:00') : null)
export const daysBetween = (a, b) => Math.round((b - a) / 86400000)

export function dueInfo(task) {
  if (!task.due) return { label: 'No date', cls: '' }
  const n = daysBetween(today(), parseDay(task.due))
  if (task.status === 'done') return { label: fmtDay(task.due), cls: '' }
  if (n < 0) return { label: `${-n}d late`, cls: 'late' }
  if (n === 0) return { label: 'Today', cls: 'soon' }
  if (n === 1) return { label: 'Tomorrow', cls: 'soon' }
  if (n <= 3) return { label: `In ${n}d`, cls: 'soon' }
  return { label: fmtDay(task.due), cls: '' }
}

export const fmtDay = (s) =>
  parseDay(s)?.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) ?? ''

/** Chat date separators: Today, Yesterday, or the date. */
export const dayLabel = (ms) => {
  const d = new Date(ms)
  const today = new Date()
  const yest = new Date(); yest.setDate(today.getDate() - 1)
  if (d.toDateString() === today.toDateString()) return 'Today'
  if (d.toDateString() === yest.toDateString()) return 'Yesterday'
  return d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' })
}

export const fmtTime = (ms) => {
  const d = new Date(ms)
  const sameDay = d.toDateString() === new Date().toDateString()
  return sameDay
    ? d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) +
        ' · ' + d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
}
