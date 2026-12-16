/* Clients: invoice maths and formatting shared by the list, editor and preview.
 * Totals follow the same rule as the database trigger (0022_clients.sql), which has the final say. */

export const CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD', 'AUD', 'CAD']
export const STATUS_LABEL = { draft: 'Draft', unpaid: 'Unpaid', overdue: 'Overdue', paid: 'Paid' }

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100

export function totals({ items = [], taxPercent = 0, discount = 0 }) {
  const subtotal = r2(items.reduce((s, it) => s + r2((Number(it.qty) || 0) * (Number(it.unitPrice) || 0)), 0))
  const disc = Math.min(Math.max(0, Number(discount) || 0), subtotal)
  const tax = r2((subtotal - disc) * (Number(taxPercent) || 0) / 100)
  return { subtotal, discount: disc, tax, total: r2(subtotal - disc + tax) }
}

const fmtCache = new Map()
/** ₹1,23,456.00 (Indian grouping for INR, the currency's own symbol otherwise). */
export function money(n, currency = 'INR', { whole = false } = {}) {
  const key = `${currency}:${whole}`
  if (!fmtCache.has(key)) {
    try {
      fmtCache.set(key, new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-US', {
        style: 'currency', currency, minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2,
      }))
    } catch {
      fmtCache.set(key, { format: (x) => `${currency} ${Number(x).toFixed(whole ? 0 : 2)}` })
    }
  }
  return fmtCache.get(key).format(Number(n) || 0)
}

/** YYYY-MM-DD in local time. */
export const isoDay = (d = new Date()) => {
  const x = new Date(d)
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`
}
export const addDays = (iso, n) => { const d = new Date(`${iso}T00:00:00`); d.setDate(d.getDate() + n); return isoDay(d) }
export const daysFrom = (a, b) => Math.round((new Date(`${b}T00:00:00`) - new Date(`${a}T00:00:00`)) / 86400000)
export const fmtDay = (iso, opts = { day: 'numeric', month: 'short', year: 'numeric' }) =>
  (iso ? new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', opts) : '—')

/** draft | unpaid | overdue | paid: overdue is an unpaid invoice past its due date. */
export const statusOf = (inv, today = isoDay()) =>
  (inv.status === 'unpaid' && inv.dueDate && inv.dueDate < today ? 'overdue' : inv.status)

/** The "from" block saved on each invoice once it is issued, so sent invoices never change when the profile does. */
export const fromProfile = (p) => ({
  name: p?.name || '', email: p?.email || '', phone: p?.phone || '', address: p?.address || '', gstin: p?.gstin || '',
  logo: p?.logo || null, stamp: p?.stamp || null, signature: p?.signature || null,
  signatureName: p?.signatureName || '', signatureTitle: p?.signatureTitle || '', paymentInfo: p?.paymentInfo || '',
})

/** Drafts always show the current business profile (logo, stamp, details); issuing an invoice locks it in. */
export const withLiveFrom = (inv, profile) =>
  (inv && inv.status === 'draft' && profile ? { ...inv, billFrom: fromProfile(profile) } : inv)

export const blankBillTo = () => ({ name: '', company: '', email: '', phone: '', address: '', gstin: '' })
export const billToOf = (c) => ({ name: c?.name || '', company: c?.company || '', email: c?.email || '', phone: c?.phone || '', address: c?.address || '', gstin: c?.gstin || '' })

let k = 0
export const lineKey = () => `l${Date.now().toString(36)}${(k++).toString(36)}`

/** Shrink a picked image to at most `max` px and return a data URL small enough for the database. */
export async function shrinkImage(file, max = 600) {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error('Use a PNG, JPG or WebP image.')
  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('That image couldn’t be read.')); i.src = url })
    // Always keep transparency (background-removed logos, stamps, signatures): PNG, else WebP, else smaller.
    let size = max
    for (let tries = 0; tries < 6; tries++) {
      const s = Math.min(1, size / Math.max(img.width, img.height))
      const c = document.createElement('canvas')
      c.width = Math.max(1, Math.round(img.width * s)); c.height = Math.max(1, Math.round(img.height * s))
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height)
      const png = c.toDataURL('image/png')
      if (png.length <= 390000) return png
      const webp = c.toDataURL('image/webp', 0.9)
      if (webp.startsWith('data:image/webp') && webp.length <= 390000) return webp
      size = Math.round(size * 0.75)
    }
    throw new Error('That image is too big. Try a smaller one.')
  } finally {
    URL.revokeObjectURL(url)
  }
}
