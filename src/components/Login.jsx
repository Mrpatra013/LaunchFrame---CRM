import { useState } from 'react'
import { getRemember, loginEmail, setRemember, supabase } from '../lib/supabase.js'
import { IconArrowRight } from './Icons.jsx'
import { CAN_AUTOFOCUS } from './ui.jsx'

export default function Login() {
  const [id, setId] = useState('')
  const [password, setPassword] = useState('')
  const [showPw, setShowPw] = useState(false)
  const [remember, setRememberState] = useState(getRemember)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const isEmail = id.includes('@')

  const submit = async (e) => {
    e.preventDefault()
    setError('')
    setNotice('')
    if (!id.trim() || !password) return setError('Enter your email and password.')
    setBusy(true)
    setRemember(remember) // decides where the session is stored
    const { error } = await supabase.auth.signInWithPassword({ email: loginEmail(id), password })
    setBusy(false)
    if (error) setError(error.message === 'Invalid login credentials' ? 'Wrong email or password.' : error.message)
  }

  const resetPassword = async () => {
    const { error } = await supabase.auth.resetPasswordForEmail(id.trim(), { redirectTo: location.origin })
    if (error) setError(error.message)
    else setNotice('If that email has an account, a reset link is on its way.')
  }

  return (
    <div className="login">
      <div className="login-art">
        <svg className="scribble" viewBox="0 0 300 300" fill="none" aria-hidden="true">
          <path d="M40 260 C 20 120, 120 40, 150 120 S 90 260, 160 230 S 280 60, 210 50 S 120 180, 260 200"
            stroke="#f1ead9" strokeWidth="34" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <div className="eyebrow" style={{ color: 'var(--cream)', opacity: .7 }}>LaunchFrame CRM</div>
        <h1>Panic.<br />Don’t<br />Panic.</h1>
        <p>Workspaces, people, channels and deadlines for your agency — in one place. Never be bored, and you will never be boring.</p>
      </div>

      <div className="login-form">
        <form className="login-card" onSubmit={submit}>
          <div className="eyebrow">Private workspace</div>
          <h2>Sign in</h2>

          <div className="field">
            <label htmlFor="id">Email</label>
            <input id="id" className="input" value={id} onChange={(e) => setId(e.target.value)}
              placeholder="you@example.com" type="email" autoComplete="email" autoCapitalize="none" spellCheck={false} autoFocus={CAN_AUTOFOCUS} />
          </div>
          <div className="field">
            <label htmlFor="p">Password</label>
            <div className="pw-wrap">
              <input id="p" type={showPw ? 'text' : 'password'} className="input" value={password} onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password" />
              <button type="button" className="pw-eye" onClick={() => setShowPw((v) => !v)}
                aria-label={showPw ? 'Hide password' : 'Show password'} aria-pressed={showPw} title={showPw ? 'Hide password' : 'Show password'}>
                {showPw ? (
                  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M3 3l18 18" /><path d="M10.6 5.1A9.8 9.8 0 0 1 12 5c5 0 9 4.5 10 7-.4 1-1.3 2.4-2.6 3.7M6.6 6.6C4.3 8 2.7 10.2 2 12c1 2.5 5 7 10 7 1.9 0 3.6-.6 5.1-1.5" /><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" />
                  </svg>
                ) : (
                  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M2 12c1-2.5 5-7 10-7s9 4.5 10 7c-1 2.5-5 7-10 7S3 14.5 2 12z" /><circle cx="12" cy="12" r="3" />
                  </svg>
                )}
              </button>
            </div>
          </div>
          <label className="check">
            <input type="checkbox" checked={remember} onChange={(e) => setRememberState(e.target.checked)} />
            Remember me on this device
          </label>

          {error && <div className="form-error">{error}</div>}
          {notice && <div className="form-notice">{notice}</div>}

          <button className="btn blue" type="submit" disabled={busy} style={{ justifyContent: 'center', padding: '12px 16px' }}>
            {busy ? 'Signing in…' : <>Sign in <IconArrowRight size={15} /></>}
          </button>

          <p className="muted" style={{ margin: 0, fontSize: 13 }}>
            No account? Ask the founder for your login.
            {isEmail && <> · <button type="button" className="link" onClick={resetPassword}>Forgot password?</button></>}
          </p>
        </form>
      </div>
    </div>
  )
}
