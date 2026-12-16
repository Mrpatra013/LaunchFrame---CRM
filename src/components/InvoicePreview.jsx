import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { STATUS_LABEL, fmtDay, money, statusOf, totals } from '../lib/invoice.js'
import { IconPencil, IconPrinter, IconX } from './Icons.jsx'

/* Clients: the invoice as the client sees it, on an A4 sheet in the CRM's blue/cream look.
 * "Download PDF" opens the browser's print dialog (choose "Save as PDF"); the print stylesheet
 * hides the app so only the sheet is printed. Rendered into <body> so nothing in the app clips it. */

export default function InvoicePreview({ invoice, onClose, onEdit }) {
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
      <InvoiceSheet invoice={invoice} />
    </div>,
    document.body,
  )
}

export function InvoiceSheet({ invoice: v }) {
  const f = v.billFrom || {}
  const to = v.billTo || {}
  const t = totals(v)
  const st = v.id ? statusOf(v) : v.status || 'draft'
  const cur = v.currency || 'INR'
  const items = (v.items || []).filter((it) => it.description?.trim() || Number(it.unitPrice) > 0)
  return (
    <article className="inv-sheet" aria-label={`Invoice ${v.number}`}>
      <header className="inv-band">
        <div className="inv-band-l">
          {f.logo ? <img className="inv-logo" src={f.logo} alt="" /> : <div className="inv-logo-text">{f.name || 'Your business'}</div>}
        </div>
        <div className="inv-band-r">
          <h1>Invoice</h1>
          <div className="inv-no">{v.number || '—'}</div>
          {st !== 'unpaid' && <span className={`inv-stamp ${st}`}>{STATUS_LABEL[st]}</span>}
        </div>
      </header>

      <section className="inv-parties">
        <div>
          <div className="inv-label">From</div>
          <b>{f.name || '—'}</b>
          {f.address && <p>{f.address}</p>}
          {(f.email || f.phone) && <p>{[f.email, f.phone].filter(Boolean).join(' · ')}</p>}
          {f.gstin && <p className="mono">GSTIN {f.gstin}</p>}
        </div>
        <div>
          <div className="inv-label">Bill to</div>
          <b>{to.name || '—'}</b>
          {to.company && to.company !== to.name && <p>{to.company}</p>}
          {to.address && <p>{to.address}</p>}
          {(to.email || to.phone) && <p>{[to.email, to.phone].filter(Boolean).join(' · ')}</p>}
          {to.gstin && <p className="mono">GSTIN {to.gstin}</p>}
        </div>
        <dl className="inv-dates">
          <div><dt>Issued</dt><dd>{fmtDay(v.issueDate)}</dd></div>
          <div><dt>Due</dt><dd>{v.dueDate ? fmtDay(v.dueDate) : 'On receipt'}</dd></div>
          <div className="inv-due-amt"><dt>Amount due</dt><dd>{money(st === 'paid' ? 0 : t.total, cur)}</dd></div>
        </dl>
      </section>

      <table className="inv-items">
        <thead>
          <tr><th className="n">#</th><th>Description</th><th className="r">Qty</th><th className="r">Rate</th><th className="r">Amount</th></tr>
        </thead>
        <tbody>
          {items.length ? items.map((it, i) => (
            <tr key={it.key || i}>
              <td className="n">{String(i + 1).padStart(2, '0')}</td>
              <td className="d">{it.description || '—'}</td>
              <td className="r">{Number(it.qty) || 0}</td>
              <td className="r">{money(it.unitPrice, cur)}</td>
              <td className="r b">{money((Number(it.qty) || 0) * (Number(it.unitPrice) || 0), cur)}</td>
            </tr>
          )) : <tr><td colSpan={5} className="inv-noitems">No line items yet</td></tr>}
        </tbody>
      </table>

      <section className="inv-bottom">
        <div className="inv-notes">
          {f.paymentInfo && <><div className="inv-label">Payment details</div><p>{f.paymentInfo}</p></>}
          {v.notes && <><div className="inv-label">Notes</div><p>{v.notes}</p></>}
        </div>
        <dl className="inv-totals">
          <div><dt>Subtotal</dt><dd>{money(t.subtotal, cur)}</dd></div>
          {t.discount > 0 && <div><dt>Discount</dt><dd>− {money(t.discount, cur)}</dd></div>}
          <div><dt>Tax{Number(v.taxPercent) ? ` (${Number(v.taxPercent)}%)` : ''}</dt><dd>{money(t.tax, cur)}</dd></div>
          <div className="grand"><dt>Total</dt><dd>{money(t.total, cur)}</dd></div>
        </dl>
      </section>

      {(f.stamp || f.signature || f.signatureName) && (
        <section className="inv-sign">
          {f.stamp && <img className="inv-stampimg" src={f.stamp} alt="" />}
          <div className="inv-sig">
            {f.signature && <img src={f.signature} alt="" />}
            <div className="inv-sig-line" />
            {f.signatureName && <b>{f.signatureName}</b>}
            {f.signatureTitle && <span>{f.signatureTitle}</span>}
          </div>
        </section>
      )}

      <footer className="inv-foot">
        <span>Thank you for your business.</span>
        <span className="mono">{v.number}</span>
      </footer>
    </article>
  )
}
