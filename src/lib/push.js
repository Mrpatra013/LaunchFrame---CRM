import { supabase } from './supabase.js'

/* Phone / desktop push notifications.
 * The background worker (public/sw.js) shows them; this file turns them on and off for
 * the current device and remembers the device in Supabase (save_push_subscription). */

const ua = typeof navigator !== 'undefined' ? navigator.userAgent : ''
export const isIOS = /iPad|iPhone|iPod/.test(ua) || (ua.includes('Macintosh') && typeof document !== 'undefined' && 'ontouchend' in document)
export const isInstalled = () =>
  window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true

/** 'ok' | 'needs-install' (iPhone in a normal Safari tab) | 'unsupported' */
export function pushSupport() {
  if (typeof window === 'undefined') return 'unsupported'
  const hasApi = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
  if (isIOS && !isInstalled()) return 'needs-install'
  return hasApi ? 'ok' : 'unsupported'
}

/** Register the worker on every app load so it stays up to date. */
export function registerWorker() {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return
  navigator.serviceWorker.register('/sw.js').catch(() => {})
}

const fromB64url = (s) => {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4))
  return Uint8Array.from(b, (c) => c.charCodeAt(0))
}

async function currentSubscription() {
  const reg = await navigator.serviceWorker.getRegistration('/')
  return reg ? reg.pushManager.getSubscription() : null
}

/** Is this device turned on (permission granted and subscribed)? */
export async function pushEnabled() {
  if (pushSupport() !== 'ok' || Notification.permission !== 'granted') return false
  return Boolean(await currentSubscription())
}

/** Turn on for this device. Must be called from a tap (browsers require it). */
export async function enablePush() {
  if (pushSupport() !== 'ok') throw new Error('This browser can’t show notifications')
  const permission = await Notification.requestPermission()
  if (permission !== 'granted') {
    throw new Error(permission === 'denied'
      ? 'Notifications are blocked for this site. Allow them in your browser or phone settings, then try again.'
      : 'Notifications were not allowed')
  }
  const reg = await navigator.serviceWorker.register('/sw.js')
  await navigator.serviceWorker.ready
  const { data, error } = await supabase.functions.invoke('notify', { body: { type: 'vapid' } })
  if (error || !data?.publicKey) throw new Error('Couldn’t reach the notification server. Try again in a moment.')
  const key = fromB64url(data.publicKey)

  let sub = await reg.pushManager.getSubscription()
  // a subscription made with another key can't receive our pings: replace it
  if (sub && sub.options?.applicationServerKey) {
    const old = new Uint8Array(sub.options.applicationServerKey)
    if (old.length !== key.length || old.some((b, i) => b !== key[i])) { await sub.unsubscribe(); sub = null }
  }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })

  const json = sub.toJSON()
  const { error: saveError } = await supabase.rpc('save_push_subscription', {
    p_endpoint: json.endpoint, p_p256dh: json.keys.p256dh, p_auth: json.keys.auth, p_user_agent: ua.slice(0, 399),
  })
  if (saveError) throw new Error('Couldn’t save this device. Try again.')
  return true
}

/** Turn off for this device (also used on sign-out). Never throws. */
export async function disablePush() {
  try {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return
    const sub = await currentSubscription()
    if (!sub) return
    await supabase.rpc('remove_push_subscription', { p_endpoint: sub.endpoint }).then(() => {}, () => {})
    await sub.unsubscribe()
  } catch { /* best effort */ }
}
