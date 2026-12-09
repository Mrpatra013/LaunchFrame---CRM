import { useMemo, useState } from 'react'
import { STATUSES, useStore } from '../store.jsx'
import { Avatar, daysBetween, fmtDay, parseDay, today } from './ui.jsx'
import { IconArrowRight } from './Icons.jsx'
import { TaskModal } from './Tasks.jsx'

const DAY_W = 38
const LABEL_W = 200

export default function Timeline({ ws }) {
  const { state } = useStore()
  const [editing, setEditing] = useState(null)
  const t0 = today()

  const dated = ws.tasks.filter((t) => t.start || t.due)
  const undated = ws.tasks.filter((t) => !t.start && !t.due)

  // window: a week back from the earliest date (or today) to ~3 weeks past the latest
  const { start, days } = useMemo(() => {
    let min = new Date(t0), max = new Date(t0)
    min.setDate(min.getDate() - 3)
    max.setDate(max.getDate() + 21)
    dated.forEach((t) => {
      const s = parseDay(t.start || t.due), e = parseDay(t.due || t.start)
      if (s < min) min = new Date(s)
      if (e > max) max = new Date(e)
    })
    min.setDate(min.getDate() - 1)
    max.setDate(max.getDate() + 2)
    const n = daysBetween(min, max)
    return { start: min, days: Array.from({ length: n }, (_, i) => { const d = new Date(min); d.setDate(d.getDate() + i); return d }) }
  }, [ws.tasks]) // eslint-disable-line react-hooks/exhaustive-deps

  // one row-group per member (plus unassigned), each task its own lane
  const groups = [
    ...ws.members.map((m) => ({ id: m.userId, user: state.users[m.userId] })),
    { id: null, user: null },
  ]
    .map((g) => ({ ...g, tasks: dated.filter((t) => (t.assigneeId || null) === g.id).sort((a, b) => (a.start || a.due).localeCompare(b.start || b.due)) }))
    .filter((g) => g.tasks.length)

  const todayX = daysBetween(start, t0) * DAY_W
  const cols = `${LABEL_W}px repeat(${days.length}, ${DAY_W}px)`

  return (
    <>
      <div className="section-head">
        <h2>Timeline</h2>
        <div className="legend tl-legend">
          <span><i style={{ background: 'var(--blue-soft)' }} />To do</span>
          <span><i style={{ background: 'var(--blue)' }} />In progress</span>
          <span><i style={{ background: 'var(--ink)' }} />Review</span>
          <span><i style={{ background: 'var(--cream)' }} />Done</span>
          <span><i style={{ boxShadow: 'inset 0 0 0 2px var(--danger)' }} />Overdue</span>
        </div>
      </div>

      {groups.length === 0 ? (
        <div className="card" style={{ padding: 40, textAlign: 'center' }}>
          <p className="muted">Give tasks a start or due date and they’ll show up here.</p>
        </div>
      ) : (
        <>
        <Agenda tasks={dated} users={state.users} t0={t0} onOpen={setEditing} />
        <div className="tl">
          <div className="tl-grid" style={{ gridTemplateColumns: cols }}>
            <div className="tl-corner tl-cell tl-head" style={{ textAlign: 'left', paddingLeft: 14 }}>
              {start.toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}
            </div>
            {days.map((d, i) => {
              const isToday = d.getTime() === t0.getTime()
              const weekend = d.getDay() === 0 || d.getDay() === 6
              return (
                <div key={i} className={`tl-cell tl-head ${isToday ? 'today' : weekend ? 'weekend' : ''}`}>
                  {d.toLocaleDateString(undefined, { weekday: 'narrow' })}<br />{d.getDate()}
                </div>
              )
            })}

            {groups.map((g) =>
              g.tasks.map((t, i) => {
                const s = parseDay(t.start || t.due), e = parseDay(t.due || t.start)
                const left = daysBetween(start, s) * DAY_W + 3
                const width = (daysBetween(s, e) + 1) * DAY_W - 6
                const late = t.status !== 'done' && t.due && parseDay(t.due) < t0
                return [
                  <div key={t.id + 'l'} className="tl-cell tl-label" style={{ borderTop: i === 0 ? '1.5px solid var(--line)' : undefined }}>
                    {i === 0 ? (<><Avatar user={g.user} size="sm" /><b>{g.user?.name || 'Unassigned'}</b></>) : null}
                  </div>,
                  <div key={t.id + 'r'} className="tl-row tl-cell" style={{ gridColumn: `2 / span ${days.length}` }}>
                    <div className="tl-today-line" style={{ left: todayX + DAY_W / 2 }} />
                    <button className={`tl-bar ${t.status} ${late ? 'late' : ''}`} style={{ left, width }}
                      onClick={() => setEditing(t)} title={`${t.title} · ${t.start || '?'} → ${t.due || '?'}`}>
                      {t.title}
                    </button>
                  </div>,
                ]
              })
            )}
          </div>
        </div>
        </>
      )}

      {undated.length > 0 && (
        <p className="muted" style={{ fontSize: 13, marginTop: 14 }}>
          {undated.length} task{undated.length > 1 ? 's' : ''} without dates:{' '}
          {undated.map((t, i) => (
            <span key={t.id}>{i ? ', ' : ''}<button className="link" onClick={() => setEditing(t)}>{t.title}</button></span>
          ))}
        </p>
      )}

      {editing && <TaskModal ws={ws} task={editing} onClose={() => setEditing(null)} />}
    </>
  )
}

/** Phone view: tasks grouped into Overdue / Happening now / Coming up / Done. */
function Agenda({ tasks, users, t0, onOpen }) {
  const info = tasks.map((t) => {
    const s = parseDay(t.start || t.due), e = parseDay(t.due || t.start)
    const total = daysBetween(s, e) + 1
    const elapsed = Math.min(total, Math.max(0, daysBetween(s, t0) + 1))
    let group
    if (t.status === 'done') group = 'done'
    else if (t.due && e < t0) group = 'late'
    else if (s <= t0) group = 'now'
    else group = 'next'
    return { t, s, e, total, pct: t.status === 'done' ? 100 : Math.round((elapsed / total) * 100), group }
  })
  const GROUPS = [
    { key: 'late', label: 'Overdue' },
    { key: 'now', label: 'Happening now' },
    { key: 'next', label: 'Coming up' },
    { key: 'done', label: 'Done' },
  ]
  const when = (x) => {
    if (x.group === 'late') return `${daysBetween(x.e, t0)}d late`
    if (x.group === 'next') { const n = daysBetween(t0, x.s); return n === 1 ? 'Starts tomorrow' : `Starts in ${n}d` }
    if (x.group === 'now' && x.t.due) { const n = daysBetween(t0, x.e); return n === 0 ? 'Due today' : n === 1 ? 'Due tomorrow' : `${n}d left` }
    return ''
  }
  return (
    <div className="agenda">
      {GROUPS.map((g) => {
        const list = info.filter((x) => x.group === g.key).sort((a, b) => a.s - b.s)
        if (!list.length) return null
        return (
          <section key={g.key} className={`ag-group ${g.key}`}>
            <h3>{g.label}<span>{list.length}</span></h3>
            {list.map((x) => {
              const u = users[x.t.assigneeId]
              const hasRange = x.t.start && x.t.due && x.t.start !== x.t.due
              return (
                <button key={x.t.id} className={`ag-card ${x.t.status} ${g.key}`} onClick={() => onOpen(x.t)}>
                  <div className="ag-top">
                    <b className="ag-title">{x.t.title}</b>
                    <span className={`ag-status ${x.t.status}`}>{STATUSES.find((s) => s.key === x.t.status)?.label}</span>
                  </div>
                  <div className="ag-meta">
                    <span className="ag-who"><Avatar user={u} size="sm" />{u?.name || 'Unassigned'}</span>
                    <span className="mono ag-range">
                      {hasRange ? <>{fmtDay(x.t.start)} <IconArrowRight size={11} /> {fmtDay(x.t.due)}</> : fmtDay(x.t.due || x.t.start)}
                    </span>
                  </div>
                  {g.key !== 'done' && (
                    <div className="ag-progress">
                      <div className="bar"><i style={{ width: `${x.pct}%` }} /></div>
                      <span className={g.key === 'late' ? 'late' : ''}>{when(x)}</span>
                    </div>
                  )}
                </button>
              )
            })}
          </section>
        )
      })}
    </div>
  )
}
