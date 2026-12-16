import { useEffect, useMemo, useRef, useState } from 'react'
import { useStore } from '../store.jsx'
import { CURRENCIES, STATUS_LABEL, addDays, billToOf, daysFrom, fmtDay, isoDay, money, shrinkImage, statusOf } from '../lib/invoice.js'
import { CAN_AUTOFOCUS, Modal, useConfirm } from './ui.jsx'
import {
  IconArrowUpRight, IconBuilding, IconCalendar, IconCheck, IconClock, IconCopy, IconFileText, IconMenu, IconPencil,
  IconPlus, IconPrinter, IconSearch, IconSliders, IconSparkles, IconTrash, IconUsers, IconX,
} from './Icons.jsx'
import InvoiceEditor, { newInvoice } from './InvoiceEditor.jsx'
import InvoicePreview from './InvoicePreview.jsx'

/* Clients: an AI invoice builder inside the CRM (founder and co-founders only, 0022_clients.sql).
 * One page: AI prompt → summary cards → filters → invoice list with a detail card → clients.
 * The business profile opens in a side drawer. Phones get their own layout: swipeable cards,
 * folded filters, and the invoice detail as a bottom sheet. */

const EXAMPLES = [
  'Invoice Acme for 3 logo designs at ₹5,000 each, due in 15 days',
  'Website redesign for Nova Labs, ₹85,000, plus hosting ₹12,000 a year, no tax',
  'Monthly social media retainer for Bloom Café, ₹25,000, 18% GST',
]
const STATUSES = ['all', 'draft', 'unpaid', 'overdue', 'paid']

const sum = (list) => list.reduce((n, i) => n + i.total, 0)
const monthKeys = (today, n = 6) => {
  const d = new Date(`${today.slice(0, 7)}-01T00:00:00`)
  return Array.from({ length: n }, (_, k) => {
    const x = new Date(d.getFullYear(), d.getMonth() - (n - 1 - k), 1)
    return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}`
  })
}
const monthLabel = (k) => new Date(`${k}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'short' })
const initials = (name = '') => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() || '').join('') || '?'
/** "In 5 days", "Due today", "3 days late", "Paid 12 Dec", "Draft" */
function dueText(inv, today) {
  const s = statusOf(inv, today)
  if (s === 'paid') return inv.paidAt ? `Paid ${fmtDay(isoDay(inv.paidAt), { day: 'numeric', month: 'short' })}` : 'Paid'
  if (s === 'draft') return 'Draft'
  if (!inv.dueDate) return 'Due on receipt'
  const d = daysFrom(today, inv.dueDate)
  return d === 0 ? 'Due today' : d > 0 ? `In ${d} day${d === 1 ? '' : 's'}` : `${-d} day${d === -1 ? '' : 's'} late`
}

export default function Clients({ openMenu, tab, setTab }) {
  const { state, dispatch } = useStore()
  const { billing } = state
  const [editing, setEditing] = useState(null) // editor start state
  const [viewing, setViewing] = useState(null) // invoice id in the A4 preview
  const [selected, setSelected] = useState(null) // invoice id in the detail card
  const [sheet, setSheet] = useState(false) // phones: detail as a bottom sheet
  const [profileOpen, setProfileOpen] = useState(false)
  const [f, setF] = useState({ q: '', client: '', status: 'all', from: '', to: '' })
  const [confirmNode, ask] = useConfirm()
  const viewRef = useRef(null)
  const clientsRef = useRef(null)

  // the rail's "Invoices" / "Client list" jump to the right part of the page
  useEffect(() => {
    if (!billing.loaded || editing) return
    if (tab === 'clients') clientsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    else if (tab === 'profile') { setProfileOpen(true); setTab('overview') }
    else viewRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
  }, [tab, billing.loaded, editing]) // eslint-disable-line react-hooks/exhaustive-deps

  // Escape closes the profile drawer or the phone detail sheet
  useEffect(() => {
    if (!profileOpen && !sheet) return
    const onKey = (e) => { if (e.key === 'Escape') { setProfileOpen(false); setSheet(false) } }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [profileOpen, sheet])

  const today = isoDay()
  const cur = billing.profile?.currency || 'INR'

  const k = useMemo(() => {
    const mine = billing.invoices.filter((i) => i.currency === cur && i.status !== 'draft')
    const overdue = mine.filter((i) => statusOf(i, today) === 'overdue').sort((a, b) => a.dueDate.localeCompare(b.dueDate))
    const soon = addDays(today, 30)
    const dueSoon = mine.filter((i) => i.status === 'unpaid' && i.dueDate && i.dueDate >= today && i.dueDate <= soon)
    const months = monthKeys(today)
    const paid = mine.filter((i) => i.status === 'paid' && i.paidAt)
    const paidDays = paid.map((i) => Math.max(0, daysFrom(i.issueDate, isoDay(i.paidAt))))
    const byClient = new Map()
    mine.forEach((i) => {
      const key = i.clientId || `n:${i.billTo?.name}`
      const x = byClient.get(key) || { name: i.billTo?.name || '—', total: 0 }
      x.total += i.total
      byClient.set(key, x)
    })
    return {
      overdue: sum(overdue), overdueList: overdue,
      dueSoon: sum(dueSoon), dueSoonCount: dueSoon.length,
      months, billed: months.map((m) => sum(mine.filter((i) => i.issueDate.startsWith(m)))),
      collected: months.map((m) => sum(paid.filter((i) => isoDay(i.paidAt).startsWith(m)))),
      avgDays: paidDays.length ? Math.round(paidDays.reduce((a, b) => a + b, 0) / paidDays.length) : null, paidCount: paid.length,
      collectedMonth: sum(paid.filter((i) => isoDay(i.paidAt).startsWith(today.slice(0, 7)))),
      outstanding: sum(mine.filter((i) => i.status === 'unpaid')),
      top: [...byClient.values()].sort((a, b) => b.total - a.total).slice(0, 3),
      other: billing.invoices.some((i) => i.currency !== cur),
    }
  }, [billing.invoices, cur, today])

  const counts = useMemo(() => {
    const n = { all: billing.invoices.length, draft: 0, unpaid: 0, overdue: 0, paid: 0 }
    billing.invoices.forEach((i) => { n[statusOf(i, today)] += 1 })
    return n
  }, [billing.invoices, today])

  const list = useMemo(() => {
    const needle = f.q.trim().toLowerCase()
    const order = { overdue: 0, unpaid: 1, draft: 2, paid: 3 }
    return billing.invoices
      .filter((i) => (!f.client || i.clientId === f.client)
        && (f.status === 'all' || statusOf(i, today) === f.status)
        && (!f.from || i.issueDate >= f.from) && (!f.to || i.issueDate <= f.to)
        && (!needle || [i.number, i.billTo?.name, i.billTo?.company, i.billTo?.email].some((x) => x?.toLowerCase().includes(needle))))
      .sort((a, b) => (f.status === 'all' ? order[statusOf(a, today)] - order[statusOf(b, today)] : 0)
        || (a.dueDate || '9999').localeCompare(b.dueDate || '9999') || b.issueDate.localeCompare(a.issueDate))
  }, [billing.invoices, f, today])
  const activeFilters = [f.q, f.client, f.status !== 'all', f.from, f.to].filter(Boolean).length
  const current = list.find((i) => i.id === selected) || list[0] || null

  const open = (start) => { setViewing(null); setSheet(false); setEditing(start) }
  const create = (seed) => open(newInvoice(billing.profile, seed))
  const duplicate = (inv) => {
    const gap = inv.dueDate ? daysFrom(inv.issueDate, inv.dueDate) : null
    create({ clientId: inv.clientId, billTo: { ...inv.billTo }, items: inv.items.map((x) => ({ ...x })), taxPercent: inv.taxPercent, discount: inv.discount, notes: inv.notes, currency: inv.currency, dueDate: gap === null ? null : addDays(isoDay(), gap) })
  }
  const remove = async (inv) => {
    if (await ask({ title: 'Delete invoice?', message: `${inv.number} for ${inv.billTo?.name || 'this client'} will be deleted for good.`, confirmLabel: 'Delete' })) {
      if (await dispatch({ type: 'deleteInvoice', id: inv.id })) { setViewing((x) => (x === inv.id ? null : x)); setSheet(false) }
    }
  }
  const actions = {
    view: (inv) => setViewing(inv.id),
    edit: (inv) => open({ ...inv, items: inv.items.map((x) => ({ ...x })) }),
    duplicate, remove,
    status: (inv, status) => dispatch({ type: 'setInvoiceStatus', id: inv.id, status }),
  }
  const pick = (inv) => { setSelected(inv.id); setSheet(true) }

  if (editing) {
    return (
      <InvoiceEditor
        key={editing.id || 'new'}
        start={editing}
        onClose={() => setEditing(null)}
        onSaved={(inv) => { setEditing(null); setSelected(inv.id); setViewing(inv.id) }}
      />
    )
  }

  const viewed = viewing && billing.invoices.find((i) => i.id === viewing)

  return (
    <>
      <header className="ws-head bd-head">
        <div className="ws-head-top">
          <div>
            <button className="btn ghost sm menu-btn" onClick={openMenu} style={{ marginBottom: 12 }}><IconMenu size={15} />Menu</button>
            <div className="eyebrow sched-eyebrow">Clients · AI invoice builder</div>
            <h1 className="ws-title">Invoices</h1>
          </div>
          <div className="bd-head-acts">
            <button className="bd-round" onClick={() => setProfileOpen(true)} title="Business profile" aria-label="Business profile"><IconSliders size={17} /></button>
            <button className="btn blue bd-create" onClick={() => create()}><IconPlus size={15} /><span>Create invoice</span></button>
          </div>
        </div>
      </header>

      <div className="view bd-view" ref={viewRef}>
        {!billing.loaded ? <p className="muted">Loading…</p> : (
          <>
            {!billing.profile?.name && (
              <button className="bill-setup bd-setup" onClick={() => setProfileOpen(true)}>
                <IconBuilding size={18} />
                <span><b>Add your business details</b><small>Name, address, GSTIN, logo and bank details appear on every invoice.</small></span>
                <IconArrowUpRight size={15} />
              </button>
            )}

            <AiBox onDraft={create} />

            <section className="bd-kpis" aria-label="Summary">
              <article className="bd-kpi">
                <div className="bd-kpi-top"><span>Overdue</span><i className="bd-ico late"><IconClock size={15} /></i></div>
                <b className="bd-big">{money(k.overdue, cur, { whole: true })}</b>
                <small className={k.overdueList.length ? 'late' : 'muted'}>{k.overdueList.length ? `${k.overdueList.length} invoice${k.overdueList.length === 1 ? '' : 's'} past due` : 'Nothing overdue'}</small>
                <ul className="bd-late">
                  {k.overdueList.slice(0, 3).map((i) => (
                    <li key={i.id}><button onClick={() => pick(i)}><span className="bd-av sm">{initials(i.billTo?.name)}</span><span className="grow">{i.billTo?.name || '—'}</span><em>{-daysFrom(today, i.dueDate)}d</em></button></li>
                  ))}
                  {!k.overdueList.length && <li className="bd-calm">All clients are paid up or not yet due.</li>}
                </ul>
              </article>

              <article className="bd-kpi">
                <div className="bd-kpi-top"><span>Due in the next 30 days</span><i className="bd-ico"><IconCalendar size={15} /></i></div>
                <b className="bd-big">{money(k.dueSoon, cur, { whole: true })}</b>
                <small className="muted">{k.dueSoonCount} invoice{k.dueSoonCount === 1 ? '' : 's'} · billed per month ↓</small>
                <Bars values={k.billed} labels={k.months.map(monthLabel)} cur={cur} />
              </article>

              <article className="bd-kpi">
                <div className="bd-kpi-top"><span>Average time to get paid</span><i className="bd-ico"><IconClock size={15} /></i></div>
                <b className="bd-big">{k.avgDays === null ? '—' : k.avgDays}<span className="bd-unit">{k.avgDays === null ? '' : k.avgDays === 1 ? ' day' : ' days'}</span></b>
                <small className="muted">{k.paidCount ? `Across ${k.paidCount} paid invoice${k.paidCount === 1 ? '' : 's'} · collected ↓` : 'Shows once invoices are paid'}</small>
                <Line values={k.collected} labels={k.months.map(monthLabel)} cur={cur} />
              </article>

              <article className="bd-kpi bd-kpi-blue">
                <div className="bd-kpi-top"><span>Collected this month</span><button className="bd-ico light" onClick={() => setF({ q: '', client: '', status: 'paid', from: '', to: '' })} title="Show paid invoices" aria-label="Show paid invoices"><IconArrowUpRight size={15} /></button></div>
                <b className="bd-big">{money(k.collectedMonth, cur, { whole: true })}</b>
                <small>Outstanding {money(k.outstanding, cur, { whole: true })}</small>
                <div className="bd-tops">
                  {k.top.length ? k.top.map((c, n) => (
                    <div key={c.name} className={`bd-top ${n === 0 ? 'on' : ''}`}>
                      <span className="bd-av sm">{initials(c.name)}</span>
                      <b>{money(c.total, cur, { whole: true })}</b>
                      <small>{c.name}</small>
                    </div>
                  )) : <p className="bd-calm light">Your top clients show here.</p>}
                </div>
              </article>
            </section>
            {k.other && <p className="muted bd-note">Totals count {cur} invoices only.</p>}

            <Filters f={f} setF={setF} active={activeFilters} clients={billing.clients} counts={counts} />

            <section className="bd-panel" aria-label="Invoices">
              <div className="bd-list">
                <div className="bd-list-head">
                  <h2>{f.status === 'all' ? 'All invoices' : `${STATUS_LABEL[f.status]} invoices`}</h2>
                  <span className="bd-count">{list.length}</span>
                </div>
                {list.length ? (
                  <ul>
                    {list.map((i) => {
                      const s = statusOf(i, today)
                      return (
                        <li key={i.id}>
                          <button className={`bd-row ${current?.id === i.id ? 'on' : ''}`} onClick={() => pick(i)}>
                            <span className="bd-av">{initials(i.billTo?.name)}</span>
                            <span className="bd-row-main">
                              <b># {i.number}</b>
                              <small>{i.billTo?.name || '—'} · <span className={s === 'overdue' ? 'late' : ''}>{dueText(i, today)}</span></small>
                            </span>
                            <span className={`bd-pill ${s}`}>{STATUS_LABEL[s]}</span>
                            <span className="bd-row-amt">{money(i.total, i.currency, { whole: true })}</span>
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                ) : (
                  <div className="bd-empty">
                    <IconFileText size={22} />
                    <b>{billing.invoices.length ? 'Nothing matches' : 'No invoices yet'}</b>
                    <p>{billing.invoices.length ? 'Try other filters.' : 'Describe one in the AI box above, or create one by hand.'}</p>
                    {!billing.invoices.length && <button className="btn cream sm" onClick={() => create()}><IconPlus size={14} />Create invoice</button>}
                  </div>
                )}
              </div>
              <div className={`bd-detail-wrap ${sheet && current ? 'open' : ''}`} onMouseDown={(e) => e.target === e.currentTarget && setSheet(false)}>
                {current ? <Detail inv={current} today={today} actions={actions} onClose={() => setSheet(false)} /> : (
                  <div className="bd-detail bd-detail-empty"><IconSparkles size={22} /><p>Pick an invoice to see its details here.</p></div>
                )}
              </div>
            </section>

            <section className="bd-clients-sec" ref={clientsRef} aria-label="Clients">
              <ClientList
                onInvoices={(id) => { setF({ q: '', client: id, status: 'all', from: '', to: '' }); viewRef.current?.querySelector('.bd-filters')?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }}
                onBill={(c) => create({ clientId: c.id, billTo: billToOf(c) })}
              />
            </section>
          </>
        )}
      </div>

      {profileOpen && (
        <div className="bd-drawer-wrap" onMouseDown={(e) => e.target === e.currentTarget && setProfileOpen(false)}>
          <aside className="bd-drawer" role="dialog" aria-label="Business profile">
            <div className="bd-drawer-head">
              <div><span className="eyebrow">Shown on every invoice</span><h2>Business profile</h2></div>
              <button className="icon-btn" onClick={() => setProfileOpen(false)} aria-label="Close"><IconX size={18} /></button>
            </div>
            <Profile />
          </aside>
        </div>
      )}
      {viewed && <InvoicePreview invoice={viewed} onClose={() => setViewing(null)} onEdit={() => actions.edit(viewed)} />}
      {confirmNode}
    </>
  )
}

/* ------------------------------------------------------------------ charts */

function Bars({ values, labels, cur }) {
  const max = Math.max(...values, 1)
  const last = values.length - 1
  return (
    <div className="bd-bars" role="img" aria-label={`Billed per month: ${values.map((v, i) => `${labels[i]} ${money(v, cur, { whole: true })}`).join(', ')}`}>
      {values.map((v, i) => (
        <div key={i} className="bd-bar" title={`${labels[i]}: ${money(v, cur, { whole: true })}`}>
          <span style={{ height: `${Math.max(6, (v / max) * 100)}%` }} className={i === last ? 'on' : v ? '' : 'nil'} />
          <em>{labels[i]}</em>
        </div>
      ))}
    </div>
  )
}

function Line({ values, labels, cur }) {
  const W = 200, H = 64, max = Math.max(...values, 1)
  const pts = values.map((v, i) => [(i / (values.length - 1)) * W, H - 6 - (v / max) * (H - 14)])
  const d = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ')
  return (
    <div className="bd-line" role="img" aria-label={`Collected per month: ${values.map((v, i) => `${labels[i]} ${money(v, cur, { whole: true })}`).join(', ')}`}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
        <path d={`${d} L${W},${H} L0,${H} Z`} className="area" />
        <path d={d} className="stroke" vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="bd-line-dots">
        {pts.map(([x, y], i) => <span key={i} style={{ left: `${(x / W) * 100}%`, top: `${(y / H) * 100}%` }} title={`${labels[i]}: ${money(values[i], cur, { whole: true })}`} />)}
      </div>
      <div className="bd-line-x">{labels.map((l, i) => <em key={i}>{l}</em>)}</div>
    </div>
  )
}

/* ------------------------------------------------------------------ filters */

function Filters({ f, setF, active, clients, counts }) {
  const [open, setOpen] = useState(false) // phones: folded by default
  const set = (p) => setF((x) => ({ ...x, ...p }))
  return (
    <section className="bd-filters" aria-label="Filters">
      <div className="bd-filters-top">
        <button className="bd-filter-toggle" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          <span className="bd-ft-long">Active filters</span><span className="bd-ft-short">Filters</span> <span className="bd-count dark">{active}</span>
        </button>
        <div className="bd-seg" role="group" aria-label="Status">
          {STATUSES.map((s) => (
            <button key={s} className={f.status === s ? 'on' : ''} onClick={() => set({ status: s })}>
              {s === 'all' ? 'All' : STATUS_LABEL[s]}{s !== 'all' && counts[s] > 0 && <span>{counts[s]}</span>}
            </button>
          ))}
        </div>
      </div>
      <div className={`bd-filter-fields ${open ? 'open' : ''}`}>
        <select className="bd-field" value={f.client} onChange={(e) => set({ client: e.target.value })} aria-label="Client">
          <option value="">All clients</option>
          {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <label className="bd-field bd-date"><span>From</span><input type="date" value={f.from} onChange={(e) => set({ from: e.target.value })} aria-label="Issued from" /></label>
        <label className="bd-field bd-date"><span>To</span><input type="date" value={f.to} min={f.from || undefined} onChange={(e) => set({ to: e.target.value })} aria-label="Issued until" /></label>
        <label className="bd-field bd-search"><input value={f.q} onChange={(e) => set({ q: e.target.value })} placeholder="Invoice # or client" aria-label="Search invoices" /><IconSearch size={15} /></label>
        {active > 0 && <button className="link bd-clear" onClick={() => setF({ q: '', client: '', status: 'all', from: '', to: '' })}>Clear</button>}
      </div>
    </section>
  )
}

/* ------------------------------------------------------------------ invoice detail */

function Detail({ inv, today, actions, onClose }) {
  const s = statusOf(inv, today)
  const to = inv.billTo || {}
  const items = (inv.items || []).filter((it) => it.description?.trim() || Number(it.unitPrice) > 0)
  const shown = items.slice(0, 5)
  const sub = inv.subtotal ?? items.reduce((n, it) => n + (Number(it.qty) || 0) * (Number(it.unitPrice) || 0), 0)
  return (
    <article className="bd-detail" aria-label={`Invoice ${inv.number}`}>
      <span className="bd-grab" aria-hidden="true" />
      <div className="bd-detail-top">
        <div className="bd-dt-col">
          <span className="bd-lbl">Invoice details</span>
          <div className="bd-dt-no"><b># {inv.number}</b><span className={`bd-pill ${s} light`}>{STATUS_LABEL[s]}</span></div>
          <small>{fmtDay(inv.issueDate)} · {dueText(inv, today)}</small>
        </div>
        <div className="bd-dt-col">
          <span className="bd-lbl">Client</span>
          <div className="bd-dt-client">
            <span className="bd-av light">{initials(to.name)}</span>
            <span><b>{to.name || '—'}</b><small>{to.company && to.company !== to.name ? to.company : to.email || to.phone || 'No contact saved'}</small></span>
          </div>
        </div>
        <button className="icon-btn bd-sheet-x" onClick={onClose} aria-label="Close"><IconX size={18} /></button>
      </div>

      <div className="bd-items">
        {shown.map((it, n) => (
          <div key={it.key || n} className="bd-item">
            <IconArrowUpRight size={14} />
            <b>{money((Number(it.qty) || 0) * (Number(it.unitPrice) || 0), inv.currency, { whole: true })}</b>
            <small>{it.description || '—'}{Number(it.qty) > 1 ? ` · ×${Number(it.qty)}` : ''}</small>
          </div>
        ))}
        {items.length > shown.length && <div className="bd-item more"><b>+{items.length - shown.length}</b><small>more lines</small></div>}
        <button className="bd-item add" onClick={() => actions.edit(inv)}><IconPlus size={18} /><small>{inv.status === 'draft' ? 'Add or edit items' : 'Edit invoice'}</small></button>
      </div>

      <div className="bd-detail-foot">
        <dl>
          <div><dt>Sub total</dt><dd>{money(sub, inv.currency)}</dd></div>
          <div><dt>Total</dt><dd>{money(inv.total, inv.currency)}</dd></div>
          <div><dt>Balance due</dt><dd>{money(s === 'paid' ? 0 : inv.total, inv.currency)}</dd></div>
        </dl>
        <div className="bd-detail-acts">
          <button className="bd-round light" onClick={() => actions.view(inv)} title="Preview / Download PDF" aria-label="Preview or download PDF"><IconPrinter size={16} /></button>
          <button className="bd-round light" onClick={() => actions.duplicate(inv)} title="Duplicate" aria-label="Duplicate"><IconCopy size={15} /></button>
          <button className="bd-round light" onClick={() => actions.edit(inv)} title="Edit" aria-label="Edit"><IconPencil size={15} /></button>
          <button className="bd-round light danger" onClick={() => actions.remove(inv)} title="Delete" aria-label="Delete"><IconTrash size={15} /></button>
          {inv.status === 'paid'
            ? <button className="btn cream bd-main-act" onClick={() => actions.status(inv, 'unpaid')}><IconX size={15} />Mark unpaid</button>
            : inv.status === 'draft'
              ? <button className="btn cream bd-main-act" onClick={() => actions.status(inv, 'unpaid')}><IconCheck size={15} />Issue invoice</button>
              : <button className="btn cream bd-main-act" onClick={() => actions.status(inv, 'paid')}><IconCheck size={15} />Mark paid</button>}
        </div>
      </div>
    </article>
  )
}

function Empty({ icon, title, text, children }) {
  return (
    <div className="meet-empty bill-empty">
      <span className="meet-empty-ico">{icon}</span>
      <div><b>{title}</b><p className="muted">{text}</p>{children}</div>
    </div>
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
    <form className={`ai-box bd-ai ${compact ? 'compact' : ''}`} onSubmit={go}>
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
          value={text} onChange={(e) => setText(e.target.value)} maxLength={3000} rows={compact ? 1 : 2}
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
      <div className="bd-sec-head">
        <div><h2>Clients</h2><p className="muted">{clients.length ? `${clients.length} saved · billed and outstanding per client` : 'People and companies you bill'}</p></div>
        <div className="bd-sec-tools">
          <label className="bd-field bd-search"><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search clients" aria-label="Search clients" /><IconSearch size={15} /></label>
          <button className="btn ghost sm" onClick={() => setEdit({})}><IconPlus size={14} />Add client</button>
        </div>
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
