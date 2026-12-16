// Supabase Edge Function: write an invoice draft from plain text with Gemini (Clients → Invoices).
//
// POST { prompt } with the signed-in person's session. Only the Founder and co-founders may use it
// (profiles.is_owner, same rule as 0022_clients.sql). Nothing is saved here: the app opens the
// draft in the invoice editor and the founder checks it and saves it.
//
// The saved clients are passed to Gemini so "invoice Acme" picks the existing client (by id).
// Defaults (currency, tax %) come from the business profile.
//
// Secrets (Supabase → Edge Functions → Secrets):
//   GEMINI_API_KEY   from Google AI Studio (aistudio.google.com → Get API key)
//   GEMINI_MODEL     optional, e.g. gemini-2.5-flash (the default); falls back to the next model

import { createClient } from 'jsr:@supabase/supabase-js@2'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

const FALLBACK_MODELS = ['gemini-flash-latest', 'gemini-2.5-flash', 'gemini-flash-lite-latest']

/** Google retires model names often, so ask which Flash models this key can use: newest stable first. */
let discovered: string[] | null = null
async function flashModels(key: string): Promise<string[]> {
  if (discovered) return discovered
  try {
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000', { headers: { 'x-goog-api-key': key } })
    if (!res.ok) return []
    const data = await res.json()
    const ver = (n: string) => Number(n.match(/gemini-(\d+(?:\.\d+)?)/)?.[1] ?? 0)
    const names: string[] = (data?.models ?? [])
      // deno-lint-ignore no-explicit-any
      .filter((m: any) => (m.supportedGenerationMethods ?? []).includes('generateContent'))
      // deno-lint-ignore no-explicit-any
      .map((m: any) => String(m.name || '').replace(/^models\//, ''))
      .filter((n: string) => /^gemini-\d+(\.\d+)?-flash(-lite)?$/.test(n)) // stable Flash only, no preview/exp/tts
    names.sort((a, b) => (Number(a.includes('lite')) - Number(b.includes('lite'))) || ver(b) - ver(a))
    discovered = names.slice(0, 4)
    console.log('gemini models available:', discovered.join(', ') || '(none)')
    return discovered
  } catch {
    return []
  }
}

type Client = { id: string; name: string; company: string; email: string }
export type Draft = {
  client: { id: string | null; name: string; company: string; email: string; phone: string; address: string; gstin: string }
  issue_date: string
  due_date: string | null
  currency: string
  tax_percent: number
  discount: number
  items: { description: string; qty: number; unit_price: number }[]
  notes: string
}

const str = (v: unknown, n: number) => (typeof v === 'string' ? v.trim().slice(0, n) : '')
const num = (v: unknown, min = 0, max = 1e12) => {
  const x = typeof v === 'number' ? v : typeof v === 'string' ? Number(v.replace(/[^0-9.\-]/g, '')) : NaN
  return Number.isFinite(x) ? Math.min(max, Math.max(min, x)) : 0
}
const isDate = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v))

/** Pull the JSON object out of Gemini's reply and make it safe to put in the editor. */
export function parseDraft(text: string, clients: Client[], defaults: { currency: string; tax: number; today: string }): Draft {
  const a = text.indexOf('{'), b = text.lastIndexOf('}')
  if (a === -1 || b <= a) throw new Error('The AI reply had no invoice in it. Try saying it differently.')
  // deno-lint-ignore no-explicit-any
  const raw: any = JSON.parse(text.slice(a, b + 1))
  const c = raw.client && typeof raw.client === 'object' ? raw.client : {}
  const known = typeof c.id === 'string' ? clients.find((x) => x.id === c.id) : undefined
  const items = (Array.isArray(raw.items) ? raw.items : []).slice(0, 50)
    // deno-lint-ignore no-explicit-any
    .map((it: any) => ({ description: str(it?.description, 500), qty: num(it?.qty, 0, 1e6) || 1, unit_price: num(it?.unit_price, 0) }))
    .filter((it: { description: string; unit_price: number }) => it.description || it.unit_price)
  const issue = isDate(raw.issue_date) ? raw.issue_date : defaults.today
  const due = isDate(raw.due_date) && raw.due_date >= issue ? raw.due_date : null
  const currency = typeof raw.currency === 'string' && /^[A-Za-z]{3}$/.test(raw.currency) ? raw.currency.toUpperCase() : defaults.currency
  return {
    client: {
      id: known?.id ?? null,
      name: str(c.name, 200) || known?.name || '',
      company: str(c.company, 200) || known?.company || '',
      email: str(c.email, 200) || known?.email || '',
      phone: str(c.phone, 60),
      address: str(c.address, 1000),
      gstin: str(c.gstin, 30),
    },
    issue_date: issue,
    due_date: due,
    currency,
    tax_percent: raw.tax_percent === undefined || raw.tax_percent === null || raw.tax_percent === '' ? defaults.tax : num(raw.tax_percent, 0, 100),
    discount: num(raw.discount, 0),
    items: items.length ? items : [{ description: '', qty: 1, unit_price: 0 }],
    notes: str(raw.notes, 2000),
  }
}

function buildPrompt(text: string, clients: Client[], defaults: { currency: string; tax: number; today: string }) {
  const shape = {
    client: { id: 'id of a saved client if it clearly matches, else null', name: '', company: '', email: '', phone: '', address: '', gstin: '' },
    issue_date: 'YYYY-MM-DD', due_date: 'YYYY-MM-DD or null', currency: 'ISO code like INR',
    tax_percent: 'number', discount: 'number (amount, not percent)',
    items: [{ description: '', qty: 1, unit_price: 0 }],
    notes: 'short note for the client, or empty',
  }
  return `You turn a short request into an invoice for a creative agency. Reply with ONE JSON object only, no other text.

Shape:
${JSON.stringify(shape, null, 2)}

Rules:
- Today is ${defaults.today}. Use it as issue_date unless the request says otherwise. "Due in 15 days" means issue_date + 15 days.
- Default currency ${defaults.currency}; default tax ${defaults.tax}% unless the request gives another rate or says no tax.
- Amounts are numbers without symbols or commas. "5k" = 5000, "1.2L" or "1.2 lakh" = 120000.
- One line item per service or product. Use qty for counts ("3 logos at 5000" = qty 3, unit_price 5000).
- If the request names a client that matches one below (name or company, ignoring case), use its id and name.
- Never invent email addresses, phone numbers or GST numbers: leave them empty if not given.

Saved clients:
${clients.length ? clients.map((c) => `- id ${c.id}: ${c.name}${c.company ? ` (${c.company})` : ''}${c.email ? ` <${c.email}>` : ''}`).join('\n') : '(none yet)'}

Request:
${text}`
}

async function askGemini(key: string, models: string[], prompt: string) {
  const tried: string[] = []
  for (const model of models) {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: 'application/json', temperature: 0.2 },
      }),
    })
    if (!res.ok) {
      // Google's own reason, e.g. "API key not valid", "…has not been used in project…", "User location is not supported"
      const body = await res.text()
      let why = ''
      try { why = JSON.parse(body)?.error?.message || '' } catch { why = body }
      why = why.replace(/\s+/g, ' ').trim().slice(0, 240)
      console.error(`gemini ${model} ${res.status}: ${why}`)
      if (/API key not valid|API_KEY_INVALID|API key expired/i.test(why)) return { error: 'Google says the Gemini API key isn’t valid. Make a new key in Google AI Studio and update GEMINI_API_KEY in Supabase secrets.', status: 502 }
      if (/has not been used in project|is disabled|SERVICE_DISABLED/i.test(why)) return { error: 'The Gemini API is switched off for this key’s Google project. Create the key from aistudio.google.com/apikey (it switches the API on), then update GEMINI_API_KEY.', status: 502 }
      if (/location is not supported/i.test(why)) return { error: 'Google doesn’t offer the Gemini API from this server’s region.', status: 502 }
      if (res.status === 429) {
        tried.push(`${model}: limit reached`)
        continue // this model's free limit is used up: try the next one
      }
      tried.push(`${model}: ${res.status}${why ? ` ${why.slice(0, 90)}` : ''}`)
      continue // model retired or busy: try the next one
    }
    const data = await res.json()
    const text = (data?.candidates?.[0]?.content?.parts ?? []).map((p: { text?: string }) => p.text ?? '').join('')
    if (text.trim()) return { text, model }
    console.error(`gemini ${model}: empty reply`, JSON.stringify(data).slice(0, 300))
    tried.push(`${model}: empty reply`)
  }
  if (tried.length && tried.every((t) => t.endsWith('limit reached'))) return { error: 'The free Gemini limit is used up for now. Try again in a minute, or fill the invoice in by hand.', status: 429 }
  return { error: `The AI couldn’t write an invoice right now. Tried ${tried.join(' · ') || 'no model'}.`, status: 502 }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  const key = Deno.env.get('GEMINI_API_KEY')
  if (!key) return json({ error: 'AI isn’t set up yet: add GEMINI_API_KEY in Supabase secrets.' }, 503)

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const jwt = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '')
  if (!jwt) return json({ error: 'Not signed in' }, 401)
  const { data: who, error: whoErr } = await admin.auth.getUser(jwt)
  if (whoErr || !who.user) return json({ error: 'Not signed in' }, 401)
  const { data: me } = await admin.from('profiles').select('is_owner').eq('id', who.user.id).maybeSingle()
  if (!me?.is_owner) return json({ error: 'Only the founder and co-founders can make invoices.' }, 403)

  const { prompt } = await req.json().catch(() => ({})) as { prompt?: unknown }
  const text = typeof prompt === 'string' ? prompt.trim() : ''
  if (text.length < 4) return json({ error: 'Describe the invoice first, e.g. “3 logo designs for Acme at ₹5,000, due in 15 days”.' }, 400)
  if (text.length > 3000) return json({ error: 'That’s too long: keep it under 3,000 characters.' }, 400)

  const [{ data: clients }, { data: profile }] = await Promise.all([
    admin.from('clients').select('id, name, company, email').order('updated_at', { ascending: false }).limit(200),
    admin.from('business_profile').select('currency, tax_percent').eq('id', 1).maybeSingle(),
  ])
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }) // YYYY-MM-DD
  const defaults = { currency: profile?.currency || 'INR', tax: Number(profile?.tax_percent ?? 18), today }

  const preferred = Deno.env.get('GEMINI_MODEL')
  const models = [...new Set([...(preferred ? [preferred] : []), ...(await flashModels(key)), ...FALLBACK_MODELS])].slice(0, 5)
  const reply = await askGemini(key, models, buildPrompt(text, (clients ?? []) as Client[], defaults))
  if ('error' in reply) return json({ error: reply.error }, reply.status)
  try {
    return json({ draft: parseDraft(reply.text, (clients ?? []) as Client[], defaults), model: reply.model })
  } catch (e) {
    console.error('could not read the AI reply', String(e), reply.text.slice(0, 300))
    return json({ error: e instanceof Error && !(e instanceof SyntaxError) ? e.message : 'The AI reply couldn’t be read. Try again.' }, 502)
  }
})
