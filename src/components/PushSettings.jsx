import { useEffect, useState } from 'react'
import { Modal } from './ui.jsx'
import { disablePush, enablePush, isIOS, pushEnabled, pushSupport } from '../lib/push.js'

/** "Phone notifications" dialog, opened from the bell in the sidebar footer. */
export default function PushSettings({ onClose }) {
  const support = pushSupport()
  const [on, setOn] = useState(null) // null = checking
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')

  useEffect(() => { pushEnabled().then(setOn, () => setOn(false)) }, [])

  const toggle = async () => {
    setBusy(true); setError(''); setDone('')
    try {
      if (on) { await disablePush(); setOn(false); setDone('Turned off for this device.') }
      else { await enablePush(); setOn(true); setDone('Done! This device will now get a ping when you’re offline.') }
    } catch (e) {
      setError(e.message || 'Something went wrong')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      title="Phone notifications"
      onClose={onClose}
      footer={<>
        <button className="btn ghost" onClick={onClose}>Close</button>
        {support === 'ok' && (
          <button className={`btn ${on ? 'ghost' : 'blue'}`} onClick={toggle} disabled={busy || on === null}>
            {busy ? 'One moment…' : on ? 'Turn off on this device' : 'Turn on for this device'}
          </button>
        )}
      </>}
    >
      <div className="push-dialog">
        <p>Get a notification on this device for new messages, private messages and tasks assigned to you, <b>whenever you’re not in the app</b>.</p>

        {support === 'ok' && (
          <div className={`push-state ${on ? 'on' : ''}`}>
            <i />{on === null ? 'Checking…' : on ? 'On for this device' : 'Off for this device'}
          </div>
        )}

        {support === 'needs-install' && (
          <div className="push-steps">
            <b>On iPhone, add LaunchFrame to your Home Screen first:</b>
            <ol>
              <li>Open this page in <b>Safari</b>.</li>
              <li>Tap the <b>Share</b> button (square with an arrow).</li>
              <li>Choose <b>Add to Home Screen</b>, then <b>Add</b>.</li>
              <li>Open LaunchFrame from the new icon, sign in, and come back here to turn notifications on.</li>
            </ol>
            <span className="muted">Needs iOS 16.4 or newer.</span>
          </div>
        )}

        {support === 'unsupported' && (
          <p className="muted">This browser can’t show notifications. {isIOS ? 'Update your iPhone to iOS 16.4 or newer.' : 'Try Chrome, Edge, Firefox or Safari.'}</p>
        )}

        {error && <p className="push-error">{error}</p>}
        {done && <p className="push-done">{done}</p>}
        <p className="muted small">Turn it on separately on each phone or computer you use. Emails still come as a backup.</p>
      </div>
    </Modal>
  )
}
