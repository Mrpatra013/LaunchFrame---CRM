import React from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.jsx'
import { StoreProvider } from './store.jsx'
import { isConfigured } from './lib/supabase.js'
import { registerWorker } from './lib/push.js'
import './styles.css'

function SetupNeeded() {
  return (
    <div className="setup">
      <h1>Connect Supabase</h1>
      <p>LaunchFrame CRM needs a Supabase project for accounts and data. Create <code>agency-hub/.env.local</code> with your project's URL and publishable key, then restart <code>npm run dev</code>:</p>
      <pre>VITE_SUPABASE_URL=https://YOUR-REF.supabase.co{'\n'}VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_…</pre>
      <p className="muted">Full steps are in the README.</p>
    </div>
  )
}

registerWorker()

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    {isConfigured ? <StoreProvider><App /></StoreProvider> : <SetupNeeded />}
  </React.StrictMode>
)
