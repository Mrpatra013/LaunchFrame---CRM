import { useEffect, useRef, useState } from 'react'
import { PRIORITIES, can, canEditTask, canSetStatus, statusesFor, useStore } from '../store.jsx'
import { Avatar, CAN_AUTOFOCUS, EmojiPicker, Modal, dueInfo, fmtTime, insertAtCursor, Linkify, splitLinks } from './ui.jsx'
import { IconArrowUpRight, IconCheck, IconPlay, IconPlus, IconRefresh, IconSmile } from './Icons.jsx'

/** Only the assigned teammate gets a Go (start) button, while the task is still To do. */
const canStart = (t, me) => t.status === 'todo' && !!t.assigneeId && t.assigneeId === me

function StartButton({ onStart, className = '' }) {
  const [busy, setBusy] = useState(false)
  return (
    <button type="button" className={`btn start-btn sm ${className}`} disabled={busy}
      onClick={async (e) => { e.stopPropagation(); setBusy(true); await onStart(); setBusy(false) }}>
      <IconPlay size={10} />{busy ? '…' : 'Go'}
    </button>
  )
}

const startedLabel = (t) => t.startedAt && t.status !== 'todo' ? `Started ${fmtTime(t.startedAt)}` : null

/** The client's buttons on work waiting for their review: Approve (→ Delivered) or Ask for revisions. */
function ReviewButtons({ ws, t, onRevise, compact = false }) {
  const { dispatch } = useStore()
  const [busy, setBusy] = useState(false)
  const approve = async (e) => {
    e?.stopPropagation()
    setBusy(true)
    await dispatch({ type: 'reviewTask', wsId: ws.id, taskId: t.id, approve: true })
    setBusy(false)
  }
  return (
    <div className={`review-btns ${compact ? 'compact' : ''}`} onClick={(e) => e.stopPropagation()}>
      <button type="button" className="btn sm ok-btn" disabled={busy} onClick={approve}><IconCheck size={13} />{busy ? 'Approving…' : 'Approve'}</button>
      <button type="button" className="btn sm ghost" disabled={busy} onClick={() => onRevise(t)}><IconRefresh size={13} />Revisions</button>
    </div>
  )
}

function ReviseModal({ ws, task, onClose }) {
  const { dispatch } = useStore()
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const send = async () => {
    if (busy) return
    setBusy(true)
    const ok = await dispatch({ type: 'reviewTask', wsId: ws.id, taskId: task.id, approve: false, note: note.trim() })
    setBusy(false)
    if (ok) onClose()
  }
  return (
    <Modal title="Ask for revisions" onClose={onClose}
      footer={<><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn blue" onClick={send} disabled={busy}>{busy ? 'Sending…' : 'Send back'}</button></>}>
      <p className="muted" style={{ margin: 0, fontSize: 13.5 }}><b style={{ color: 'var(--ink)' }}>{task.title}</b> goes back to In progress, and your note is posted in Work so the team sees it.</p>
      <div className="field">
        <label>What should change?</label>
        <textarea className="textarea" autoFocus={CAN_AUTOFOCUS} maxLength={1500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Shorten the intro, use the new logo at the end" />
      </div>
    </Modal>
  )
}

export default function Tasks({ ws }) {
  const { state, dispatch, say } = useStore()
  const STATUSES = statusesFor(ws)
  const isClient = ws.myRole === 'client'
  const [revising, setRevising] = useState(null)
  const [view, setView] = useState('board')
  const [who, setWho] = useState('all')
  const [editing, setEditing] = useState(null) // task object or {} for new
  const [dragId, setDragId] = useState(null)
  const [overCol, setOverCol] = useState(null)
  const [phoneCol, setPhoneCol] = useState('todo') // phones show one status column at a time

  const tasks = ws.tasks.filter((t) => who === 'all' || (who === 'none' ? !t.assigneeId : t.assigneeId === who))
  const members = ws.members

  const start = (t) => dispatch({ type: 'startTask', wsId: ws.id, taskId: t.id })

  const drop = (status) => {
    if (dragId && !canSetStatus(ws, status)) say('Only the founders move tasks to Review or Delivered here.')
    else if (dragId && ws.tasks.find((t) => t.id === dragId)?.status !== status) dispatch({ type: 'moveTask', wsId: ws.id, taskId: dragId, status })
    setDragId(null)
    setOverCol(null)
  }

  return (
    <>
      <div className="section-head tasks-head">
        <div className="toolbar">
          <div className="seg">
            <button className={view === 'board' ? 'on' : ''} onClick={() => setView('board')}>Board</button>
            <button className={view === 'list' ? 'on' : ''} onClick={() => setView('list')}>List</button>
          </div>
          <select className="role-select" value={who} onChange={(e) => setWho(e.target.value)} aria-label="Filter by assignee">
            <option value="all">Everyone</option>
            {members.map((m) => <option key={m.userId} value={m.userId}>{state.users[m.userId]?.name}</option>)}
            <option value="none">Unassigned</option>
          </select>
        </div>
        {can(ws, 'createTasks') && <button className="btn blue new-task-btn" onClick={() => setEditing({})}><IconPlus size={15} />{isClient ? 'Add task' : 'New task'}</button>}
      </div>

      {view === 'board' && (
        <div className="board-tabs" role="tablist" aria-label="Status">
          {STATUSES.map((s) => (
            <button key={s.key} role="tab" aria-selected={phoneCol === s.key} className={`${s.key} ${phoneCol === s.key ? 'on' : ''}`} onClick={(e) => { setPhoneCol(s.key); e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' }) }}>
              {s.label}<span>{tasks.filter((t) => t.status === s.key).length}</span>
            </button>
          ))}
        </div>
      )}

      {view === 'board' ? (
        <div className="board">
          {STATUSES.map((s) => {
            const col = tasks.filter((t) => t.status === s.key)
            return (
              <div
                key={s.key}
                className={`col ${s.key} ${overCol === s.key ? 'over' : ''} ${phoneCol === s.key ? 'col-active' : ''}`}
                onDragOver={(e) => { e.preventDefault(); setOverCol(s.key) }}
                onDragLeave={() => setOverCol((c) => (c === s.key ? null : c))}
                onDrop={() => drop(s.key)}
              >
                <div className="col-head"><b>{s.label}</b><span>{col.length}</span></div>
                {col.map((t) => (
                  <TaskCard key={t.id} t={t} user={state.users[t.assigneeId]}
                    dragging={dragId === t.id}
                    movable={canEditTask(ws)}
                    onStart={canStart(t, state.me.id) ? () => start(t) : null}
                    onDragStart={() => setDragId(t.id)}
                    onDragEnd={() => { setDragId(null); setOverCol(null) }}
                    review={isClient && t.status === 'review' ? <ReviewButtons ws={ws} t={t} compact onRevise={setRevising} /> : null}
                    onOpen={() => setEditing(t)} />
                ))}
                {col.length === 0 && <div className="col-empty">No tasks here</div>}
                {can(ws, 'createTasks') && (!isClient || s.key === 'todo') && (
                  <button className="icon-btn col-add" style={{ width: '100%', justifyContent: 'flex-start', padding: '8px 10px' }}
                    onClick={() => setEditing({ status: s.key })}><IconPlus size={14} />Add</button>
                )}
              </div>
            )
          })}
        </div>
      ) : (
        <div className="card task-list" style={{ overflowX: 'auto' }}>
          <table className="table">
            <thead><tr><th>Task</th><th>Assignee</th><th>Status</th><th className="hide-sm">Priority</th><th>Due</th></tr></thead>
            <tbody>
              {[...tasks].sort((a, b) => (a.due || '9').localeCompare(b.due || '9')).map((t) => {
                const u = state.users[t.assigneeId]
                const d = dueInfo(t)
                return (
                  <tr key={t.id} onClick={() => setEditing(t)} style={{ cursor: 'pointer' }}>
                    <td className="tl-title-cell" style={{ fontWeight: 600, textDecoration: t.status === 'done' ? 'line-through' : 'none' }}>{t.title}</td>
                    <td className="who-cell"><div className="row" style={{ gap: 8 }}><Avatar user={u} size="sm" /><span style={{ fontSize: 13 }}>{u?.name || 'Unassigned'}</span></div></td>
                    <td className="status-cell">
                      {canEditTask(ws) ? (
                        <select className="role-select" value={t.status} onClick={(e) => e.stopPropagation()}
                          onChange={(e) => dispatch({ type: 'moveTask', wsId: ws.id, taskId: t.id, status: e.target.value })}>
                          {STATUSES.map((s) => <option key={s.key} value={s.key} disabled={!canSetStatus(ws, s.key) && t.status !== s.key}>{s.label}</option>)}
                        </select>
                      ) : <span className="chip">{STATUSES.find((s) => s.key === t.status)?.label}</span>}
                      {canStart(t, state.me.id) && <StartButton className="in-list" onStart={() => start(t)} />}
                      {isClient && t.status === 'review' && <ReviewButtons ws={ws} t={t} compact onRevise={setRevising} />}
                    </td>
                    <td className="hide-sm"><span className={`chip p-${t.priority}`}>{t.priority}</span></td>
                    <td className="due-cell"><span className={`due ${d.cls}`}>{d.label}</span></td>
                  </tr>
                )
              })}
              {!tasks.length && <tr><td colSpan={5} className="muted" style={{ textAlign: 'center', padding: 32 }}>No tasks yet.</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {editing && <TaskModal ws={ws} task={editing} onClose={() => setEditing(null)} onRevise={(t) => { setEditing(null); setRevising(t) }} />}
      {revising && <ReviseModal ws={ws} task={revising} onClose={() => setRevising(null)} />}
    </>
  )
}

function TaskCard({ t, user, dragging, movable, onStart, onDragStart, onDragEnd, onOpen, review }) {
  const d = dueInfo(t)
  const started = startedLabel(t)
  return (
    <div
      className={`tcard ${dragging ? 'dragging' : ''} ${t.status === 'done' ? 'is-done' : ''} ${movable ? '' : 'locked'}`}
      draggable={movable}
      title={movable ? undefined : 'View only: you can’t move this task'}
      onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; onDragStart() }}
      onDragEnd={onDragEnd}
      onClick={onOpen}
    >
      <div className="tcard-top">
        <h4>{t.title}</h4>
        {onStart && <StartButton className="go-pill" onStart={onStart} />}
      </div>
      <span className={`chip p-${t.priority}`}>{t.priority}</span>
      {user && <span className="tcard-who">{user.name}</span>}
      {started && t.status === 'doing' && <span className="tcard-started"><IconPlay size={9} />{started}</span>}
      {review}
      <div className="foot">
        <span className={`due ${d.cls}`}>{d.label}</span>
        <Avatar user={user} size="sm" />
      </div>
    </div>
  )
}

export function TaskModal({ ws, task, onClose, onRevise }) {
  const { state, dispatch } = useStore()
  const STATUSES = statusesFor(ws)
  const isClient = ws.myRole === 'client'
  const isNew = !task.id
  const [f, setF] = useState({
    title: '', desc: '', assigneeId: '', status: 'todo', priority: 'medium', start: '', due: '',
    ...task,
  })
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value })
  const me = state.me.id
  const canAssign = can(ws, 'assignTasks')
  const editable = isNew ? can(ws, 'createTasks') : canEditTask(ws)
  const canDelete = !isNew && canEditTask(ws)
  // without "assign" permission you can only leave it unassigned or take it yourself
  const members = ws.members.filter((m) => canAssign || m.userId === me || m.userId === task.assigneeId)
  const badRange = f.start && f.due && f.start > f.due
  const [busy, setBusy] = useState(false)
  const links = splitLinks(f.desc || '').filter((p) => p.href)
  const descRef = useRef(null)
  const [emojiOpen, setEmojiOpen] = useState(false)
  useEffect(() => {
    if (!emojiOpen) return
    const close = (e) => {
      if (e.type === 'keydown') { if (e.key === 'Escape') { e.stopPropagation(); setEmojiOpen(false) } } // close just the picker, not the task
      else if (!e.target.closest('.details-emoji')) setEmojiOpen(false)
    }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', close, true)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close, true) }
  }, [emojiOpen])

  const save = async () => {
    if (!f.title.trim() || badRange || busy || !editable) return
    setBusy(true)
    const ok = await dispatch({ type: 'saveTask', wsId: ws.id, task: { ...f, title: f.title.trim(), assigneeId: f.assigneeId || null } })
    setBusy(false)
    if (ok) onClose()
  }

  return (
    <Modal
      title={isNew ? 'New task' : editable ? 'Edit task' : 'Task'}
      onClose={onClose}
      footer={
        <>
          {canDelete ? (
            <button className="btn danger" onClick={async () => (await dispatch({ type: 'deleteTask', wsId: ws.id, taskId: task.id })) && onClose()}>Delete</button>
          ) : <span />}
          <div className="row">
            <button className="btn ghost" onClick={onClose}>Cancel</button>
            {editable && <button className="btn blue" onClick={save} disabled={!f.title.trim() || badRange || busy}>{busy ? 'Saving…' : isNew ? 'Create task' : 'Save'}</button>}
          </div>
        </>
      }
    >
      {!isNew && canStart(task, me) && (
        <div className="start-banner">
          <div><b>This task is yours.</b><span>Press Go when you begin. It moves to In progress so the founder can see you’re on it.</span></div>
          <StartButton onStart={async () => { if (await dispatch({ type: 'startTask', wsId: ws.id, taskId: task.id })) onClose() }} />
        </div>
      )}
      {!isNew && startedLabel(task) && (
        <p className="started-note"><IconPlay size={10} />{startedLabel(task)} by {state.users[task.assigneeId]?.name || 'the assignee'}</p>
      )}
      {!isNew && isClient && task.status === 'review' && onRevise && (
        <div className="start-banner review-banner">
          <div><b>Ready for your review.</b><span>Check the video link in Work, then approve it or ask for changes.</span></div>
          <ReviewButtons ws={ws} t={task} onRevise={onRevise} />
        </div>
      )}
      {isNew && isClient && <p className="muted" style={{ margin: 0, fontSize: 13 }}>The founders will pick who works on it.</p>}
      {!editable && !isClient && <p className="muted" style={{ margin: 0, fontSize: 13 }}>View only: you don’t have permission to edit this task.</p>}
      <fieldset disabled={!editable} style={{ border: 0, padding: 0, margin: 0, width: '100%', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="field">
        <label>Title</label>
        <input className="input" autoFocus={CAN_AUTOFOCUS && editable} value={f.title} onChange={set('title')} onKeyDown={(e) => e.key === 'Enter' && save()} placeholder="What needs doing?" />
      </div>
      <div className="field">
        <div className="details-label">
          <label>Details</label>
          {editable && (
            <span className="details-emoji">
              <button type="button" className="emoji-btn" aria-label="Insert emoji" title="Insert emoji" aria-expanded={emojiOpen} onClick={() => setEmojiOpen((v) => !v)}><IconSmile size={17} /></button>
              {emojiOpen && <EmojiPicker onPick={(e) => setF((cur) => ({ ...cur, desc: insertAtCursor(descRef.current, cur.desc || '', e) }))} />}
            </span>
          )}
        </div>
        {editable
          ? <textarea ref={descRef} className="textarea" value={f.desc} onChange={set('desc')} placeholder="Brief, links, acceptance criteria…" />
          : <div className="details-view">{f.desc ? <Linkify text={f.desc} /> : <span className="muted">No details</span>}</div>}
        {editable && links.length > 0 && (
          <div className="task-links">
            <span className="mono muted">Links</span>
            {links.map((l, i) => (
              <a key={i} href={l.href} target="_blank" rel="noopener noreferrer" className="link-chip" title={l.href}>
                <IconArrowUpRight size={12} />{l.text.replace(/^https?:\/\/(www\.)?/i, '').slice(0, 48)}{l.text.length > 56 ? '…' : ''}
              </a>
            ))}
          </div>
        )}
      </div>
      <div className="grid2">
        {!isClient && <div className="field">
          <label>Assign to</label>
          <select className="select" value={f.assigneeId || ''} onChange={set('assigneeId')}>
            <option value="">Unassigned</option>
            {members.filter((m) => m.role !== 'client').map((m) => <option key={m.userId} value={m.userId}>{state.users[m.userId]?.name}{m.userId === me ? ' (me)' : ''}</option>)}
          </select>
        </div>}
        <div className="field">
          <label>Priority</label>
          <select className="select" value={f.priority} onChange={set('priority')}>
            {PRIORITIES.map((p) => <option key={p} value={p}>{p[0].toUpperCase() + p.slice(1)}</option>)}
          </select>
        </div>
        <div className="field">
          <label>Start</label>
          <input type="date" className="input" value={f.start} onChange={set('start')} />
        </div>
        <div className="field">
          <label>Due</label>
          <input type="date" className="input" value={f.due} onChange={set('due')} />
        </div>
      </div>
      {badRange && <span style={{ color: 'var(--danger)', fontSize: 13 }}>Due date is before the start date.</span>}
      {!isClient && <div className="field">
        <label>Status</label>
        <div className="seg" style={{ alignSelf: 'flex-start', flexWrap: 'wrap' }}>
          {STATUSES.map((s) => (
            <button key={s.key} type="button" className={f.status === s.key ? 'on' : ''} disabled={!canSetStatus(ws, s.key) && task.status !== s.key}
              title={canSetStatus(ws, s.key) ? undefined : 'Only the founders move tasks to Review or Delivered here'} onClick={() => setF({ ...f, status: s.key })}>{s.label}</button>
          ))}
        </div>
      </div>}
      {isClient && !isNew && <div className="field"><label>Status</label><span className="chip" style={{ alignSelf: 'flex-start' }}>{STATUSES.find((s) => s.key === task.status)?.label}</span></div>}
      </fieldset>
    </Modal>
  )
}
