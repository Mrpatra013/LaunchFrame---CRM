import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY

export const isConfigured = Boolean(url && key)
export const SUPABASE_URL = url
export const SUPABASE_KEY = key

/** Teammates sign in with a username; Supabase Auth stores it as this email. */
export const USERNAME_DOMAIN = 'launchframe.invalid'
export const loginEmail = (id) => {
  const v = id.trim().toLowerCase()
  return v.includes('@') ? v : `${v}@${USERNAME_DOMAIN}`
}

/* "Remember me": keep the session in localStorage (survives closing the
 * browser) or sessionStorage (cleared when the tab/browser closes). */
const REMEMBER_KEY = 'lf:remember'
const safe = (fn, fallback = null) => { try { return fn() } catch { return fallback } }

export const getRemember = () => safe(() => localStorage.getItem(REMEMBER_KEY) !== '0', true)
export const setRemember = (on) => safe(() => localStorage.setItem(REMEMBER_KEY, on ? '1' : '0'))

const storage = {
  getItem: (k) => safe(() => localStorage.getItem(k) ?? sessionStorage.getItem(k)),
  setItem: (k, v) => safe(() => {
    if (getRemember()) { localStorage.setItem(k, v); sessionStorage.removeItem(k) }
    else { sessionStorage.setItem(k, v); localStorage.removeItem(k) }
  }),
  removeItem: (k) => safe(() => { localStorage.removeItem(k); sessionStorage.removeItem(k) }),
}

export const supabase = isConfigured
  ? createClient(url, key, { auth: { persistSession: true, autoRefreshToken: true, storage } })
  : null
