import { useState } from 'react'
import { useStore } from '../store.jsx'
import InvoicePreview from './InvoicePreview.jsx'
import { STATUS_LABEL, fmtDay, money, statusOf } from '../lib/invoice.js'
import { IconFileText } from './Icons.jsx'

/* Invoices in a client workspace (migration 0024). The client sees their own issued invoices;
 * founders see every invoice for the client linked to this workspace. */
export default function ClientInvoices({ ws }) {
  const { state } = useStore()
  const [viewing, setViewing] = useState(null)
  const isClient = ws.myRole === 'client'
  const linked = state.billing.clients.find((c) => c.workspaceId === ws.id)
  const invoices = isClient
    ? state.clientInvoices
    : state.billing.invoices.filter((i) => linked && i.clientId === linked.id)
  const open = invoices.filter((i) => ['unpaid', 'overdue'].includes(statusOf(i)))
  const cur = invoices[0]?.currency || 'INR'
  const due = open.reduce((n, i) => n + (i.currency === cur ? i.total : 0), 0)

  return (
    <div className="ci">
      <div className="dl-head">
        <div>
          <span className="eyebrow">Invoices</span>
          <h2>{open.length ? `${money(due, cur, { whole: true })} due` : 'All settled'}</h2>
          <p className="muted">{invoices.length} invoice{invoices.length === 1 ? '' : 's'}{open.length ? ` · ${open.length} awaiting payment` : ''}</p>
        </div>
      </div>
      {invoices.length ? (
        <ul className="ci-list">
          {invoices.map((i) => {
            const s = statusOf(i)
            return (
              <li key={i.id}>
                <button className="ci-row" onClick={() => setViewing(i)}>
                  <span className="ci-ico"><IconFileText size={16} /></span>
                  <span className="ci-main">
                    <b>{i.number}</b>
                    <small>Issued {fmtDay(i.issueDate)}{i.dueDate ? ` · due ${fmtDay(i.dueDate)}` : ''}</small>
                  </span>
                  <span className={`bd-pill ${s}`}>{STATUS_LABEL[s]}</span>
                  <b className="ci-amt">{money(i.total, i.currency)}</b>
                </button>
              </li>
            )
          })}
        </ul>
      ) : (
        <div className="dl-empty muted">{isClient || linked ? 'No invoices yet.' : 'This workspace isn’t linked to a client.'}</div>
      )}
      {viewing && <InvoicePreview invoice={viewing} onClose={() => setViewing(null)} />}
    </div>
  )
}
