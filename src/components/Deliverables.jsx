import { useMemo, useState } from 'react'
import { useStore } from '../store.jsx'
import { Avatar, splitLinks } from './ui.jsx'
import { IconArrowUpRight, IconCheck } from './Icons.jsx'

/* Monthly deliverables (client workspaces, migration 0024): tasks the client approved
 * (Delivered), grouped by the month they were delivered. */

const monthKey = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` }
const monthName = (key, long = true) => {
  const [y, m] = key.split('-').map(Number)
  return new Date(y, m - 1, 1).toLocaleDateString(undefined, long ? { month: 'long', year: 'numeric' } : { month: 'short' })
}

export default function Deliverables({ ws }) {
  const { state } = useStore()
  const delivered = useMemo(() => ws.tasks.filter((t) => t.status === 'done' && t.doneAt).sort((a, b) => b.doneAt - a.doneAt), [ws.tasks])
  // this month, plus every month something was delivered
  const months = useMemo(() => {
    const keys = new Set([monthKey(Date.now()), ...delivered.map((t) => monthKey(t.doneAt))])
    return [...keys].sort().reverse()
  }, [delivered])
  const [month, setMonth] = useState(months[0])
  const list = delivered.filter((t) => monthKey(t.doneAt) === month)
  const count = (key) => delivered.filter((t) => monthKey(t.doneAt) === key).length

  return (
    <div className="dl">
      <div className="dl-head">
        <div>
          <span className="eyebrow">Monthly deliverables</span>
          <h2>{monthName(month)}</h2>
          <p className="muted">{list.length ? `${list.length} delivered` : 'Nothing delivered yet this month'} · {delivered.length} in total</p>
        </div>
      </div>
      <div className="dl-months" role="tablist" aria-label="Month">
        {months.map((k) => (
          <button key={k} role="tab" aria-selected={k === month} className={k === month ? 'on' : ''} onClick={() => setMonth(k)}>
            {monthName(k, false)} <small>{k.slice(0, 4)}</small><span>{count(k)}</span>
          </button>
        ))}
      </div>
      {list.length ? (
        <ul className="dl-list">
          {list.map((t) => {
            const u = state.users[t.assigneeId]
            const links = splitLinks(t.desc || '').filter((p) => p.href)
            return (
              <li key={t.id} className="dl-item">
                <span className="dl-tick"><IconCheck size={14} /></span>
                <div className="dl-main">
                  <b>{t.title}</b>
                  <small>Delivered {new Date(t.doneAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}{u ? ` · by ${u.name}` : ''}</small>
                  {links.length > 0 && (
                    <div className="task-links">
                      {links.slice(0, 4).map((l, i) => (
                        <a key={i} href={l.href} target="_blank" rel="noopener noreferrer" className="link-chip" title={l.href}>
                          <IconArrowUpRight size={12} />{l.text.replace(/^https?:\/\/(www\.)?/i, '').slice(0, 40)}
                        </a>
                      ))}
                    </div>
                  )}
                </div>
                {u && <Avatar user={u} size="sm" />}
              </li>
            )
          })}
        </ul>
      ) : (
        <div className="dl-empty muted">Work you approve shows up here, month by month.</div>
      )}
    </div>
  )
}
