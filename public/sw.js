/* LaunchFrame background worker: shows phone/desktop notifications sent by the
 * `notify` Edge Function, and opens the app when one is tapped.
 * It does no caching: the app always loads fresh from the server. */

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))

self.addEventListener('push', (event) => {
  let data = {}
  try { data = event.data ? event.data.json() : {} } catch { data = { body: event.data && event.data.text() } }
  const title = data.title || 'LaunchFrame CRM'
  const base = { icon: '/icon-192.png', badge: '/icon-192.png', data: { url: data.url || '/' } }
  event.waitUntil((async () => {
    // the newest message: buzzes
    await self.registration.showNotification(title, {
      ...base,
      body: data.body || '',
      tag: data.tag || undefined, // one notification per conversation: a newer one replaces it
      renotify: Boolean(data.tag), // …but still buzz for the newer one
      // a meeting ringing: stays on screen and buzzes like a call (repeated every few seconds)
      ...(data.call ? { requireInteraction: true, vibrate: [700, 300, 700, 300, 700] } : {}),
    })
    // other unread conversations, quietly. While a phone has no internet an iPhone keeps only the
    // newest ping, so each ping carries the rest and nothing gets lost.
    for (const t of Array.isArray(data.also) ? data.also : []) {
      if (!t || !t.tag) continue
      if ((await self.registration.getNotifications({ tag: t.tag })).length) continue // already on screen
      await self.registration.showNotification(t.title || 'LaunchFrame CRM', { ...base, body: t.body || '', tag: t.tag, renotify: false, silent: true })
    }
  })())
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = new URL(event.notification.data?.url || '/', self.registration.scope).href
  event.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    const same = open.find((c) => new URL(c.url).origin === self.location.origin)
    if (same) { same.postMessage({ type: 'open', url }); await same.focus(); return }
    await self.clients.openWindow(url)
  })())
})
