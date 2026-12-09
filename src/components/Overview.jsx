import { useState } from 'react'
import { can, useStore } from '../store.jsx'
import { Avatar, dueInfo, parseDay, today } from './ui.jsx'
import { IconArrowRight, IconPlus } from './Icons.jsx'
import { TaskModal } from './Tasks.jsx'

export default function Overview({ ws, go }) {
  const { state } = useStore()
  const [editing, setEditing] = useState(null)
  const t0 = today()

  const open = ws.tasks.filter((t) => t.status !== 'done')
  const done = ws.tasks.length - open.length
  const late = open.filter((t) => t.due && parseDay(t.due) < t0)
  const pct = ws.tasks.length ? Math.round((done / ws.tasks.length) * 100) : 0
  const active = ws.members

  const upcoming = [...open].filter((t) => t.due).sort((a, b) => a.due.localeCompare(b.due)).slice(0, 6)

  return (
    <>
      <div className="stats two">
        <div className="stat hero">
          <div className="eyebrow">Open tasks</div>
          <b>{open.length}</b>
          <span>{pct}% of all tasks done</span>
        </div>
        <div className="stat">
          <div className="eyebrow">Overdue</div>
          <b style={{ color: late.length ? 'var(--danger)' : undefined }}>{late.length}</b>
          <span>{late.length ? 'Needs a nudge' : 'All on track'}</span>
        </div>
      </div>

      <div className="ov-grid">
        <div>
          <div className="section-head">
            <h2>Due next</h2>
            <button className="link link-ico" onClick={() => go('tasks')}>All tasks <IconArrowRight size={14} /></button>
          </div>
          <div className="card list">
            {upcoming.length === 0 && <div className="list-row muted">Nothing scheduled.{can(ws, 'createTasks') && <> <button className="link" onClick={() => setEditing({})}>Create a task</button></>}</div>}
            {upcoming.map((t) => {
              const d = dueInfo(t)
              return (
                <button key={t.id} className="list-row" onClick={() => setEditing(t)} style={{ background: 'none', border: 0, borderTop: '1px solid var(--line)', textAlign: 'left', width: '100%' }}>
                  <Avatar user={state.users[t.assigneeId]} size="sm" />
                  <div className="grow">
                    <div className="t ov-title">{t.title}</div>
                    <div className="muted" style={{ fontSize: 12 }}>{state.users[t.assigneeId]?.name || 'Unassigned'}</div>
                  </div>
                  <span className={`chip p-${t.priority} ov-prio`}>{t.priority}</span>
                  <span className={`due ${d.cls}`} style={{ minWidth: 70, textAlign: 'right' }}>{d.label}</span>
                </button>
              )
            })}
          </div>

          <div className="section-head" style={{ marginTop: 28 }}>
            <h2>Workload</h2>
          </div>
          <div className="card list">
            {active.map((m) => {
              const mine = ws.tasks.filter((t) => t.assigneeId === m.userId)
              const myDone = mine.filter((t) => t.status === 'done').length
              return (
                <div key={m.userId} className="list-row">
                  <Avatar user={state.users[m.userId]} size="sm" />
                  <div className="wl-name">{state.users[m.userId]?.name}</div>
                  <div className="grow"><div className="bar"><i style={{ width: mine.length ? `${(myDone / mine.length) * 100}%` : 0 }} /></div></div>
                  <span className="mono muted" style={{ fontSize: 12, width: 48, textAlign: 'right' }}>{myDone}/{mine.length}</span>
                </div>
              )
            })}
          </div>
        </div>

        <div>
          <div className="stat hero ov-actions">
            <div className="eyebrow">Quick actions</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, alignItems: 'flex-start' }}>
              {ws.myRole === 'owner' && <button className="btn cream" onClick={() => go('members')}><IconPlus size={15} />Add teammate</button>}
              {can(ws, 'createTasks') && <button className="btn cream" onClick={() => setEditing({})}><IconPlus size={15} />{can(ws, 'assignTasks') ? 'Assign' : 'Add'} a task</button>}
              <button className="btn cream" onClick={() => go('channels')}>Go to channels <IconArrowRight size={15} /></button>
            </div>
          </div>
        </div>
      </div>

      {editing && <TaskModal ws={ws} task={editing} onClose={() => setEditing(null)} />}
    </>
  )
}
