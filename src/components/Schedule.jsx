import { useEffect, useMemo, useRef, useState } from 'react'
import { useStore } from '../store.jsx'
import { Avatar, CAN_AUTOFOCUS, Linkify, Modal, useConfirm } from './ui.jsx'
import { IconCheck, IconChevronLeft, IconChevronRight, IconClock, IconMenu, IconPin, IconPlus, IconUsers } from './Icons.jsx'

/* Schedule: a Google-Calendar-style calendar for meetings and plans.
 * An event is seen only by the person who made it and the guests they invited
 * (rules in supabase/migrations/0020_schedule.sql). */

const HOUR_H = 48 // px per hour in the week/day grid
const DAY_MS = 86400000
export const EVENT_COLORS = {
  blue: { bg: '#1f37f0', fg: '#f1ead9', label: 'Blue' },
  ink: { bg: '#0d0d16', fg: '#f1ead9', label: 'Ink' },
  green: { bg: '#1a9b5b', fg: '#ffffff', label: 'Green' },
  red: { bg: '#e2362b', fg: '#ffffff', label: 'Red' },
  amber: { bg: '#f2a516', fg: '#0d0d16', label: 'Amber' },
  violet: { bg: '#7b4dff', fg: '#ffffff', label: 'Violet' },
}
const RSVP = { yes: 'Going', maybe: 'Maybe', no: 'Not going', pending: 'Invited' }

/* ---------- date helpers (local time) ---------- */
const startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x }
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x }
const startOfWeek = (d) => addDays(startOfDay(d), -new Date(d).getDay()) // weeks start on Sunday
const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString()
const fmtT = (ms) => new Date(ms).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
const fmtD = (ms, o = {}) => new Date(ms).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', ...o })
const pad = (n) => String(n).padStart(2, '0')
const toDateInput = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` }
const toTimeInput = (ms) => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}` }
const fromInputs = (date, time = '00:00') => new Date(`${date}T${time}:00`).getTime()

/** Does an event touch this day? (all-day events end at the next midnight) */
const touchesDay = (e, day) => { const s = startOfDay(day).getTime(); return e.start < s + DAY_MS && e.end > s }

/** Side-by-side columns for overlapping timed events in one day. */
function layoutDay(list) {
  const sorted = [...list].sort((a, b) => a.s - b.s || b.e - a.e)
  const out = []
  let cluster = [], clusterEnd = -1
  const flush = () => {
    const cols = []
    cluster.forEach((it) => {
      let c = cols.findIndex((end) => end <= it.s)
      if (c === -1) { c = cols.length; cols.push(it.e) } else cols[c] = it.e
      it.col = c
    })
    cluster.forEach((it) => out.push({ ...it, cols: cols.length }))
    cluster = []
  }
  sorted.forEach((it) => {
    if (cluster.length && it.s >= clusterEnd) { flush(); clusterEnd = -1 }
    cluster.push(it)
    clusterEnd = Math.max(clusterEnd, it.e)
  })
  if (cluster.length) flush()
  return out
}

export default function Schedule({ openMenu }) {
  const { state } = useStore()
  const me = state.me.id
  const narrow = typeof window !== 'undefined' && window.matchMedia?.('(max-width: 820px)').matches
  const [view, setView] = useState(narrow ? 'day' : 'week')
  const [cursor, setCursor] = useState(() => startOfDay(Date.now()))
  const [editing, setEditing] = useState(null) // event being viewed/edited, or a draft { start, end, allDay }

  // a minute tick keeps the "now" line moving
  const [now, setNow] = useState(Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(t) }, [])

  const days = useMemo(() => {
    if (view === 'day') return [cursor]
    if (view === 'week') { const s = startOfWeek(cursor); return Array.from({ length: 7 }, (_, i) => addDays(s, i)) }
    const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1)
    const s = startOfWeek(first)
    return Array.from({ length: 42 }, (_, i) => addDays(s, i))
  }, [view, cursor])

  const step = (dir) => setCursor((c) => {
    if (view === 'day') return addDays(c, dir)
    if (view === 'week') return addDays(c, 7 * dir)
    return new Date(c.getFullYear(), c.getMonth() + dir, 1)
  })

  const title = view === 'month'
    ? cursor.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
    : view === 'week'
      ? (() => { const a = days[0], b = days[6]; return a.getMonth() === b.getMonth() ? a.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }) : `${a.toLocaleDateString(undefined, { month: 'short' })} – ${b.toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}` })()
      : cursor.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })

  const myStatus = (e) => (e.createdBy === me ? 'yes' : e.guests.find((g) => g.userId === me)?.status || 'pending')
  const newAt = (start, allDay = false) => setEditing({ start, end: allDay ? start + DAY_MS : start + 3600_000, allDay })
  const upcoming = state.events.filter((e) => e.end > now && myStatus(e) !== 'no').slice(0, 1)[0]

  return (
    <>
      <header className="ws-head sched-head">
        <div className="ws-head-top">
          <div>
            <button className="btn ghost sm menu-btn" onClick={openMenu} style={{ marginBottom: 12 }}><IconMenu size={15} />Menu</button>
            <div className="eyebrow" style={{ marginBottom: 10 }}>Schedule · only you and your guests see an event</div>
            <h1 className="ws-title">{title}</h1>
            {upcoming && (
              <p className="ws-desc sched-next">
                Next: <button className="link" onClick={() => setEditing(upcoming)}>{upcoming.title}</button>
                {' · '}{upcoming.allDay ? fmtD(upcoming.start) : `${sameDay(upcoming.start, now) ? 'today' : fmtD(upcoming.start)} at ${fmtT(upcoming.start)}`}
              </p>
            )}
          </div>
          <button className="btn blue" onClick={() => { const d = new Date(Math.max(Date.now(), cursor.getTime())); d.setMinutes(d.getMinutes() < 30 ? 30 : 60, 0, 0); if (!sameDay(d, cursor) && view === 'day') d.setTime(cursor.getTime() + 9 * 3600_000); newAt(d.getTime()) }}>
            <IconPlus size={15} />New event
          </button>
        </div>
        <div className="sched-bar">
          <button className="btn ghost sm" onClick={() => setCursor(startOfDay(Date.now()))}>Today</button>
          <div className="sched-arrows">
            <button className="icon-btn" aria-label="Previous" title="Previous" onClick={() => step(-1)}><IconChevronLeft size={18} /></button>
            <button className="icon-btn" aria-label="Next" title="Next" onClick={() => step(1)}><IconChevronRight size={18} /></button>
          </div>
          <nav className="tabs sched-views" role="tablist" aria-label="Calendar view">
            {[['month', 'Month'], ['week', 'Week'], ['day', 'Day']].map(([k, l]) => (
              <button key={k} role="tab" aria-selected={view === k} className={`tab ${view === k ? 'active' : ''}`} onClick={() => setView(k)}>{l}</button>
            ))}
          </nav>
        </div>
      </header>

      <div className="view flush sched-view">
        {view === 'month'
          ? <MonthGrid days={days} month={cursor.getMonth()} events={state.events} now={now} myStatus={myStatus}
              onDay={(d) => { setCursor(startOfDay(d)); setView('day') }} onNew={(d) => newAt(startOfDay(d).getTime() + 9 * 3600_000)} onOpen={setEditing} />
          : <TimeGrid days={days} events={state.events} now={now} myStatus={myStatus} onNew={newAt} onOpen={setEditing}
              onDay={(d) => { setCursor(startOfDay(d)); setView('day') }} />}
      </div>

      {editing && <EventModal event={editing} onClose={() => setEditing(null)} />}
    </>
  )
}

/* ---------- pill for one event ---------- */
function Pill({ e, status, onOpen, timed }) {
  const c = EVENT_COLORS[e.color] || EVENT_COLORS.blue
  const cls = `ev-pill ${status === 'pending' ? 'pending' : ''} ${status === 'no' ? 'declined' : ''}`
  return (
    <button type="button" className={cls} style={{ '--ev': c.bg, '--ev-fg': c.fg }} title={e.title}
      onClick={(ev) => { ev.stopPropagation(); onOpen(e) }}>
      {timed && <span className="ev-dot" />}
      {timed && <span className="ev-time">{fmtT(e.start)}</span>}
      <span className="ev-title">{e.title}</span>
    </button>
  )
}

/* ---------- month ---------- */
function MonthGrid({ days, month, events, now, myStatus, onDay, onNew, onOpen }) {
  const MAX = 3
  return (
    <div className="month">
      <div className="month-head">{days.slice(0, 7).map((d) => <div key={d.getDay()}>{d.toLocaleDateString(undefined, { weekday: 'short' })}</div>)}</div>
      <div className="month-grid">
        {days.map((d) => {
          const list = events.filter((e) => touchesDay(e, d)).sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.start - b.start)
          return (
            <div key={d.getTime()} className={`month-cell ${d.getMonth() !== month ? 'out' : ''}`} onClick={() => onNew(d)}>
              <button type="button" className={`day-num ${sameDay(d, now) ? 'today' : ''}`} onClick={(e) => { e.stopPropagation(); onDay(d) }}
                aria-label={`Open ${fmtD(d)}`}>{d.getDate()}</button>
              <div className="month-events">
                {list.slice(0, MAX).map((e) => <Pill key={e.id} e={e} status={myStatus(e)} onOpen={onOpen} timed={!e.allDay} />)}
                {list.length > MAX && <button type="button" className="more-ev" onClick={(ev) => { ev.stopPropagation(); onDay(d) }}>+{list.length - MAX} more</button>}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

/* ---------- week / day ---------- */
function TimeGrid({ days, events, now, myStatus, onNew, onOpen, onDay }) {
  const scroller = useRef(null)
  // open around 8am (or just before now)
  useEffect(() => {
    const h = days.some((d) => sameDay(d, now)) ? Math.max(0, new Date(now).getHours() - 2) : 8
    if (scroller.current) scroller.current.scrollTop = h * HOUR_H
  }, [days.length]) // eslint-disable-line react-hooks/exhaustive-deps

  const allDay = days.map((d) => events.filter((e) => (e.allDay || e.end - e.start >= DAY_MS) && touchesDay(e, d)))
  const hasAllDay = allDay.some((l) => l.length)
  const cols = { gridTemplateColumns: `56px repeat(${days.length}, minmax(0, 1fr))`, '--n': days.length }

  const clickSlot = (ev, d) => {
    const rect = ev.currentTarget.getBoundingClientRect()
    const mins = Math.max(0, Math.min(23.5 * 60, Math.floor(((ev.clientY - rect.top) / HOUR_H) * 2) * 30))
    onNew(startOfDay(d).getTime() + mins * 60_000)
  }

  return (
    <div className="tgrid">
      <div className="tgrid-head" style={cols}>
        <div className="tz">{Intl.DateTimeFormat().resolvedOptions().timeZone?.split('/').pop()?.replace('_', ' ')}</div>
        {days.map((d) => (
          <button key={d.getTime()} type="button" className={`tgrid-day ${sameDay(d, now) ? 'today' : ''}`} onClick={() => onDay(d)}>
            <span>{d.toLocaleDateString(undefined, { weekday: 'short' })}</span>
            <b>{d.getDate()}</b>
          </button>
        ))}
      </div>
      {hasAllDay && (
        <div className="tgrid-allday" style={cols}>
          <div className="tz">All day</div>
          {allDay.map((list, i) => (
            <div key={i} className="allday-cell">{list.map((e) => <Pill key={e.id} e={e} status={myStatus(e)} onOpen={onOpen} />)}</div>
          ))}
        </div>
      )}
      <div className="tgrid-scroll" ref={scroller}>
        <div className="tgrid-body" style={{ ...cols, height: 24 * HOUR_H }}>
          <div className="hours">
            {Array.from({ length: 24 }, (_, h) => (
              <div key={h} className="hour-label" style={{ top: h * HOUR_H }}>{h ? new Date(2000, 0, 1, h).toLocaleTimeString(undefined, { hour: 'numeric' }) : ''}</div>
            ))}
          </div>
          {days.map((d) => {
            const s0 = startOfDay(d).getTime()
            // timed events on this day, clipped to it (an overnight event shows on both days)
            const laid = layoutDay(events
              .filter((e) => !e.allDay && e.end - e.start < DAY_MS && touchesDay(e, d))
              .map((ev) => { const s = Math.max(ev.start, s0); return { ev, s, e: Math.max(Math.min(ev.end, s0 + DAY_MS), s + 15 * 60_000) } }))
            return (
              <div key={s0} className={`tgrid-col ${sameDay(d, now) ? 'today' : ''}`} onClick={(ev) => clickSlot(ev, d)}>
                {laid.map(({ ev, s, e, col, cols: n }) => {
                  const c = EVENT_COLORS[ev.color] || EVENT_COLORS.blue
                  const st = myStatus(ev)
                  const top = ((s - s0) / 3600_000) * HOUR_H
                  const h = Math.max(20, ((e - s) / 3600_000) * HOUR_H - 2)
                  return (
                    <button key={ev.id} type="button"
                      className={`ev-block ${st === 'pending' ? 'pending' : ''} ${st === 'no' ? 'declined' : ''} ${h < 40 ? 'short' : ''}`}
                      style={{ top, height: h, left: `calc(${(col / n) * 100}% + 2px)`, width: `calc(${100 / n}% - 4px)`, '--ev': c.bg, '--ev-fg': c.fg }}
                      onClick={(x) => { x.stopPropagation(); onOpen(ev) }} title={ev.title}>
                      <b>{ev.title}</b>
                      <span>{fmtT(ev.start)} – {fmtT(ev.end)}</span>
                      {h >= 60 && ev.location && <span className="loc">{ev.location}</span>}
                    </button>
                  )
                })}
                {sameDay(d, now) && <div className="now-line" style={{ top: ((now - s0) / 3600_000) * HOUR_H }} />}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}

/* ---------- create / edit / view ---------- */
function EventModal({ event, onClose }) {
  const { state, dispatch } = useStore()
  const me = state.me.id
  const isNew = !event.id
  const mine = isNew || event.createdBy === me
  return mine ? <EventEditor event={event} isNew={isNew} onClose={onClose} /> : <EventView event={event} onClose={onClose} state={state} dispatch={dispatch} me={me} />
}

function EventEditor({ event, isNew, onClose }) {
  const { state, dispatch } = useStore()
  const [confirmNode, ask] = useConfirm()
  const [title, setTitle] = useState(event.title || '')
  const [allDay, setAllDay] = useState(!!event.allDay)
  const [sDate, setSDate] = useState(toDateInput(event.start))
  const [sTime, setSTime] = useState(toTimeInput(event.start))
  // all-day events end at the next midnight; the form shows the last day
  const [eDate, setEDate] = useState(toDateInput(event.allDay ? event.end - 1 : event.end))
  const [eTime, setETime] = useState(toTimeInput(event.end))
  const [location, setLocation] = useState(event.location || '')
  const [description, setDescription] = useState(event.description || '')
  const [color, setColor] = useState(event.color || 'blue')
  const [guestIds, setGuestIds] = useState((event.guests || []).map((g) => g.userId))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  // guests: anyone you share a workspace with
  const people = state.contacts.filter((u) => u.id !== state.me.id)
  const statusOf = (id) => event.guests?.find((g) => g.userId === id)?.status

  const range = () => {
    if (allDay) return { start: fromInputs(sDate), end: fromInputs(eDate) + DAY_MS }
    return { start: fromInputs(sDate, sTime), end: fromInputs(eDate, eTime) }
  }
  // moving the start keeps the length, like Google Calendar
  const changeStart = (date, time) => {
    const before = range()
    const len = Math.max(allDay ? DAY_MS : 15 * 60_000, before.end - before.start)
    const s = allDay ? fromInputs(date) : fromInputs(date, time)
    const e = s + len
    setSDate(date); setSTime(time)
    setEDate(toDateInput(allDay ? e - 1 : e)); setETime(toTimeInput(e))
  }

  const save = async (ev) => {
    ev?.preventDefault()
    setError('')
    const { start, end } = range()
    if (!title.trim()) return setError('Give it a title.')
    if (!(end > start)) return setError('The end has to be after the start.')
    if (end - start > 62 * DAY_MS) return setError('Events can be at most 62 days long.')
    setBusy(true)
    const id = await dispatch({ type: 'saveEvent', event: { id: event.id, title, allDay, start, end, location: location.trim(), description: description.trim(), color, guestIds } })
    setBusy(false)
    if (id) onClose()
  }
  const remove = async () => {
    if (!(await ask({ title: 'Delete event?', message: event.guests?.length ? 'It’s removed for you and every guest. This can’t be undone.' : 'This can’t be undone.', confirmLabel: 'Delete event' }))) return
    if (await dispatch({ type: 'deleteEvent', id: event.id })) onClose()
  }

  return (
    <Modal
      title={isNew ? 'New event' : 'Edit event'}
      onClose={onClose}
      footer={<>
        {!isNew ? <button className="btn danger" onClick={remove}>Delete</button> : <span />}
        <div className="row" style={{ gap: 10 }}>
          <button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn blue" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </>}
    >
      <form onSubmit={save} style={{ display: 'contents' }}>
        <input className="input ev-title-input" autoFocus={CAN_AUTOFOCUS && isNew} maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Add a title, e.g. Client call with Nova" />

        <div className="ev-when">
          <div className="grid2">
            <div className="field"><label>Starts</label><input type="date" className="input" value={sDate} onChange={(e) => e.target.value && changeStart(e.target.value, sTime)} /></div>
            {!allDay && <div className="field"><label>&nbsp;</label><input type="time" className="input" step={300} value={sTime} onChange={(e) => e.target.value && changeStart(sDate, e.target.value)} /></div>}
          </div>
          <div className="grid2">
            <div className="field"><label>Ends</label><input type="date" className="input" value={eDate} min={sDate} onChange={(e) => e.target.value && setEDate(e.target.value)} /></div>
            {!allDay && <div className="field"><label>&nbsp;</label><input type="time" className="input" step={300} value={eTime} onChange={(e) => e.target.value && setETime(e.target.value)} /></div>}
          </div>
          <label className="check"><input type="checkbox" checked={allDay} onChange={(e) => setAllDay(e.target.checked)} /> All day</label>
        </div>

        <div className="field">
          <div className="guest-head">
            <label>Guests{guestIds.length > 0 && <span className="muted"> · {guestIds.length} selected</span>}</label>
            {people.length > 1 && (
              <button type="button" className="link" onClick={() => setGuestIds(guestIds.length === people.length ? [] : people.map((p) => p.id))}>
                {guestIds.length === people.length ? 'Clear' : 'Select all'}
              </button>
            )}
          </div>
          {people.length ? (
            <div className="guest-pick" role="group" aria-label="Guests">
              {people.map((p) => {
                const on = guestIds.includes(p.id)
                const st = statusOf(p.id)
                return (
                  <button key={p.id} type="button" role="checkbox" aria-checked={on} className={`guest-opt ${on ? 'on' : ''}`}
                    onClick={() => setGuestIds((g) => (on ? g.filter((x) => x !== p.id) : [...g, p.id]))}>
                    <Avatar user={state.users[p.id] || p} size="sm" status={false} />
                    <span className="nm">{p.name}</span>
                    {on && st && <em className={`rsvp ${st}`}>{RSVP[st]}</em>}
                    <span className="tick" aria-hidden="true">{on && <IconCheck size={13} />}</span>
                  </button>
                )
              })}
            </div>
          ) : <p className="muted" style={{ margin: 0, fontSize: 13 }}>No one to invite yet: add people to a workspace first.</p>}
          {guestIds.some((id) => !statusOf(id)) && (
            <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>New guests get a phone notification when you save.</p>
          )}
        </div>

        <div className="field">
          <label>Location or meeting link</label>
          <input className="input" maxLength={500} value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Office, or a Google Meet / Zoom link" />
        </div>
        <div className="field">
          <label>Notes</label>
          <textarea className="textarea" maxLength={4000} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Agenda, things to bring…" />
        </div>
        <div className="field">
          <label>Color</label>
          <div className="swatches" role="radiogroup" aria-label="Color">
            {Object.entries(EVENT_COLORS).map(([k, c]) => (
              <button key={k} type="button" role="radio" aria-checked={color === k} aria-label={c.label} title={c.label}
                className={`swatch ${color === k ? 'on' : ''}`} style={{ background: c.bg }} onClick={() => setColor(k)} />
            ))}
          </div>
        </div>
        {error && <p className="form-error" role="alert">{error}</p>}
      </form>
      {confirmNode}
    </Modal>
  )
}

function EventView({ event, onClose, state, dispatch, me }) {
  const organizer = state.users[event.createdBy] || state.contacts.find((u) => u.id === event.createdBy)
  const mine = event.guests.find((g) => g.userId === me)?.status || 'pending'
  const c = EVENT_COLORS[event.color] || EVENT_COLORS.blue
  const when = event.allDay
    ? (sameDay(event.start, event.end - 1) ? fmtD(event.start, { year: 'numeric' }) : `${fmtD(event.start)} – ${fmtD(event.end - 1, { year: 'numeric' })}`)
    : sameDay(event.start, event.end)
      ? `${fmtD(event.start, { year: 'numeric' })} · ${fmtT(event.start)} – ${fmtT(event.end)}`
      : `${fmtD(event.start)} ${fmtT(event.start)} – ${fmtD(event.end)} ${fmtT(event.end)}`
  return (
    <Modal title="Event" onClose={onClose}>
      <div className="ev-view">
        <h2><span className="ev-swatch" style={{ background: c.bg }} />{event.title}</h2>
        <p className="ev-line"><IconClock size={16} />{when}</p>
        {event.location && <p className="ev-line"><IconPin size={16} /><span><Linkify text={event.location} /></span></p>}
        {event.description && <p className="ev-notes"><Linkify text={event.description} /></p>}
        <div className="ev-line top"><IconUsers size={16} />
          <div className="guest-list">
            <span className="guest-chip"><Avatar user={organizer} size="sm" status={false} /><span>{organizer?.name || 'Organizer'}</span><em className="rsvp yes">Organizer</em></span>
            {event.guests.map((g) => {
              const u = g.userId === me ? state.me : state.users[g.userId] || state.contacts.find((x) => x.id === g.userId)
              return <span key={g.userId} className="guest-chip"><Avatar user={u} size="sm" status={false} /><span>{g.userId === me ? 'You' : u?.name || 'Someone'}</span><em className={`rsvp ${g.status}`}>{RSVP[g.status]}</em></span>
            })}
          </div>
        </div>
      </div>
      <div className="rsvp-bar">
        <span className="eyebrow">Going?</span>
        {[['yes', 'Yes'], ['maybe', 'Maybe'], ['no', 'No']].map(([k, l]) => (
          <button key={k} type="button" className={`btn sm ${mine === k ? 'blue' : 'ghost'}`} aria-pressed={mine === k}
            onClick={() => dispatch({ type: 'rsvp', id: event.id, status: k })}>{l}</button>
        ))}
      </div>
    </Modal>
  )
}

