// Web Push sender, built only on Web Crypto (no third-party library).
//
// Implements the two standards every browser push service (Google, Apple, Mozilla) expects:
//   RFC 8291 + RFC 8188  message encryption ("aes128gcm"), so only the phone can read the text
//   RFC 8292             VAPID: a signed token that proves the ping comes from this app
//
// Keys: one P-256 key pair for the whole app ("VAPID keys"). The public half goes to browsers
// when they subscribe; the private half stays in the database (public.push_config).

export type PushSubscriptionRow = { endpoint: string; p256dh: string; auth: string }
export type VapidKeys = { publicKey: string; privateJwk: JsonWebKey } // publicKey: base64url raw (65 bytes)

const enc = new TextEncoder()

export const b64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

export const fromB64url = (s: string) => {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4))
  return Uint8Array.from(b, (c) => c.charCodeAt(0))
}

const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let i = 0
  for (const p of parts) { out.set(p, i); i += p.length }
  return out
}

const hmac = async (key: BufferSource, data: BufferSource) => {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, data))
}

/** New app key pair. Run once; the result is stored in public.push_config. */
export async function generateVapidKeys(): Promise<VapidKeys> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))
  const privateJwk = await crypto.subtle.exportKey('jwk', pair.privateKey)
  return { publicKey: b64url(raw), privateJwk }
}

/** VAPID header value for one push service ("vapid t=<signed token>, k=<public key>"). */
export async function vapidAuth(endpoint: string, keys: VapidKeys, subject: string) {
  const header = b64url(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })))
  const claims = b64url(enc.encode(JSON.stringify({
    aud: new URL(endpoint).origin,
    exp: Math.floor(Date.now() / 1000) + 12 * 60 * 60,
    sub: subject,
  })))
  const key = await crypto.subtle.importKey('jwk', keys.privateJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])
  // Web Crypto returns the raw r||s signature, which is exactly what JWS ES256 wants
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(`${header}.${claims}`)))
  return `vapid t=${header}.${claims}.${b64url(sig)}, k=${keys.publicKey}`
}

/** Encrypt one message for one subscription (RFC 8291, single aes128gcm record). */
export async function encryptPayload(sub: PushSubscriptionRow, payload: Uint8Array) {
  const uaPublic = fromB64url(sub.p256dh) // the phone's public key (65 bytes)
  const authSecret = fromB64url(sub.auth) // 16 bytes
  const local = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', local.publicKey))
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, [])
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, local.privateKey, 256))

  const one = new Uint8Array([1])
  const prkKey = await hmac(authSecret, shared)
  const ikm = await hmac(prkKey, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic, one))
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const prk = await hmac(salt, ikm)
  const cek = (await hmac(prk, concat(enc.encode('Content-Encoding: aes128gcm\0'), one))).slice(0, 16)
  const nonce = (await hmac(prk, concat(enc.encode('Content-Encoding: nonce\0'), one))).slice(0, 12)

  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt'])
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, concat(payload, new Uint8Array([2]))))

  const rs = new Uint8Array([0, 0, 0x10, 0]) // record size 4096
  return concat(salt, rs, new Uint8Array([asPublic.length]), asPublic, cipher)
}

/** Send one push. Returns the HTTP status (201/200 = delivered to the push service;
 *  404/410 = this subscription is gone and should be deleted). */
export async function sendPush(sub: PushSubscriptionRow, data: unknown, keys: VapidKeys, subject: string, fetchFn = fetch) {
  const body = await encryptPayload(sub, enc.encode(JSON.stringify(data)))
  const res = await fetchFn(sub.endpoint, {
    method: 'POST',
    headers: {
      Authorization: await vapidAuth(sub.endpoint, keys, subject),
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: '86400', // keep trying for a day if the phone is off
      Urgency: 'high',
    },
    body,
  })
  await res.body?.cancel()
  return res.status
}
