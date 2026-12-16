import { useEffect, useMemo, useState } from 'react'
import { useStore } from '../store.jsx'
import { CURRENCIES, addDays, billToOf, blankBillTo, fromProfile, isoDay, lineKey, money, totals } from '../lib/invoice.js'
import { IconArrowLeft, IconArrowUp, IconEye, IconPlus, IconSparkles, IconX } from './Icons.jsx'
import InvoicePreview from './InvoicePreview.jsx'

/* Clients: write or change an invoice. Opens blank, from an AI draft, as a copy, or on a saved one.
 * Totals update live here; the database works them out again on save. */

/** Editor state for a new invoice; `seed` may carry an AI draft or a copy. */
export function newInvoice(profile, seed = {}) {
  const issue = seed.issueDate || isoDay()
  return {
    id: null, number: '', clientId: seed.clientId || null,
    billTo: seed.billTo || blankBillTo(), billFrom: fromProfile(profile),
    issueDate: issue, dueDate: seed.dueDate === undefined ? addDays(issue, 15) : seed.dueDate,
    currency: seed.currency || profile?.currency || 'INR',
    items: (seed.items?.length ? seed.items : [{ description: '', qty: 1, unitPrice: 0 }]).map((it) => ({ ...it, key: lineKey() })),
    taxPercent: seed.taxPercent ?? profile?.taxPercent ?? 18,
    discount: seed.discount || 0,
    notes: seed.notes ?? profile?.defaultNotes ?? '',
    status: 'draft', fromAi: !!seed.fromAi,
  }
}

export default function InvoiceEditor({ start, onClose, onSaved }) {
  const { state, dispatch } = useStore()
  const { clients, profile } = state.billing
  const [v, setV] = useState(() => ({ ...start, items: start.items.map((it) => ({ ...it, key: it.key || lineKey() })) }))
  const [saveClient, setSaveClient] = useState(true)
  const [showFrom, setShowFrom] = useState(false)
  const [preview, setPreview] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const isNew = !v.id
  const isDraft = isNew || v.status === 'draft'
  const from = isDraft ? fromProfile(profile) : v.billFrom // drafts use the business profile as it is right now

  // a fresh number for new invoices
  useEffect(() => {
    if (v.number) return
    let on = true
    dispatch({ type: 'nextInvoiceNumber' }).then((n) => on && n && setV((x) => (x.number ? x : { ...x, number: n })))
    return () => { on = false }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const set = (patch) => { setErr(''); setV((x) => ({ ...x, ...patch })) }
  const setTo = (patch) => set({ billTo: { ...v.billTo, ...patch } })
  const setFrom = (patch) => set({ billFrom: { ...v.billFrom, ...patch } })
  const setItem = (key, patch) => set({ items: v.items.map((it) => (it.key === key ? { ...it, ...patch } : it)) })
  const addItem = () => set({ items: [...v.items, { key: lineKey(), description: '', qty: 1, unitPrice: 0 }] })
  const dropItem = (key) => set({ items: v.items.length > 1 ? v.items.filter((it) => it.key !== key) : [{ key: lineKey(), description: '', qty: 1, unitPrice: 0 }] })
  const moveUp = (i) => { if (i < 1) return; const items = [...v.items]; [items[i - 1], items[i]] = [items[i], items[i - 1]]; set({ items }) }
  const pickClient = (id) => {
    if (!id) { set({ clientId: null, billTo: blankBillTo() }); return }
    const c = clients.find((x) => x.id === id)
    if (c) set({ clientId: c.id, billTo: billToOf(c) })
  }

  const t = useMemo(() => totals(v), [v])
  const cur = v.currency
  const hasLines = v.items.some((it) => it.description.trim() && Number(it.qty) > 0)

  const save = async (status) => {
    if (busy) return
    if (!v.number.trim()) return setErr('Give the invoice a number.')
    if (!v.billTo.name.trim()) return setErr('Who is it for? Add the client’s name.')
    if (!hasLines) return setErr('Add at least one line item with a description.')
    if (v.dueDate && v.dueDate < v.issueDate) return setErr('The due date can’t be before the issue date.')
    if (v.items.some((it) => Number(it.qty) < 0 || Number(it.unitPrice) < 0)) return setErr('Quantities and prices can’t be negative.')
    setBusy(true)
    // a draft (or a draft being issued) takes the business profile as it is now; issued invoices keep their own copy
    const invoice = { ...v, status, billFrom: isDraft ? fromProfile(profile) : v.billFrom }
    const saved = await dispatch({ type: 'saveInvoice', invoice, saveClient: !v.clientId && saveClient })
    setBusy(false)
    if (saved) onSaved(saved, isNew)
  }

  return (
    <>
      <header className="ws-head sched-head inv-ed-head">
        <div className="ws-head-top">
          <div>
            <button className="btn ghost sm" onClick={onClose} style={{ marginBottom: 12 }}><IconArrowLeft size={15} />Back</button>
            <div className="eyebrow sched-eyebrow" style={{ marginBottom: 10 }}>
              Clients · {isNew ? 'New invoice' : 'Edit invoice'}{v.fromAi && <span className="ai-tag"><IconSparkles size={12} />Written by AI, check it</span>}
            </div>
            <h1 className="ws-title">{v.number || 'New invoice'}</h1>
          </div>
          <div className="inv-ed-total">
            <span className="eyebrow">Total</span>
            <b>{money(t.total, cur)}</b>
          </div>
        </div>
      </header>

      <div className="view inv-ed">
        <div className="inv-ed-main">
          <section className="card inv-ed-card">
            <div className="inv-ed-sec">
              <h2>Bill to</h2>
              <select className="select inv-client-pick" value={v.clientId || ''} onChange={(e) => pickClient(e.target.value)} aria-label="Saved client">
                <option value="">New client…</option>
                {clients.map((c) => <option key={c.id} value={c.id}>{c.name}{c.company && c.company !== c.name ? ` · ${c.company}` : ''}</option>)}
              </select>
            </div>
            <div className="grid2">
              <div className="field"><label>Name</label><input className="input" maxLength={200} value={v.billTo.name} onChange={(e) => setTo({ name: e.target.value })} placeholder="Client or contact name" /></div>
              <div className="field"><label>Company</label><input className="input" maxLength={200} value={v.billTo.company} onChange={(e) => setTo({ company: e.target.value })} placeholder="Optional" /></div>
              <div className="field"><label>Email</label><input className="input" type="email" maxLength={200} value={v.billTo.email} onChange={(e) => setTo({ email: e.target.value })} placeholder="Optional" /></div>
              <div className="field"><label>Phone</label><input className="input" maxLength={60} value={v.billTo.phone} onChange={(e) => setTo({ phone: e.target.value })} placeholder="Optional" /></div>
              <div className="field"><label>Address</label><textarea className="textarea inv-addr" maxLength={1000} value={v.billTo.address} onChange={(e) => setTo({ address: e.target.value })} placeholder="Optional" /></div>
              <div className="field"><label>GSTIN</label><input className="input mono" maxLength={30} value={v.billTo.gstin} onChange={(e) => setTo({ gstin: e.target.value.toUpperCase() })} placeholder="Optional" /></div>
            </div>
            {!v.clientId && (
              <label className="inv-check"><input type="checkbox" checked={saveClient} onChange={(e) => setSaveClient(e.target.checked)} />Save to my clients</label>
            )}
          </section>

          <section className="card inv-ed-card">
            <div className="inv-ed-sec"><h2>Items</h2></div>
            <div className="inv-lines">
              <div className="inv-line head" aria-hidden="true"><span>Description</span><span>Qty</span><span>Rate</span><span>Amount</span><span /></div>
              {v.items.map((it, i) => (
                <div key={it.key} className="inv-line">
                  <input className="input d" maxLength={500} value={it.description} onChange={(e) => setItem(it.key, { description: e.target.value })} placeholder="e.g. Logo design" aria-label="Description" />
                  <input className="input q" type="number" inputMode="decimal" min="0" step="any" value={it.qty} onChange={(e) => setItem(it.key, { qty: e.target.value })} aria-label="Quantity" />
                  <input className="input p" type="number" inputMode="decimal" min="0" step="any" value={it.unitPrice} onChange={(e) => setItem(it.key, { unitPrice: e.target.value })} aria-label="Rate" />
                  <span className="a">{money((Number(it.qty) || 0) * (Number(it.unitPrice) || 0), cur)}</span>
                  <span className="x">
                    {i > 0 && <button type="button" className="icon-btn" onClick={() => moveUp(i)} aria-label="Move up" title="Move up"><IconArrowUp size={14} /></button>}
                    <button type="button" className="icon-btn" onClick={() => dropItem(it.key)} aria-label="Remove line" title="Remove"><IconX size={15} /></button>
                  </span>
                </div>
              ))}
            </div>
            <button type="button" className="btn ghost sm" onClick={addItem} style={{ alignSelf: 'flex-start' }}><IconPlus size={14} />Add line</button>
          </section>

          <section className="card inv-ed-card">
            <div className="field"><label>Notes for the client</label>
              <textarea className="textarea" maxLength={4000} value={v.notes} onChange={(e) => set({ notes: e.target.value })} placeholder="e.g. Thanks for working with us! Payment within 15 days." />
            </div>
          </section>
        </div>

        <aside className="inv-ed-side">
          <section className="card inv-ed-card">
            <div className="field"><label>Invoice number</label><input className="input mono" maxLength={40} value={v.number} onChange={(e) => set({ number: e.target.value })} placeholder="INV-2026-0001" /></div>
            <div className="grid2">
              <div className="field"><label>Issued</label><input className="input" type="date" value={v.issueDate} onChange={(e) => e.target.value && set({ issueDate: e.target.value })} /></div>
              <div className="field"><label>Due</label><input className="input" type="date" value={v.dueDate || ''} min={v.issueDate} onChange={(e) => set({ dueDate: e.target.value || null })} /></div>
            </div>
            <div className="grid2">
              <div className="field"><label>Currency</label>
                <select className="select" value={cur} onChange={(e) => set({ currency: e.target.value })}>
                  {[...new Set([cur, ...CURRENCIES])].map((c) => <option key={c}>{c}</option>)}
                </select>
              </div>
              <div className="field"><label>Tax %</label><input className="input" type="number" inputMode="decimal" min="0" max="100" step="any" value={v.taxPercent} onChange={(e) => set({ taxPercent: e.target.value })} /></div>
            </div>
            <div className="field"><label>Discount ({cur})</label><input className="input" type="number" inputMode="decimal" min="0" step="any" value={v.discount} onChange={(e) => set({ discount: e.target.value })} /></div>

            <dl className="inv-sum">
              <div><dt>Subtotal</dt><dd>{money(t.subtotal, cur)}</dd></div>
              {t.discount > 0 && <div><dt>Discount</dt><dd>− {money(t.discount, cur)}</dd></div>}
              <div><dt>Tax</dt><dd>{money(t.tax, cur)}</dd></div>
              <div className="grand"><dt>Total</dt><dd>{money(t.total, cur)}</dd></div>
            </dl>
          </section>

          <section className="card inv-ed-card">
            <button type="button" className="inv-from-toggle" onClick={() => !isDraft && setShowFrom((s) => !s)} aria-expanded={showFrom} disabled={isDraft}>
              <span><span className="eyebrow">From</span><b>{from.name || 'Your business'}</b></span>
              {!isDraft && <span className="link">{showFrom ? 'Done' : 'Change'}</span>}
            </button>
            {isDraft && (
              <p className="muted inv-hint">
                {profile?.name ? 'Uses your Business profile. Changes there (logo, stamp, details) show on this draft straight away, and are locked in when you issue it.' : 'Set up your Business profile (Clients → Business profile) to add your name, logo, stamp and signature.'}
              </p>
            )}
            {!isDraft && showFrom && (
              <>
                <div className="field"><label>Business name</label><input className="input" maxLength={200} value={v.billFrom.name} onChange={(e) => setFrom({ name: e.target.value })} /></div>
                <div className="field"><label>Email</label><input className="input" maxLength={200} value={v.billFrom.email} onChange={(e) => setFrom({ email: e.target.value })} /></div>
                <div className="field"><label>Phone</label><input className="input" maxLength={60} value={v.billFrom.phone} onChange={(e) => setFrom({ phone: e.target.value })} /></div>
                <div className="field"><label>Address</label><textarea className="textarea inv-addr" maxLength={1000} value={v.billFrom.address} onChange={(e) => setFrom({ address: e.target.value })} /></div>
                <div className="field"><label>GSTIN</label><input className="input mono" maxLength={30} value={v.billFrom.gstin} onChange={(e) => setFrom({ gstin: e.target.value.toUpperCase() })} /></div>
                <div className="field"><label>Payment details</label><textarea className="textarea inv-addr" maxLength={2000} value={v.billFrom.paymentInfo} onChange={(e) => setFrom({ paymentInfo: e.target.value })} placeholder="Bank / UPI" /></div>
                <p className="muted inv-hint">This invoice is issued, so changes here apply to it only. Your Business profile doesn’t change it any more.</p>
              </>
            )}
          </section>

          {err && <div className="form-error" role="alert">{err}</div>}
          <div className="inv-ed-actions">
            <button type="button" className="btn ghost" onClick={() => setPreview(true)}><IconEye size={15} />Preview</button>
            {isNew || v.status === 'draft' ? (
              <>
                <button type="button" className="btn ghost" onClick={() => save('draft')} disabled={busy}>Save draft</button>
                <button type="button" className="btn blue" onClick={() => save('unpaid')} disabled={busy} title="Saves it and marks it unpaid: ready to send">{busy ? 'Saving…' : 'Save & issue'}</button>
              </>
            ) : (
              <button type="button" className="btn blue" onClick={() => save(v.status)} disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</button>
            )}
          </div>
        </aside>
      </div>

      {preview && <InvoicePreview invoice={isDraft ? { ...v, status: 'draft' } : v} onClose={() => setPreview(false)} />}
    </>
  )
}
