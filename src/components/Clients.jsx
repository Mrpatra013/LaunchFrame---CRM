import { useMemo, useRef, useState } from 'react'
import { useStore } from '../store.jsx'
import { CURRENCIES, STATUS_LABEL, addDays, billToOf, daysFrom, fmtDay, isoDay, money, shrinkImage, statusOf } from '../lib/invoice.js'
import { CAN_AUTOFOCUS, Modal, useConfirm } from './ui.jsx'
import {
  IconArrowRight, IconBuilding, IconCheck, IconCopy, IconEye, IconFileText, IconMenu, IconPencil, IconPlus,
  IconSearch, IconSparkles, IconTrash, IconUsers, IconX,
} from './Icons.jsx'
import InvoiceEditor, { newInvoice } from './InvoiceEditor.jsx'
import InvoicePreview from './InvoicePreview.jsx'

/* Clients: an AI invoice generator inside the CRM (founder and co-founders only, 0022_clients.sql).
 * Describe an invoice in plain words → Gemini writes a draft (ai-invoice Edge Function) → check it
 * in the editor → save, preview, download as PDF, mark paid. */

const TABS = [
  { key: 'overview', label: 'Overview' },
  { key: 'invoices', label: 'Invoices' },
  { key: 'clients', label: 'Clients' },
  { key: 'profile', label: 'Business profile' },
]
const EXAMPLES = [
  'Invoice Acme for 3 logo designs at ₹5,000 each, due in 15 days',
  'Website redesign for Nova Labs, ₹85,000, plus hosting ₹12,000 a year, no tax',
  'Monthly social media retainer for Bloom Café, ₹25,000, 18% GST',
]

export default function Clients({ openMenu, tab, setTab }) {
  const { state, dispatch } = useStore()
  const { billing } = state
  const [editing, setEditing] = useState(null) // editor start state
  const [viewing, setViewing] = useState(null) // invoice id in preview
  const [clientFilter, setClientFilter] = useState(null)
  const [confirmNode, ask] = useConfirm()

  const today = isoDay()
  const cur = billing.profile?.currency || 'INR'
  const stats = useMemo(() => {
    const month = today.slice(0, 7)
    const mine = billing.invoices.filter((i) => i.currency === cur && i.status !== 'draft')
    const sum = (list) => list.reduce((n, i) => n + i.total, 0)
    const overdue = mine.filter((i) => statusOf(i, today) === 'overdue')
    return {
      billed: sum(mine.filter((i) => i.issueDate.startsWith(month))),
      paid: sum(mine.filter((i) => i.status === 'paid' && i.paidAt && isoDay(i.paidAt).startsWith(month))),
      outstanding: sum(mine.filter((i) => i.status === 'unpaid')),
      overdue: sum(overdue), overdueCount: overdue.length,
      other: billing.invoices.some((i) => i.currency !== cur),
    }
  }, [billing.invoices, cur, today])

  const open = (start) => { setViewing(null); setEditing(start) }
  const create = (seed) => open(newInvoice(billing.profile, seed))
  const duplicate = (inv) => {
    const gap = inv.dueDate ? daysFrom(inv.issueDate, inv.dueDate) : null
    create({ clientId: inv.clientId, billTo: { ...inv.billTo }, items: inv.items.map((x) => ({ ...x })), taxPercent: inv.taxPercent, discount: inv.discount, notes: inv.notes, currency: inv.currency, dueDate: gap === null ? null : addDays(isoDay(), gap) })
  }
  const remove = async (inv) => {
    if (await ask({ title: 'Delete invoice?', message: `${inv.number} for ${inv.billTo?.name || 'this client'} will be deleted for good.`, confirmLabel: 'Delete' })) {
      if (await dispatch({ type: 'deleteInvoice', id: inv.id })) setViewing((x) => (x === inv.id ? null : x))
    }
  }
  const actions = {
    view: (inv) => setViewing(inv.id),
    edit: (inv) => open({ ...inv, items: inv.items.map((x) => ({ ...x })) }),
    duplicate, remove,
    status: (inv, status) => dispatch({ type: 'setInvoiceStatus', id: inv.id, status }),
  }

  if (editing) {
    return (
      <InvoiceEditor
        key={editing.id || 'new'}
        start={editing}
        onClose={() => setEditing(null)}
        onSaved={(inv) => { setEditing(null); setTab('invoices'); setViewing(inv.id) }}
      />
    )
  }

  const viewed = viewing && billing.invoices.find((i) => i.id === viewing)

  return (
    <>
      <header className="ws-head sched-head meet-head bill-head">
        <div className="ws-head-top">
          <div>
            <button className="btn ghost sm menu-btn" onClick={openMenu} style={{ marginBottom: 12 }}><IconMenu size={15} />Menu</button>
            <div className="eyebrow sched-eyebrow" style={{ marginBottom: 10 }}>Clients · Invoices</div>
            <h1 className="ws-title">Clients</h1>
          </div>
          <button className="btn blue meet-start" onClick={() => create()}><IconPlus size={15} />New invoice</button>
        </div>
        <dl className="meet-stats bill-stats">
          <div><dt>Billed this month</dt><dd>{money(stats.billed, cur, { whole: true })}</dd></div>
          <div><dt>Paid this month</dt><dd className="ok">{money(stats.paid, cur, { whole: true })}</dd></div>
          <div><dt>Outstanding</dt><dd>{money(stats.outstanding, cur, { whole: true })}</dd></div>
          <div className={stats.overdueCount ? 'late' : ''}><dt>Overdue</dt><dd>{money(stats.overdue, cur, { whole: true })}{stats.overdueCount > 0 && <small> · {stats.overdueCount}</small>}</dd></div>
        </dl>
        <nav className="tabs" role="tablist" aria-label="Clients sections">
          {TABS.map((t) => (
            <button key={t.key} role="tab" aria-selected={tab === t.key} className={`tab ${tab === t.key ? 'active' : ''}`}
              onClick={(e) => { setTab(t.key); e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' }) }}>
              {t.label}
              {t.key === 'invoices' && billing.invoices.length > 0 && <span className="n">{billing.invoices.length}</span>}
              {t.key === 'clients' && billing.clients.length > 0 && <span className="n">{billing.clients.length}</span>}
            </button>
          ))}
        </nav>
      </header>

      {!billing.loaded ? (
        <div className="view"><p className="muted">Loading…</p></div>
      ) : (
        <div key={tab} className="view bill-view">
          {tab === 'overview' && <Overview onDraft={create} go={setTab} actions={actions} />}
          {tab === 'invoices' && <Invoices onDraft={create} actions={actions} clientFilter={clientFilter} setClientFilter={setClientFilter} />}
          {tab === 'clients' && <ClientList onInvoices={(id) => { setClientFilter(id); setTab('invoices') }} onBill={(c) => create({ clientId: c.id, billTo: billToOf(c) })} />}
          {tab === 'profile' && <Profile />}
          {stats.other && tab === 'overview' && <p className="muted bill-foot">Totals above count {cur} invoices only.</p>}
        </div>
      )}

      {viewed && <InvoicePreview invoice={viewed} onClose={() => setViewing(null)} onEdit={() => actions.edit(viewed)} />}
      {confirmNode}
    </>
  )
}

/* ------------------------------------------------------------------ AI */

function AiBox({ onDraft, compact = false }) {
  const { state, dispatch } = useStore()
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const go = async (e) => {
    e?.preventDefault()
    if (busy || text.trim().length < 4) return
    setBusy(true)
    const d = await dispatch({ type: 'aiInvoice', prompt: text.trim() })
    setBusy(false)
    if (!d) return
    // a matched client brings its saved details; anything the prompt gave fills the gaps
    const saved = d.client.id && state.billing.clients.find((c) => c.id === d.client.id)
    const base = saved ? billToOf(saved) : {}
    const billTo = Object.fromEntries(['name', 'company', 'email', 'phone', 'address', 'gstin'].map((k) => [k, base[k] || d.client[k] || '']))
    onDraft({
      fromAi: true, clientId: saved ? saved.id : null, billTo,
      issueDate: d.issue_date, dueDate: d.due_date, currency: d.currency, taxPercent: d.tax_percent, discount: d.discount,
      items: d.items.map((it) => ({ description: it.description, qty: it.qty, unitPrice: it.unit_price })),
      ...(d.notes ? { notes: d.notes } : {}),
    })
  }
  return (
    <form className={`ai-box ${compact ? 'compact' : ''}`} onSubmit={go}>
      {!compact && (
        <div className="ai-box-head">
          <span className="ai-mark"><IconSparkles size={18} /></span>
          <div>
            <h2>Write an invoice with AI</h2>
            <p>Say who it’s for and what you did. Gemini fills in the invoice, you check it and save.</p>
          </div>
        </div>
      )}
      <div className="ai-input">
        <textarea
          value={text} onChange={(e) => setText(e.target.value)} maxLength={3000} rows={compact ? 1 : 3}
          placeholder={compact ? 'Describe an invoice… e.g. 3 logo designs for Acme at ₹5,000, due in 15 days' : 'e.g. Invoice Acme Pvt Ltd for 3 logo designs at ₹5,000 each and a brand guide for ₹12,000, due in 15 days'}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey || compact) && !e.shiftKey) go(e) }}
          aria-label="Describe the invoice"
        />
        <button className="btn cream" disabled={busy || text.trim().length < 4}>
          {busy ? <><span className="ai-spin" />Writing…</> : <><IconSparkles size={15} />Generate</>}
        </button>
      </div>
      {!compact && (
        <div className="ai-examples">
          {EXAMPLES.map((x) => <button type="button" key={x} onClick={() => setText(x)}>{x}</button>)}
        </div>
      )}
    </form>
  )
}

/* ------------------------------------------------------------------ overview */

function Overview({ onDraft, go, actions }) {
  const { state } = useStore()
  const { invoices, clients, profile } = state.billing
  const recent = invoices.slice(0, 6)
  const top = useMemo(() => {
    const by = new Map()
    invoices.filter((i) => i.status !== 'draft').forEach((i) => {
      const key = i.clientId || `name:${i.billTo?.name}`
      const x = by.get(key) || { name: i.billTo?.name || '—', total: 0, open: 0, n: 0, currency: i.currency }
      if (i.currency === x.currency) { x.total += i.total; if (i.status === 'unpaid') x.open += i.total }
      x.n += 1
      by.set(key, x)
    })
    return [...by.values()].sort((a, b) => b.total - a.total).slice(0, 5)
  }, [invoices])

  return (
    <div className="bill-ov">
      <AiBox onDraft={onDraft} />
      {!profile?.name && (
        <button className="bill-setup" onClick={() => go('profile')}>
          <IconBuilding size={18} />
          <span><b>Add your business details</b><small>Name, address, GSTIN, logo and bank details appear on every invoice.</small></span>
          <IconArrowRight size={15} />
        </button>
      )}
      <div className="ov-grid">
        <section className="card">
          <div className="bill-card-head"><span className="eyebrow">Recent invoices</span>{invoices.length > 0 && <button className="link" onClick={() => go('invoices')}>See all</button>}</div>
          {recent.length ? (
            <div className="list">
              {recent.map((i) => (
                <button key={i.id} className="list-row bill-row" onClick={() => actions.view(i)}>
                  <span className="grow"><span className="t">{i.billTo?.name || '—'}</span><small className="mono muted">{i.number} · {fmtDay(i.issueDate, { day: 'numeric', month: 'short' })}</small></span>
                  <span className="bill-amt">{money(i.total, i.currency)}</span>
                  <StatusBadge inv={i} />
                </button>
              ))}
            </div>
          ) : <Empty icon={<IconFileText size={20} />} title="No invoices yet" text="Describe one above, or start from a blank invoice." />}
        </section>
        <section className="card">
          <div className="bill-card-head"><span className="eyebrow">Top clients</span>{clients.length > 0 && <button className="link" onClick={() => go('clients')}>All clients</button>}</div>
          {top.length ? (
            <div className="list">
              {top.map((c) => (
                <div key={c.name} className="list-row">
                  <span className="bill-initial">{(c.name[0] || '?').toUpperCase()}</span>
                  <span className="grow"><span className="t">{c.name}</span><small className="muted">{c.n} invoice{c.n === 1 ? '' : 's'}{c.open > 0 ? ` · ${money(c.open, c.currency, { whole: true })} due` : ''}</small></span>
                  <span className="bill-amt">{money(c.total, c.currency, { whole: true })}</span>
                </div>
              ))}
            </div>
          ) : <Empty icon={<IconUsers size={20} />} title="No billed clients yet" text="Clients show here once you issue invoices." />}
        </section>
      </div>
    </div>
  )
}

function StatusBadge({ inv }) {
  const s = statusOf(inv)
  return <span className={`inv-badge ${s}`}>{STATUS_LABEL[s]}</span>
}

function Empty({ icon, title, text, children }) {
  return (
    <div className="meet-empty bill-empty">
      <span className="meet-empty-ico">{icon}</span>
      <div><b>{title}</b><p className="muted">{text}</p>{children}</div>
    </div>
  )
}

/* ------------------------------------------------------------------ invoices */

const FILTERS = ['all', 'draft', 'unpaid', 'overdue', 'paid']
const SORTS = {
  number: (i) => i.number, client: (i) => (i.billTo?.name || '').toLowerCase(), issue: (i) => i.issueDate,
  due: (i) => i.dueDate || '9999', amount: (i) => i.total, status: (i) => ['overdue', 'unpaid', 'draft', 'paid'].indexOf(statusOf(i)),
}

function Invoices({ onDraft, actions, clientFilter, setClientFilter }) {
  const { state } = useStore()
  const { invoices, clients } = state.billing
  const [q, setQ] = useState('')
  const [status, setStatus] = useState('all')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [sort, setSort] = useState({ key: 'issue', dir: -1 })
  const client = clientFilter && clients.find((c) => c.id === clientFilter)

  const counts = useMemo(() => {
    const n = { all: invoices.length, draft: 0, unpaid: 0, overdue: 0, paid: 0 }
    invoices.forEach((i) => { n[statusOf(i)] += 1 })
    return n
  }, [invoices])

  const list = useMemo(() => {
    const needle = q.trim().toLowerCase()
    const rows = invoices.filter((i) =>
      (!clientFilter || i.clientId === clientFilter)
      && (status === 'all' || statusOf(i) === status)
      && (!from || i.issueDate >= from) && (!to || i.issueDate <= to)
      && (!needle || [i.number, i.billTo?.name, i.billTo?.company, i.billTo?.email].some((x) => x?.toLowerCase().includes(needle))))
    const f = SORTS[sort.key]
    return rows.sort((a, b) => { const x = f(a), y = f(b); return (x < y ? -1 : x > y ? 1 : 0) * sort.dir })
  }, [invoices, q, status, from, to, sort, clientFilter])

  const th = (key, label, cls = '') => (
    <th className={cls}>
      <button className={`th-sort ${sort.key === key ? 'on' : ''}`} onClick={() => setSort((s) => ({ key, dir: s.key === key ? -s.dir : key === 'client' || key === 'number' ? 1 : -1 }))}>
        {label}{sort.key === key && <span aria-hidden="true">{sort.dir > 0 ? '↑' : '↓'}</span>}
      </button>
    </th>
  )
  const filtered = q || status !== 'all' || from || to || clientFilter

  return (
    <div className="bill-inv">
      <AiBox onDraft={onDraft} compact />

      <div className="bill-tools">
        <label className="bill-search"><IconSearch size={15} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search client, number, email" aria-label="Search invoices" /></label>
        <div className="seg bill-seg" role="group" aria-label="Status">
          {FILTERS.map((f) => (
            <button key={f} className={status === f ? 'on' : ''} onClick={() => setStatus(f)}>
              {f === 'all' ? 'All' : STATUS_LABEL[f]}{counts[f] > 0 && <span className="seg-n">{counts[f]}</span>}
            </button>
          ))}
        </div>
        <div className="bill-dates">
          <input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="Issued from" title="Issued from" />
          <span className="muted">to</span>
          <input className="input" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} aria-label="Issued until" title="Issued until" />
        </div>
        {filtered && <button className="link" onClick={() => { setQ(''); setStatus('all'); setFrom(''); setTo(''); setClientFilter(null) }}>Clear</button>}
      </div>
      {client && (
        <div className="bill-chip-row"><span className="chip blue">Client: {client.name}<button onClick={() => setClientFilter(null)} aria-label="Show all clients"><IconX size={12} /></button></span></div>
      )}

      {list.length ? (
        <div className="card bill-table-wrap">
          <table className="table bill-table">
            <thead>
              <tr>{th('number', 'Invoice')}{th('client', 'Client')}{th('issue', 'Issued', 'hide-sm hide-md')}{th('due', 'Due', 'hide-sm')}{th('amount', 'Amount', 'r')}{th('status', 'Status')}<th aria-label="Actions" /></tr>
            </thead>
            <tbody>
              {list.map((i) => <InvoiceRow key={i.id} inv={i} actions={actions} />)}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="card">
          {invoices.length
            ? <Empty icon={<IconSearch size={20} />} title="Nothing matches" text="Try another search or status." />
            : <Empty icon={<IconFileText size={20} />} title="No invoices yet" text="Describe one in the AI box above, or start from a blank invoice." />}
        </div>
      )}
    </div>
  )
}

function InvoiceRow({ inv, actions }) {
  const s = statusOf(inv)
  const late = s === 'overdue'
  return (
    <tr className="bill-tr" onClick={() => actions.view(inv)}>
      <td className="mono bill-no">{inv.number}</td>
      <td className="bill-client"><b>{inv.billTo?.name || '—'}</b>{inv.billTo?.company && inv.billTo.company !== inv.billTo.name && <small className="muted">{inv.billTo.company}</small>}</td>
      <td className="hide-sm hide-md mono muted bill-date">{fmtDay(inv.issueDate, { day: 'numeric', month: 'short', year: '2-digit' })}</td>
      <td className={`hide-sm mono bill-date bill-due ${late ? 'due late' : 'muted'}`}>{inv.dueDate ? fmtDay(inv.dueDate, { day: 'numeric', month: 'short', year: '2-digit' }) : '—'}</td>
      <td className="r bill-amt">{money(inv.total, inv.currency)}</td>
      <td className="bill-st"><StatusBadge inv={inv} /></td>
      <td className="bill-acts" onClick={(e) => e.stopPropagation()}>
        {inv.status === 'paid'
          ? <button className="icon-btn" title="Mark unpaid" aria-label="Mark unpaid" onClick={() => actions.status(inv, 'unpaid')}><IconX size={15} /></button>
          : <button className="icon-btn ok" title="Mark paid" aria-label="Mark paid" onClick={() => actions.status(inv, 'paid')}><IconCheck size={15} /></button>}
        <button className="icon-btn hide-xs hide-md" title="Preview" aria-label="Preview" onClick={() => actions.view(inv)}><IconEye size={15} /></button>
        <button className="icon-btn" title="Edit" aria-label="Edit" onClick={() => actions.edit(inv)}><IconPencil size={14} /></button>
        <button className="icon-btn hide-xs" title="Duplicate" aria-label="Duplicate" onClick={() => actions.duplicate(inv)}><IconCopy size={14} /></button>
        <button className="icon-btn danger" title="Delete" aria-label="Delete" onClick={() => actions.remove(inv)}><IconTrash size={14} /></button>
      </td>
    </tr>
  )
}

/* ------------------------------------------------------------------ clients */

function ClientList({ onInvoices, onBill }) {
  const { state, dispatch } = useStore()
  const { clients, invoices } = state.billing
  const [edit, setEdit] = useState(null)
  const [q, setQ] = useState('')
  const [confirmNode, ask] = useConfirm()
  const sums = useMemo(() => {
    const m = new Map()
    invoices.forEach((i) => {
      if (!i.clientId || i.status === 'draft') return
      const x = m.get(i.clientId) || { billed: 0, open: 0, n: 0, currency: i.currency }
      if (i.currency === x.currency) { x.billed += i.total; if (i.status === 'unpaid') x.open += i.total }
      x.n += 1
      m.set(i.clientId, x)
    })
    return m
  }, [invoices])
  const needle = q.trim().toLowerCase()
  const list = clients.filter((c) => !needle || [c.name, c.company, c.email, c.phone].some((x) => x?.toLowerCase().includes(needle)))

  const remove = async (c) => {
    const n = invoices.filter((i) => i.clientId === c.id).length
    if (await ask({ title: 'Delete client?', message: `${c.name} will be removed from your clients.${n ? ` Their ${n} invoice${n === 1 ? '' : 's'} stay, with the details printed on them.` : ''}`, confirmLabel: 'Delete' })) {
      await dispatch({ type: 'deleteClient', id: c.id })
    }
  }

  return (
    <div className="bill-clients">
      <div className="bill-tools">
        <label className="bill-search"><IconSearch size={15} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search clients" aria-label="Search clients" /></label>
        <button className="btn ghost sm" onClick={() => setEdit({})}><IconPlus size={14} />Add client</button>
      </div>
      {list.length ? (
        <div className="client-grid">
          {list.map((c) => {
            const s = sums.get(c.id)
            return (
              <article key={c.id} className="card client-card">
                <div className="client-top">
                  <span className="bill-initial lg">{(c.name[0] || '?').toUpperCase()}</span>
                  <div className="grow">
                    <b>{c.name}</b>
                    {c.company && c.company !== c.name && <small>{c.company}</small>}
                  </div>
                  <button className="icon-btn" title="Edit" aria-label={`Edit ${c.name}`} onClick={() => setEdit(c)}><IconPencil size={14} /></button>
                  <button className="icon-btn danger" title="Delete" aria-label={`Delete ${c.name}`} onClick={() => remove(c)}><IconTrash size={14} /></button>
                </div>
                {(c.email || c.phone) && <p className="client-contact">{[c.email, c.phone].filter(Boolean).join(' · ')}</p>}
                <dl className="client-nums">
                  <div><dt>Billed</dt><dd>{s ? money(s.billed, s.currency, { whole: true }) : '—'}</dd></div>
                  <div className={s?.open ? 'due' : ''}><dt>Outstanding</dt><dd>{s?.open ? money(s.open, s.currency, { whole: true }) : '—'}</dd></div>
                </dl>
                <div className="client-acts">
                  <button className="btn ghost sm" onClick={() => onInvoices(c.id)}><IconFileText size={14} />Invoices{s ? ` · ${s.n}` : ''}</button>
                  <button className="btn blue sm" onClick={() => onBill(c)}><IconPlus size={14} />Invoice</button>
                </div>
              </article>
            )
          })}
        </div>
      ) : (
        <div className="card">
          <Empty icon={<IconUsers size={20} />} title={clients.length ? 'Nothing matches' : 'No clients yet'}
            text={clients.length ? 'Try another search.' : 'Add a client, or save one straight from an invoice.'} />
        </div>
      )}
      {edit && <ClientModal client={edit} onClose={() => setEdit(null)} />}
      {confirmNode}
    </div>
  )
}

function ClientModal({ client, onClose }) {
  const { dispatch } = useStore()
  const [c, setC] = useState({ name: '', company: '', email: '', phone: '', address: '', gstin: '', notes: '', ...client })
  const [busy, setBusy] = useState(false)
  const set = (p) => setC((x) => ({ ...x, ...p }))
  const save = async (e) => {
    e?.preventDefault()
    if (!c.name.trim() || busy) return
    setBusy(true)
    const ok = await dispatch({ type: 'saveClient', client: c })
    setBusy(false)
    if (ok) onClose()
  }
  return (
    <Modal title={client.id ? 'Edit client' : 'New client'} onClose={onClose}
      footer={<><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn blue" onClick={save} disabled={busy || !c.name.trim()}>{busy ? 'Saving…' : 'Save client'}</button></>}>
      <form onSubmit={save} style={{ display: 'contents' }}>
        <div className="grid2">
          <div className="field"><label>Name</label><input className="input" autoFocus={CAN_AUTOFOCUS} maxLength={200} value={c.name} onChange={(e) => set({ name: e.target.value })} placeholder="Contact or client name" /></div>
          <div className="field"><label>Company</label><input className="input" maxLength={200} value={c.company} onChange={(e) => set({ company: e.target.value })} placeholder="Optional" /></div>
          <div className="field"><label>Email</label><input className="input" type="email" maxLength={200} value={c.email} onChange={(e) => set({ email: e.target.value })} placeholder="Optional" /></div>
          <div className="field"><label>Phone</label><input className="input" maxLength={60} value={c.phone} onChange={(e) => set({ phone: e.target.value })} placeholder="Optional" /></div>
        </div>
        <div className="field"><label>Address</label><textarea className="textarea inv-addr" maxLength={1000} value={c.address} onChange={(e) => set({ address: e.target.value })} placeholder="Optional, printed on invoices" /></div>
        <div className="grid2">
          <div className="field"><label>GSTIN</label><input className="input mono" maxLength={30} value={c.gstin} onChange={(e) => set({ gstin: e.target.value.toUpperCase() })} placeholder="Optional" /></div>
          <div className="field"><label>Private note</label><input className="input" maxLength={2000} value={c.notes} onChange={(e) => set({ notes: e.target.value })} placeholder="Only founders see this" /></div>
        </div>
        <button type="submit" hidden />
      </form>
    </Modal>
  )
}

/* ------------------------------------------------------------------ business profile */

function Profile() {
  const { state, dispatch, say } = useStore()
  const saved = state.billing.profile
  const [p, setP] = useState(() => saved || {
    name: '', email: '', phone: '', address: '', gstin: '', logo: null, stamp: null, signature: null,
    signatureName: '', signatureTitle: '', currency: 'INR', taxPercent: 18, invoicePrefix: 'INV', paymentInfo: '', defaultNotes: '',
  })
  const [busy, setBusy] = useState(false)
  const set = (patch) => setP((x) => ({ ...x, ...patch }))
  const dirty = JSON.stringify(p) !== JSON.stringify(saved)
  const save = async (e) => {
    e?.preventDefault()
    if (busy) return
    if (!/^[A-Za-z0-9]{1,10}$/.test(p.invoicePrefix.trim())) return say('The invoice prefix can use letters and numbers only, up to 10.')
    setBusy(true)
    const ok = await dispatch({ type: 'saveProfile', profile: p })
    setBusy(false)
    if (ok) say('Business profile saved')
  }
  return (
    <form className="bill-profile" onSubmit={save}>
      <section className="card inv-ed-card">
        <div className="inv-ed-sec"><h2>Your business</h2></div>
        <div className="grid2">
          <div className="field"><label>Business name</label><input className="input" maxLength={200} value={p.name} onChange={(e) => set({ name: e.target.value })} placeholder="LaunchFrame Studio" /></div>
          <div className="field"><label>GSTIN</label><input className="input mono" maxLength={30} value={p.gstin} onChange={(e) => set({ gstin: e.target.value.toUpperCase() })} placeholder="Optional" /></div>
          <div className="field"><label>Email</label><input className="input" type="email" maxLength={200} value={p.email} onChange={(e) => set({ email: e.target.value })} placeholder="billing@…" /></div>
          <div className="field"><label>Phone</label><input className="input" maxLength={60} value={p.phone} onChange={(e) => set({ phone: e.target.value })} /></div>
        </div>
        <div className="field"><label>Address</label><textarea className="textarea inv-addr" maxLength={1000} value={p.address} onChange={(e) => set({ address: e.target.value })} /></div>
        <div className="field"><label>Payment details</label><textarea className="textarea inv-addr" maxLength={2000} value={p.paymentInfo} onChange={(e) => set({ paymentInfo: e.target.value })} placeholder={'Bank: …  A/c: …  IFSC: …\nUPI: name@bank'} /></div>
      </section>

      <section className="card inv-ed-card">
        <div className="inv-ed-sec"><h2>Invoice defaults</h2></div>
        <div className="bill-defaults">
          <div className="field"><label>Currency</label>
            <select className="select" value={p.currency} onChange={(e) => set({ currency: e.target.value })}>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select>
          </div>
          <div className="field"><label>Tax %</label><input className="input" type="number" min="0" max="100" step="any" value={p.taxPercent} onChange={(e) => set({ taxPercent: e.target.value })} /></div>
          <div className="field"><label>Number prefix</label><input className="input mono" maxLength={10} value={p.invoicePrefix} onChange={(e) => set({ invoicePrefix: e.target.value.replace(/[^A-Za-z0-9]/g, '') })} /></div>
        </div>
        <p className="muted inv-hint">Next invoices are numbered {p.invoicePrefix || 'INV'}-{new Date().getFullYear()}-0001, 0002…</p>
        <div className="field"><label>Default note</label><textarea className="textarea inv-addr" maxLength={2000} value={p.defaultNotes} onChange={(e) => set({ defaultNotes: e.target.value })} placeholder="Added to every new invoice, e.g. Thank you for your business!" /></div>
      </section>

      <section className="card inv-ed-card">
        <div className="inv-ed-sec"><h2>Logo, stamp &amp; signature</h2></div>
        <div className="img-grid">
          <ImagePick label="Logo" value={p.logo} onChange={(logo) => set({ logo })} />
          <ImagePick label="Stamp" value={p.stamp} onChange={(stamp) => set({ stamp })} />
          <ImagePick label="Signature" value={p.signature} onChange={(signature) => set({ signature })} />
        </div>
        <div className="grid2">
          <div className="field"><label>Signed by</label><input className="input" maxLength={120} value={p.signatureName} onChange={(e) => set({ signatureName: e.target.value })} placeholder="Name" /></div>
          <div className="field"><label>Title</label><input className="input" maxLength={120} value={p.signatureTitle} onChange={(e) => set({ signatureTitle: e.target.value })} placeholder="e.g. Founder" /></div>
        </div>
        <p className="muted inv-hint">PNG with a transparent background looks best for stamps and signatures. Images are shrunk before saving.</p>
      </section>

      <div className="bill-profile-save">
        <span className="muted">{dirty ? 'Unsaved changes' : 'All changes saved'}</span>
        <button className="btn blue" disabled={busy || !dirty}>{busy ? 'Saving…' : 'Save profile'}</button>
      </div>
    </form>
  )
}

function ImagePick({ label, value, onChange }) {
  const { say } = useStore()
  const ref = useRef(null)
  const pick = async (e) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    try { onChange(await shrinkImage(f)) } catch (err) { say(err.message) }
  }
  return (
    <div className="img-pick">
      <span className="eyebrow">{label}</span>
      <button type="button" className={`img-drop ${value ? 'has' : ''}`} onClick={() => ref.current?.click()}>
        {value ? <img src={value} alt={label} /> : <><IconPlus size={16} />Upload</>}
      </button>
      {value && <button type="button" className="link" onClick={() => onChange(null)}>Remove</button>}
      <input ref={ref} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={pick} />
    </div>
  )
}
