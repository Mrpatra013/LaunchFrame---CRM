import { useEffect, useRef, useState } from 'react'
import { useStore } from '../store.jsx'
import { SUPABASE_KEY, SUPABASE_URL, supabase } from '../lib/supabase.js'
import { Avatar, CAN_AUTOFOCUS, Modal, useConfirm } from './ui.jsx'
import {
  IconCheck, IconMenu, IconMic, IconMicOff, IconMinimize, IconPhone, IconPhoneOff, IconPlus,
  IconScreen, IconUserPlus, IconVideo, IconVideoOff,
} from './Icons.jsx'

/* Meetings: live voice and video calls (LiveKit Cloud), under Plan.
 * Only the Founder and co-founders start a meeting, add people and end it for everyone
 * (the database enforces it: 0021_meetings.sql). People who are added get rung: a full-screen
 * card with a ringtone here, and a call ping on their phone every few seconds. */

const FREE_MINUTES = 5000 // LiveKit Cloud free plan, per month (participant minutes)
const STATUS = { ringing: 'Ringing…', joined: 'In call', declined: 'Declined', missed: 'Missed', left: 'Left' }

const kindLabel = (k) => (k === 'voice' ? 'Voice call' : 'Video call')
const KindIcon = ({ kind, size = 15 }) => (kind === 'voice' ? <IconPhone size={size} /> : <IconVideo size={size} />)
const fmtDur = (sec) => {
  const m = Math.round(sec / 60)
  if (m < 1) return 'under a minute'
  if (m < 60) return `${m} min`
  return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`
}
const clock = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000))
  const hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60
  return `${hh ? `${hh}:` : ''}${String(mm).padStart(hh ? 2 : 1, '0')}:${String(ss).padStart(2, '0')}`
}
const when = (ms) => {
  const d = new Date(ms), now = new Date()
  const day = d.toDateString() === now.toDateString() ? 'Today'
    : new Date(now.getTime() - 86400000).toDateString() === d.toDateString() ? 'Yesterday'
      : d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })
  return `${day}, ${d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`
}
const firstName = (u) => (u?.name || 'Someone').split(' ')[0]
const listNames = (names) => (names.length > 3 ? `${names.slice(0, 3).join(', ')} +${names.length - 3}` : names.join(', ').replace(/, ([^,]*)$/, ' and $1'))

/** Seconds someone has been in a meeting, counting the stretch they're in now. */
const secondsIn = (m, x) => x.seconds + (x.status === 'joined' && x.joinedAt && m.status === 'live' ? Math.max(0, (Date.now() - x.joinedAt) / 1000) : 0)

/** Re-render every `ms` (timers). */
function useNow(ms = 1000, on = true) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    if (!on) return
    const t = setInterval(() => setNow(Date.now()), ms)
    return () => clearInterval(t)
  }, [ms, on])
  return now
}

/** Close call pings still on screen (this device), e.g. once the call is answered here. */
const clearCallNotifications = () => {
  navigator.serviceWorker?.getRegistration?.().then((r) => r?.getNotifications?.()).then((list) => {
    list?.forEach((n) => n.tag?.startsWith('call:') && n.close())
  }).catch(() => {})
}

/* ------------------------------------------------------------------ page */

export default function Meetings({ openMenu, callId, onJoin }) {
  const { state } = useStore()
  const me = state.me
  const [starting, setStarting] = useState(false)
  useNow(30_000)

  const live = state.meetings.filter((m) => m.status === 'live')
  const past = state.meetings.filter((m) => m.status === 'ended').slice(0, 60)
  const monthStart = new Date(); monthStart.setDate(1); monthStart.setHours(0, 0, 0, 0)
  const thisMonth = state.meetings.filter((m) => m.startedAt >= monthStart.getTime())
  const callsThisMonth = thisMonth.length
  const minutesThisMonth = Math.round(thisMonth
    .reduce((n, m) => n + m.members.reduce((k, x) => k + secondsIn(m, x), 0), 0) / 60)

  return (
    <>
      <header className="ws-head sched-head meet-head">
        <div className="ws-head-top">
          <div>
            <button className="btn ghost sm menu-btn" onClick={openMenu} style={{ marginBottom: 12 }}><IconMenu size={15} />Menu</button>
            <div className="eyebrow sched-eyebrow" style={{ marginBottom: 10 }}>Plan · Meetings</div>
            <h1 className="ws-title">Meetings</h1>
          </div>
          {me.isOwner && (
            <button className="btn blue meet-start" onClick={() => setStarting(true)}><IconPlus size={15} />Start meeting</button>
          )}
        </div>
        <dl className="meet-stats">
          <div className={live.length ? 'on' : ''}><dt>Live now</dt><dd>{live.length ? <span className="live-dot">{live.length}</span> : '0'}</dd></div>
          <div><dt>Calls this month</dt><dd>{callsThisMonth}</dd></div>
          {me.isOwner && (
            <div title="LiveKit counts every minute each person spends in a call">
              <dt>Minutes used</dt><dd>{minutesThisMonth.toLocaleString()}<small> of {FREE_MINUTES.toLocaleString()} free</small></dd>
            </div>
          )}
        </dl>
      </header>

      <div className="view meet-view">
        <section>
          <div className="eyebrow meet-sec">Live now</div>
          {live.length ? (
            <div className="meet-live">
              {live.map((m) => <LiveCard key={m.id} m={m} inCall={callId === m.id} onJoin={() => onJoin(m.id)} />)}
            </div>
          ) : (
            <div className="meet-empty">
              <span className="meet-empty-ico"><IconVideo size={22} /></span>
              <div>
                <b>No call right now</b>
                <p className="muted">{me.isOwner ? 'Start a meeting and pick who joins. Everyone you add gets a ringing call on their phone.' : 'When the founder or a co-founder adds you to a meeting, it rings here and on your phone.'}</p>
              </div>
            </div>
          )}
        </section>

        {past.length > 0 && (
          <section>
            <div className="eyebrow meet-sec">Recent</div>
            <div className="meet-past">
              {past.map((m) => <PastRow key={m.id} m={m} />)}
            </div>
          </section>
        )}
      </div>

      {starting && <StartMeeting onClose={() => setStarting(false)} onStarted={(id) => { setStarting(false); onJoin(id, true) }} />}
    </>
  )
}

function LiveCard({ m, inCall, onJoin }) {
  const { state } = useStore()
  const me = state.me.id
  const mine = m.members.find((x) => x.userId === me)
  const inIt = m.members.filter((x) => x.status === 'joined')
  const ringing = m.members.filter((x) => x.status === 'ringing')
  const host = state.users[m.createdBy]
  const now = useNow(1000)
  return (
    <article className={`meet-card ${inCall ? 'on' : ''}`}>
      <div className="meet-card-top">
        <span className="meet-kind"><KindIcon kind={m.kind} />{kindLabel(m.kind)}</span>
        <span className="live-dot">Live · {clock(now - m.startedAt)}</span>
      </div>
      <h3>{m.title}</h3>
      <p className="muted">Started by {m.createdBy === me ? 'you' : host?.name || 'someone'}</p>
      <div className="meet-people">
        <div className="meet-stack">
          {inIt.slice(0, 6).map((x) => <span key={x.userId}><Avatar user={state.users[x.userId]} size="sm" status={false} /></span>)}
        </div>
        <span className="muted">{inIt.length} in call{ringing.length ? ` · ${ringing.length} ringing` : ''}</span>
      </div>
      <button className={`btn ${inCall ? 'ghost' : 'go'}`} onClick={onJoin}>
        {inCall ? 'Return to call' : mine?.status === 'ringing' ? <><IconPhone size={15} />Answer</> : <><KindIcon kind={m.kind} />{mine?.status === 'joined' ? 'Rejoin' : 'Join'}</>}
      </button>
    </article>
  )
}

function PastRow({ m }) {
  const { state } = useStore()
  const me = state.me.id
  const mine = m.members.find((x) => x.userId === me)
  const came = m.members.filter((x) => x.seconds > 0)
  const outcome = mine?.status === 'missed' ? { cls: 'missed', text: 'Missed' }
    : mine?.status === 'declined' ? { cls: 'declined', text: 'Declined' }
      : mine?.seconds ? { cls: '', text: `You: ${fmtDur(mine.seconds)}` } : { cls: '', text: '' }
  return (
    <div className="meet-row">
      <span className={`meet-row-ico ${outcome.cls}`}><KindIcon kind={m.kind} size={15} /></span>
      <div className="meet-row-main">
        <b>{m.title}</b>
        <span className="muted">{when(m.startedAt)} · {fmtDur(((m.endedAt || m.startedAt) - m.startedAt) / 1000)} · {came.length} joined</span>
      </div>
      <div className="meet-stack meet-row-ppl">
        {came.slice(0, 4).map((x) => <span key={x.userId}><Avatar user={state.users[x.userId]} size="sm" status={false} /></span>)}
      </div>
      {outcome.text && <span className={`meet-outcome ${outcome.cls}`}>{outcome.text}</span>}
    </div>
  )
}

/** Tick-list of people (everyone you share a workspace with), like Schedule's guest picker. */
function PeoplePicker({ people, picked, setPicked, note }) {
  const { state } = useStore()
  return (
    <div className="field">
      <div className="guest-head">
        <label>People{picked.length > 0 && <span className="muted"> · {picked.length} selected</span>}</label>
        {people.length > 1 && (
          <button type="button" className="link" onClick={() => setPicked(picked.length === people.length ? [] : people.map((p) => p.id))}>
            {picked.length === people.length ? 'Clear' : 'Select all'}
          </button>
        )}
      </div>
      {people.length ? (
        <div className="guest-pick" role="group" aria-label="People">
          {people.map((p) => {
            const on = picked.includes(p.id)
            return (
              <button key={p.id} type="button" role="checkbox" aria-checked={on} className={`guest-opt ${on ? 'on' : ''}`}
                onClick={() => setPicked((g) => (on ? g.filter((x) => x !== p.id) : [...g, p.id]))}>
                <Avatar user={state.users[p.id] || p} size="sm" />
                <span className="nm">{p.name}</span>
                {p.note && <em className="rsvp">{p.note}</em>}
                <span className="tick" aria-hidden="true">{on && <IconCheck size={13} />}</span>
              </button>
            )
          })}
        </div>
      ) : <p className="muted" style={{ margin: 0, fontSize: 13 }}>No one else to add.</p>}
      {note && <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>{note}</p>}
    </div>
  )
}

function StartMeeting({ onClose, onStarted }) {
  const { state, dispatch } = useStore()
  const [title, setTitle] = useState('')
  const [kind, setKind] = useState('video')
  const [picked, setPicked] = useState([])
  const [busy, setBusy] = useState(false)
  const people = state.contacts.filter((u) => u.id !== state.me.id)
  const submit = async (e) => {
    e?.preventDefault()
    if (busy || !picked.length) return
    setBusy(true)
    const id = await dispatch({ type: 'startMeeting', title: title.trim() || (kind === 'voice' ? 'Voice call' : 'Video call'), kind, memberIds: picked })
    setBusy(false)
    if (id) onStarted(id)
  }
  return (
    <Modal title="Start meeting" onClose={onClose}
      footer={<>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn blue" onClick={submit} disabled={busy || !picked.length}>
          {busy ? 'Starting…' : <><KindIcon kind={kind} />Start {kind === 'voice' ? 'voice' : 'video'} call</>}
        </button>
      </>}>
      <form onSubmit={submit} style={{ display: 'contents' }}>
        <div className="field">
          <label>Title</label>
          <input className="input" autoFocus={CAN_AUTOFOCUS} maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Daily standup, Client review" />
        </div>
        <div className="field">
          <label>Type</label>
          <div className="seg" role="radiogroup" aria-label="Call type">
            {[['video', 'Video'], ['voice', 'Voice']].map(([k, l]) => (
              <button key={k} type="button" role="radio" aria-checked={kind === k} className={kind === k ? 'on' : ''} onClick={() => setKind(k)}>
                <KindIcon kind={k} />{l}
              </button>
            ))}
          </div>
        </div>
        <PeoplePicker people={people} picked={picked} setPicked={setPicked} note={picked.length ? 'Everyone you pick gets a ringing call on their phone as soon as you start.' : 'Pick at least one person.'} />
      </form>
    </Modal>
  )
}

/* ------------------------------------------------------------------ ringing + the call */

/** Ringtone (two short beeps every 3 s) and vibration while `on`. */
function useRingtone(on) {
  useEffect(() => {
    if (!on) return
    let ctx = null
    try { ctx = new (window.AudioContext || window.webkitAudioContext)() } catch { /* no audio */ }
    const ring = () => {
      if (ctx && ctx.state !== 'closed') {
        ctx.resume?.().catch(() => {})
        const t = ctx.currentTime
        for (const off of [0, 0.5]) {
          const g = ctx.createGain()
          g.gain.setValueAtTime(0, t + off)
          g.gain.linearRampToValueAtTime(0.16, t + off + 0.03)
          g.gain.setValueAtTime(0.16, t + off + 0.36)
          g.gain.linearRampToValueAtTime(0, t + off + 0.42)
          g.connect(ctx.destination)
          for (const f of [440, 480]) {
            const o = ctx.createOscillator()
            o.frequency.value = f
            o.connect(g)
            o.start(t + off)
            o.stop(t + off + 0.45)
          }
        }
      }
      try { navigator.vibrate?.([700, 300, 700]) } catch { /* not allowed */ }
    }
    ring()
    const t = setInterval(ring, 3000)
    return () => { clearInterval(t); try { navigator.vibrate?.(0) } catch { /* ignore */ } ctx?.close?.().catch(() => {}) }
  }, [on])
}

/** Always mounted while signed in: the incoming call card and the call itself. */
export function CallLayer({ callId, setCallId, min, setMin }) {
  const { state, dispatch } = useStore()
  const me = state.me.id
  const now = useNow(5000)
  const [dismissed, setDismissed] = useState(() => new Set()) // answered here: hide before the server catches up
  const incoming = state.meetings.find((m) => {
    const x = m.status === 'live' && m.id !== callId && m.members.find((y) => y.userId === me && y.status === 'ringing')
    return x && now - x.invitedAt < 60_000 && !dismissed.has(`${m.id}:${x.invitedAt}`)
  })
  useRingtone(!!incoming)
  useEffect(() => { if (incoming) clearCallNotifications() }, [incoming?.id])

  const mineOf = (m) => m.members.find((y) => y.userId === me)
  const hide = (m) => setDismissed((s) => new Set(s).add(`${m.id}:${mineOf(m)?.invitedAt}`))

  const accept = async (m) => {
    hide(m)
    if (callId && callId !== m.id) await dispatch({ type: 'meetingStatus', id: callId, status: 'left' })
    if (await dispatch({ type: 'meetingStatus', id: m.id, status: 'joined' })) { setCallId(m.id); setMin(false) }
  }
  const decline = (m) => { hide(m); dispatch({ type: 'meetingStatus', id: m.id, status: 'declined' }) }

  return (
    <>
      {incoming && <IncomingCall m={incoming} busy={!!callId} onAccept={() => accept(incoming)} onDecline={() => decline(incoming)} />}
      {callId && <CallScreen key={callId} id={callId} min={min} setMin={setMin} onClose={() => { setCallId(null); setMin(false) }} />}
    </>
  )
}

function IncomingCall({ m, busy, onAccept, onDecline }) {
  const { state } = useStore()
  const me = state.me.id
  const caller = state.users[m.members.find((x) => x.userId === me)?.invitedBy] || state.users[m.createdBy]
  const inIt = m.members.filter((x) => x.status === 'joined')
  return (
    <div className="ring-overlay" role="alertdialog" aria-label={`${caller?.name || 'Someone'} is calling`}>
      <div className="ring-card">
        <div className="eyebrow ring-kind"><KindIcon kind={m.kind} />{kindLabel(m.kind)}</div>
        <div className="ring-avatar"><Avatar user={caller} size="xl" status={false} /></div>
        <h2>{caller?.name || 'Someone'}<br /><span>is calling you</span></h2>
        <p className="ring-title">{m.title}</p>
        {inIt.length > 0 && <p className="ring-in">In the call: {listNames(inIt.map((x) => (x.userId === me ? 'you' : firstName(state.users[x.userId]))))}</p>}
        {busy && <p className="ring-in">Answering ends the call you’re in.</p>}
        <div className="ring-actions">
          <button className="ring-btn decline" onClick={onDecline} aria-label="Decline"><IconPhoneOff size={26} /><span>Decline</span></button>
          <button className="ring-btn accept" onClick={onAccept} aria-label="Answer"><KindIcon kind={m.kind} size={26} /><span>Answer</span></button>
        </div>
      </div>
    </div>
  )
}

/** One camera or screen picture. */
function VideoView({ track, mirror = false, fit = 'cover' }) {
  const ref = useRef(null)
  useEffect(() => {
    const el = ref.current
    if (!track || !el) return
    track.attach(el)
    return () => { track.detach(el) }
  }, [track])
  return <video ref={ref} autoPlay playsInline muted className={`vid ${mirror ? 'mirror' : ''}`} style={{ objectFit: fit }} />
}

function CallScreen({ id, min, setMin, onClose }) {
  const { state, dispatch, say } = useStore()
  const me = state.me
  const meeting = state.meetings.find((m) => m.id === id)
  const kind = meeting?.kind || 'video'
  const [lk, setLk] = useState(null) // the livekit-client module (loaded only for calls)
  const roomRef = useRef(null)
  const [, setTick] = useState(0)
  const [phase, setPhase] = useState('connecting') // connecting | live | error | dropped
  const [err, setErr] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [adding, setAdding] = useState(false)
  const [needAudio, setNeedAudio] = useState(false)
  const audioBox = useRef(null)
  const leaving = useRef(false)
  const [confirmNode, ask] = useConfirm()
  const now = useNow(1000)

  // connect to the call room
  useEffect(() => {
    let cancelled = false
    let room = null
    setPhase('connecting')
    ;(async () => {
      try {
        const mod = await import('livekit-client')
        const { data, error } = await supabase.functions.invoke('livekit-token', { body: { meetingId: id } })
        if (error) {
          let msg = error.message
          try { msg = (await error.context.json()).error || msg } catch { /* not JSON */ }
          if (/Failed to send|FunctionsFetchError/i.test(msg)) msg = 'Couldn’t reach the call service. Check your internet.'
          throw new Error(msg)
        }
        if (cancelled) return
        room = new mod.Room({ adaptiveStream: true, dynacast: true })
        roomRef.current = room
        setLk(mod)
        const E = mod.RoomEvent
        const bump = () => setTick((t) => t + 1)
        ;[E.ParticipantConnected, E.ParticipantDisconnected, E.TrackPublished, E.TrackUnpublished, E.TrackSubscribed, E.TrackUnsubscribed,
          E.TrackMuted, E.TrackUnmuted, E.LocalTrackPublished, E.LocalTrackUnpublished, E.ActiveSpeakersChanged, E.ConnectionStateChanged,
        ].forEach((ev) => room.on(ev, bump))
        room.on(E.TrackSubscribed, (track) => { if (track.kind === 'audio') audioBox.current?.appendChild(track.attach()) })
        room.on(E.TrackUnsubscribed, (track) => { track.detach().forEach((el) => el.remove()) })
        room.on(E.AudioPlaybackStatusChanged, () => setNeedAudio(!room.canPlaybackAudio))
        room.on(E.Disconnected, () => { if (!leaving.current && !cancelled) setPhase('dropped') })
        await room.connect(data.url, data.token)
        if (cancelled) { room.disconnect(); return }
        setPhase('live')
        clearCallNotifications()
        try { await room.localParticipant.setMicrophoneEnabled(true) } catch { say('Microphone is blocked: allow it in your browser so people can hear you.') }
        if (kind === 'video') {
          try { await room.localParticipant.setCameraEnabled(true) } catch { say('Camera is blocked: allow it in your browser so people can see you.') }
        }
        setNeedAudio(!room.canPlaybackAudio)
        bump()
      } catch (e) {
        if (!cancelled) { setErr(e?.message || String(e)); setPhase('error') }
      }
    })()
    return () => { cancelled = true; room?.disconnect(); roomRef.current = null }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, attempt])

  // still here: check in every 20 s (and rejoin if the server thought we'd gone)
  useEffect(() => {
    const beat = async () => {
      const { data } = await supabase.rpc('meeting_heartbeat', { p_meeting: id })
      if (!data && !leaving.current) await supabase.rpc('set_meeting_status', { p_meeting: id, p_status: 'joined' })
    }
    const t = setInterval(() => beat().catch(() => {}), 20_000)
    return () => clearInterval(t)
  }, [id])

  // closing the app: leave right away (keepalive lets it finish while the page closes)
  useEffect(() => {
    let token = null
    supabase.auth.getSession().then(({ data }) => { token = data.session?.access_token ?? null })
    const bye = () => {
      if (!token || leaving.current) return
      fetch(`${SUPABASE_URL}/rest/v1/rpc/set_meeting_status`, {
        method: 'POST', keepalive: true, body: JSON.stringify({ p_meeting: id, p_status: 'left' }),
        headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      }).catch(() => {})
    }
    window.addEventListener('pagehide', bye)
    return () => window.removeEventListener('pagehide', bye)
  }, [id])

  // the meeting ended (someone ended it for everyone)
  const ended = meeting?.status === 'ended'
  useEffect(() => {
    if (!ended || leaving.current) return
    leaving.current = true
    roomRef.current?.disconnect()
    say('The meeting has ended.')
    onClose()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ended])

  const leave = async () => {
    leaving.current = true
    roomRef.current?.disconnect()
    onClose()
    await dispatch({ type: 'meetingStatus', id, status: 'left' })
  }
  const endForAll = async () => {
    if (!(await ask({ title: 'End for everyone?', message: 'The call ends for everyone in it, and anyone still ringing stops ringing.', confirmLabel: 'End meeting' }))) return
    leaving.current = true
    const ok = await dispatch({ type: 'endMeeting', id })
    if (!ok) { leaving.current = false; return }
    roomRef.current?.disconnect()
    onClose()
  }

  const room = roomRef.current
  const local = room?.localParticipant
  const micOn = !!local?.isMicrophoneEnabled
  const camOn = !!local?.isCameraEnabled
  const sharing = !!local?.isScreenShareEnabled
  const canShare = typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getDisplayMedia && !/Android|iPhone|iPad/i.test(navigator.userAgent)
  const toggle = async (what) => {
    if (!local) return
    try {
      if (what === 'mic') await local.setMicrophoneEnabled(!micOn)
      if (what === 'cam') await local.setCameraEnabled(!camOn)
      if (what === 'screen') await local.setScreenShareEnabled(!sharing)
    } catch (e) {
      if (!/Permission|NotAllowed|denied/i.test(e?.message || '')) say(e?.message || 'That didn’t work.')
      else say(what === 'screen' ? 'Screen sharing was cancelled.' : `Allow the ${what === 'mic' ? 'microphone' : 'camera'} in your browser first.`)
    }
    setTick((t) => t + 1)
  }

  // people in the room: you first, then everyone else
  const parts = room && lk ? [room.localParticipant, ...room.remoteParticipants.values()] : []
  const userOf = (p) => state.users[p.identity] || { id: p.identity, name: p.name || 'Someone' }
  const camOf = (p) => { const pub = p.getTrackPublication(lk.Track.Source.Camera); return pub && !pub.isMuted ? pub.track : null }
  const screens = parts.map((p) => { const pub = p.getTrackPublication(lk.Track.Source.ScreenShare); return pub?.track ? { p, track: pub.track } : null }).filter(Boolean)
  const inRoom = new Set(parts.map((p) => p.identity))
  const others = (meeting?.members || []).filter((x) => !inRoom.has(x.userId) && x.userId !== me.id)
  const elapsed = meeting ? clock(now - meeting.startedAt) : ''

  const controls = (
    <>
      <button className={`call-btn ${micOn ? '' : 'off'}`} onClick={() => toggle('mic')} aria-label={micOn ? 'Mute' : 'Unmute'} title={micOn ? 'Mute' : 'Unmute'} disabled={phase !== 'live'}>
        {micOn ? <IconMic size={20} /> : <IconMicOff size={20} />}
      </button>
      {!min && (
        <button className={`call-btn ${camOn ? '' : 'off'}`} onClick={() => toggle('cam')} aria-label={camOn ? 'Turn camera off' : 'Turn camera on'} title={camOn ? 'Camera off' : 'Camera on'} disabled={phase !== 'live'}>
          {camOn ? <IconVideo size={20} /> : <IconVideoOff size={20} />}
        </button>
      )}
      {!min && canShare && (
        <button className={`call-btn ${sharing ? 'active' : ''}`} onClick={() => toggle('screen')} aria-label={sharing ? 'Stop sharing' : 'Share screen'} title={sharing ? 'Stop sharing' : 'Share screen'} disabled={phase !== 'live'}>
          <IconScreen size={20} />
        </button>
      )}
      {!min && me.isOwner && (
        <button className="call-btn" onClick={() => setAdding(true)} aria-label="Add people" title="Add people"><IconUserPlus size={20} /></button>
      )}
      <button className="call-btn" onClick={() => setMin(!min)} aria-label={min ? 'Back to call' : 'Minimise'} title={min ? 'Back to call' : 'Minimise'}>
        {min ? <IconVideo size={20} /> : <IconMinimize size={20} />}
      </button>
      <button className="call-btn hang" onClick={leave} aria-label="Leave call" title="Leave"><IconPhoneOff size={22} /></button>
    </>
  )

  return (
    <>
      <div ref={audioBox} hidden />
      {min ? (
        <div className="call-mini" role="region" aria-label="Call in progress">
          <button className="call-mini-info" onClick={() => setMin(false)}>
            <span className="live-dot" />
            <b>{meeting?.title || 'Call'}</b>
            <span className="mono">{elapsed}</span>
          </button>
          <div className="call-mini-btns">{controls}</div>
        </div>
      ) : (
        <div className="call" role="dialog" aria-label={`Call: ${meeting?.title || ''}`}>
          <header className="call-head">
            <div className="call-title">
              <span className="eyebrow"><KindIcon kind={kind} />{kindLabel(kind)} · <span className="mono">{elapsed}</span></span>
              <h2>{meeting?.title || 'Call'}</h2>
            </div>
            {me.isOwner && <button className="btn sm call-end" onClick={endForAll}>End for all</button>}
          </header>

          {others.length > 0 && (
            <div className="call-others">
              {others.map((x) => (
                <span key={x.userId} className={`call-chip ${x.status}`}>
                  <Avatar user={state.users[x.userId]} size="sm" status={false} />
                  {firstName(state.users[x.userId])}<em>{STATUS[x.status]}</em>
                </span>
              ))}
            </div>
          )}

          <div className="call-stage">
            {phase === 'connecting' && <div className="call-msg">Connecting…</div>}
            {phase === 'error' && (
              <div className="call-msg">
                <p>{err}</p>
                <div className="row"><button className="btn blue" onClick={() => setAttempt((a) => a + 1)}>Try again</button><button className="btn ghost light" onClick={leave}>Leave</button></div>
              </div>
            )}
            {phase === 'dropped' && (
              <div className="call-msg">
                <p>Connection lost.</p>
                <div className="row"><button className="btn blue" onClick={() => setAttempt((a) => a + 1)}>Reconnect</button><button className="btn ghost light" onClick={leave}>Leave</button></div>
              </div>
            )}
            {phase === 'live' && (
              <div className={`call-grid n${Math.min(parts.length + screens.length, 9)} ${screens.length ? 'with-screen' : ''}`}>
                {screens.map(({ p, track }) => (
                  <div key={`s-${p.identity}`} className="tile screen">
                    <VideoView track={track} fit="contain" />
                    <span className="tile-name">{p.isLocal ? 'Your screen' : `${firstName(userOf(p))}’s screen`}</span>
                  </div>
                ))}
                {parts.map((p) => {
                  const cam = camOf(p)
                  return (
                    <div key={p.identity} className={`tile ${p.isSpeaking ? 'speaking' : ''}`}>
                      {cam ? <VideoView track={cam} mirror={p.isLocal} /> : <div className="tile-avatar"><Avatar user={userOf(p)} size="xl" status={false} /></div>}
                      <span className="tile-name">
                        {!p.isMicrophoneEnabled && <IconMicOff size={13} />}
                        {p.isLocal ? 'You' : userOf(p).name}
                      </span>
                    </div>
                  )
                })}
              </div>
            )}
            {phase === 'live' && parts.length === 1 && others.some((x) => x.status === 'ringing') && <div className="call-wait">Ringing {listNames(others.filter((x) => x.status === 'ringing').map((x) => firstName(state.users[x.userId])))}…</div>}
            {needAudio && phase === 'live' && (
              <button className="btn blue call-audio" onClick={() => room?.startAudio().then(() => setNeedAudio(false)).catch(() => {})}>Tap to turn on sound</button>
            )}
          </div>

          <footer className="call-bar">{controls}</footer>
        </div>
      )}
      {adding && meeting && <AddPeople meeting={meeting} onClose={() => setAdding(false)} />}
      {confirmNode}
    </>
  )
}

function AddPeople({ meeting, onClose }) {
  const { state, dispatch, say } = useStore()
  const [picked, setPicked] = useState([])
  const [busy, setBusy] = useState(false)
  const busyIds = new Set(meeting.members.filter((x) => x.status === 'joined' || x.status === 'ringing').map((x) => x.userId))
  const people = state.contacts.filter((u) => u.id !== state.me.id && !busyIds.has(u.id)).map((u) => {
    const st = meeting.members.find((x) => x.userId === u.id)?.status
    return st ? { ...u, note: STATUS[st] } : u
  })
  const submit = async () => {
    if (busy || !picked.length) return
    setBusy(true)
    const n = await dispatch({ type: 'addMeetingMembers', id: meeting.id, memberIds: picked })
    setBusy(false)
    if (n !== null) {
      say(`Ringing ${listNames(picked.map((x) => firstName(state.users[x] || state.contacts.find((c) => c.id === x))))}`)
      onClose()
    }
  }
  return (
    <Modal title="Add people" onClose={onClose}
      footer={<>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn blue" onClick={submit} disabled={busy || !picked.length}>{busy ? 'Adding…' : <><IconPhone size={15} />Ring {picked.length || ''}</>}</button>
      </>}>
      <PeoplePicker people={people} picked={picked} setPicked={setPicked} note="They get a ringing call on their phone straight away." />
    </Modal>
  )
}
