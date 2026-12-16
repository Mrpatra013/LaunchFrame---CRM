import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useStore } from '../store.jsx'
import { STATUS_LABEL, fmtDay, money, statusOf, totals, withLiveFrom } from '../lib/invoice.js'
import { IconPencil, IconPrinter, IconX } from './Icons.jsx'

/* Clients: the invoice as the client sees it, on an A4 sheet in the CRM's blue/cream look.
 * "Download PDF" opens the browser's print dialog (choose "Save as PDF"); the print stylesheet
 * hides the app so only the sheet is printed. Rendered into <body> so nothing in the app clips it. */

const SHEET_W = 794 // A4 width in CSS px

export default function InvoicePreview({ invoice: given, onClose, onEdit }) {
  const { state } = useStore()
  const invoice = withLiveFrom(given, state.billing?.profile) // drafts follow the business profile live
  const fitRef = useRef(null)
  const [scale, setScale] = useState(1)
  useEffect(() => {
    const el = fitRef.current
    if (!el) return
    const fit = () => setScale(Math.min(1, el.clientWidth / SHEET_W))
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    const title = document.title
    document.title = `${invoice.number || 'Invoice'}${invoice.billTo?.name ? ` · ${invoice.billTo.name}` : ''}` // the PDF's file name
    return () => { window.removeEventListener('keydown', onKey); document.title = title }
  }, [onClose, invoice.number, invoice.billTo?.name])

  return createPortal(
    <div className="inv-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="inv-bar">
        <span className="eyebrow">Preview · {invoice.number || 'New invoice'}</span>
        <div className="row" style={{ gap: 8 }}>
          {onEdit && <button className="btn ghost sm inv-bar-ghost" onClick={onEdit}><IconPencil size={13} />Edit</button>}
          <button className="btn cream sm" onClick={() => window.print()}><IconPrinter size={15} />Download PDF</button>
          <button className="icon-btn inv-bar-x" onClick={onClose} aria-label="Close preview" title="Close"><IconX size={18} /></button>
        </div>
      </div>
      {/* the A4 sheet keeps its desktop layout everywhere; on small screens it is shrunk to fit */}
      <div className="inv-fit" ref={fitRef}>
        <div className={`inv-zoom${scale < 0.75 ? ' small' : ''}`} style={{ zoom: scale }}>
          <InvoiceSheet invoice={invoice} />
        </div>
      </div>
    </div>,
    document.body,
  )
}

function SumRow({ label, value }) {
  return (
    <tr className="sum">
      <td className="n" />
      <td colSpan={2} />
      <td className="rt">{label}</td>
      <td className="r">{value}</td>
    </tr>
  )
}

export function InvoiceSheet({ invoice: v }) {
  const f = v.billFrom || {}
  const to = v.billTo || {}
  const t = totals(v)
  const st = v.id ? statusOf(v) : v.status || 'draft'
  const cur = v.currency || 'INR'
  const items = (v.items || []).filter((it) => it.description?.trim() || Number(it.unitPrice) > 0)
  const due = st === 'paid' ? 0 : t.total
  return (
    <article className="inv-sheet" aria-label={`Invoice ${v.number}`}>
      <div className="inv-deco top" aria-hidden="true" />
      <div className="inv-deco bottom" aria-hidden="true" />

      <header className="inv-top">
        <div className="inv-brand">
          {f.logo && <img className="inv-logo" src={f.logo} alt="" />}
          <h1>Invoice</h1>
          <ul className="inv-contact">
            {f.phone && <li><i>Tel</i>{f.phone}</li>}
            {f.email && <li><i>Mail</i>{f.email}</li>}
            {f.address && <li><i>Addr</i><span>{f.address}</span></li>}
            {f.gstin && <li><i>GST</i>{f.gstin}</li>}
          </ul>
          <div className="inv-meta">
            <span><i>No.</i>{v.number || '—'}</span>
            <span><i>Issued</i>{fmtDay(v.issueDate)}</span>
            {st !== 'unpaid' && <b className={`inv-stamp ${st}`}>{STATUS_LABEL[st]}</b>}
          </div>
        </div>

        <div className="inv-card">
          <div className="inv-card-in">
            <span className="inv-star" aria-hidden="true">✦</span>
            <div className="inv-card-row">
              <label>Billing to</label>
              <div className="inv-card-name">{to.name || '—'}</div>
              {to.company && to.company !== to.name && <div className="inv-card-sub">{to.company}</div>}
              {to.address && <div className="inv-card-sub">{to.address}</div>}
              {(to.email || to.phone) && <div className="inv-card-sub">{[to.email, to.phone].filter(Boolean).join(' · ')}</div>}
              {to.gstin && <div className="inv-card-sub mono">GSTIN {to.gstin}</div>}
            </div>
            <div className="inv-card-row amt">
              <label>Amount due</label>
              <div className="inv-amt">{money(due, cur)}</div>
            </div>
            <div className="inv-card-row">
              <label>Due date</label>
              <div className="inv-card-due">{v.dueDate ? fmtDay(v.dueDate, { day: 'numeric', month: 'long', year: 'numeric' }) : 'On receipt'}</div>
            </div>
          </div>
        </div>
      </header>

      <table className="inv-items">
        <thead>
          <tr><th className="n">No.</th><th className="d">Item description</th><th className="c">Qty</th><th className="r rt">Rate</th><th className="r">Price</th></tr>
        </thead>
        <tbody>
          {items.length ? items.map((it, i) => (
            <tr key={it.key || i}>
              <td className="n">{i + 1}</td>
              <td className="d">{it.description || '—'}</td>
              <td className="c">{Number(it.qty) || 0}</td>
              <td className="r rt">{money(it.unitPrice, cur)}</td>
              <td className="r">{money((Number(it.qty) || 0) * (Number(it.unitPrice) || 0), cur)}</td>
            </tr>
          )) : <tr><td className="n" /><td colSpan={2} className="inv-noitems">No line items yet</td><td className="rt" /><td /></tr>}
          {(t.discount > 0 || t.tax > 0) && (
            <>
              <SumRow label="Subtotal" value={money(t.subtotal, cur)} />
              {t.discount > 0 && <SumRow label="Discount" value={`− ${money(t.discount, cur)}`} />}
              <SumRow label={`Tax${Number(v.taxPercent) ? ` (${Number(v.taxPercent)}%)` : ''}`} value={money(t.tax, cur)} />
            </>
          )}
        </tbody>
        <tfoot>
          <tr><td className="n" /><td colSpan={2}>Total</td><td className="rt" /><td className="r">{money(t.total, cur)}</td></tr>
        </tfoot>
      </table>

      <section className="inv-bottom">
        <div className="inv-notes">
          {f.paymentInfo && <div><h3>Payment information</h3><p>{f.paymentInfo}</p></div>}
          {v.notes && <div><h3>Notes</h3><p>{v.notes}</p></div>}
        </div>
        <div className="inv-thanks">
          <div className="inv-ty">Thank you!</div>
          <div className="inv-ty-sub">for working with {f.name || 'us'}</div>
          {(f.stamp || f.signature || f.signatureName) && (
            <div className="inv-sign">
              {f.stamp && <img className="inv-stampimg" src={f.stamp} alt="" />}
              <div className="inv-sig">
                {f.signature && <img src={f.signature} alt="" />}
                <div className="inv-sig-line" />
                {f.signatureName && <b>{f.signatureName}</b>}
                {f.signatureTitle && <span>{f.signatureTitle}</span>}
              </div>
            </div>
          )}
        </div>
      </section>
    </article>
  )
}
