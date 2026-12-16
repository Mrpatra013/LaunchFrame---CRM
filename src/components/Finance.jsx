import { useEffect, useMemo, useRef, useState } from 'react'
import { useStore } from '../store.jsx'
import { CURRENCIES, isoDay, money } from '../lib/invoice.js'
import { CATEGORY_LABEL, EXPENSE_CATEGORIES, change, countsIn, lastMonths, monthName, monthly, monthOf } from '../lib/finance.js'
import { CAN_AUTOFOCUS, Modal, useConfirm } from './ui.jsx'
import { IconArrowUpRight, IconMenu, IconPencil, IconPlus, IconRefresh, IconTrash } from './Icons.jsx'

/* Finance → Tracker: MRR from paid invoices, expenses the founders add, profit, and a 12-month chart.
 * Founders only (0023_expenses.sql). Maths in lib/finance.js. */

const lastDayOf = (key) => { const [y, m] = key.split('-').map(Number); return isoDay(new Date(y, m, 0)) }

export default function Finance({ openMenu }) {
  const { state, dispatch } = useStore()
  const { billing } = state
  const cur = billing.profile?.currency || 'INR'
  const thisMonth = isoDay().slice(0, 7)
  const [month, setMonth] = useState(thisMonth)
  const [edit, setEdit] = useState(null)
  const [scope, setScope] = useState('month') // expense list: 'month' | 'all'
  const [cat, setCat] = useState('all')
  const [confirmNode, ask] = useConfirm()

  const pickable = useMemo(() => lastMonths(thisMonth, 24).reverse(), [thisMonth])
  const months = useMemo(() => lastMonths(month, 12), [month])
  const rows = useMemo(() => monthly(months, billing.invoices, billing.expenses || [], cur), [months, billing.invoices, billing.expenses, cur])
  const now = rows[rows.length - 1]
  const prev = rows[rows.length - 2]
  const year = rows.reduce((t, r) => ({ revenue: t.revenue + r.revenue, expenses: t.expenses + r.expenses, profit: t.profit + r.profit }), { revenue: 0, expenses: 0, profit: 0 })
  const paidCount = billing.invoices.filter((i) => i.status === 'paid' && i.paidAt && i.currency === cur && isoDay(i.paidAt).startsWith(month)).length
  const margin = now.revenue ? Math.round((now.profit / now.revenue) * 100) : null
  const firstActive = rows.find((r) => r.revenue || r.expenses)
  const yearGrowth = firstActive && firstActive !== now ? change(firstActive.revenue, now.revenue) : null

  const list = useMemo(() => (billing.expenses || [])
    .filter((e) => (scope === 'all' || countsIn(e, month)) && (cat === 'all' || e.category === cat))
    .sort((a, b) => (b.recurring - a.recurring) || b.amount - a.amount), [billing.expenses, scope, month, cat])
  const otherCur = (billing.expenses || []).some((e) => e.currency !== cur) || billing.invoices.some((i) => i.currency !== cur)

  const remove = async (e) => {
    if (await ask({ title: 'Delete expense?', message: `${e.name} (${money(e.amount, e.currency)}${e.recurring ? ' a month' : ''}) will be removed from every month.`, confirmLabel: 'Delete' })) {
      await dispatch({ type: 'deleteExpense', id: e.id })
    }
  }

  return (
    <>
      <header className="ws-head bd-head">
        <div className="ws-head-top">
          <div>
            <button className="btn ghost sm menu-btn" onClick={openMenu} style={{ marginBottom: 12 }}><IconMenu size={15} />Menu</button>
            <div className="eyebrow sched-eyebrow">Finance · Tracker</div>
            <h1 className="ws-title">Finance</h1>
          </div>
          <div className="bd-head-acts">
            <select className="bd-field fin-month" value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Month">
              {pickable.map((k) => <option key={k} value={k}>{k === thisMonth ? 'This month' : monthName(k, { month: 'short', year: 'numeric' })}</option>)}
            </select>
            <button className="btn blue bd-create" onClick={() => setEdit({})} disabled={!billing.expensesReady}><IconPlus size={15} /><span>Add expense</span></button>
          </div>
        </div>
      </header>

      <div className="view bd-view">
        {!billing.loaded ? <p className="muted">Loading…</p> : (
          <>
            {!billing.expensesReady && (
              <div className="fin-setup card">
                <b>One step to switch on expenses</b>
                <p className="muted">Run <code>supabase/migrations/0023_expenses.sql</code> in the Supabase SQL editor. Revenue from paid invoices already shows below.</p>
              </div>
            )}

            <section className="fin-kpis" aria-label={`Summary for ${monthName(month, { month: 'long', year: 'numeric' })}`}>
              <article className="bd-kpi">
                <div className="bd-kpi-top"><span>MRR · {monthName(month, { month: 'long' })}</span><Trend v={change(prev.revenue, now.revenue)} /></div>
                <b className="bd-big">{money(now.revenue, cur, { whole: true })}</b>
                <small className="muted">From {paidCount} paid invoice{paidCount === 1 ? '' : 's'}, without tax · last month {money(prev.revenue, cur, { whole: true })}</small>
                <Spark values={rows.map((r) => r.revenue)} />
              </article>

              <article className="bd-kpi">
                <div className="bd-kpi-top"><span>Expenses</span><Trend v={change(prev.expenses, now.expenses)} bad /></div>
                <b className="bd-big">{money(now.expenses, cur, { whole: true })}</b>
                <small className="muted">Last month {money(prev.expenses, cur, { whole: true })}</small>
                <div className="fin-mini-cats">
                  {Object.entries(now.byCat).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => (
                    <span key={k} className={`fin-chip c-${k}`}>{CATEGORY_LABEL[k]} · {money(v, cur, { whole: true })}</span>
                  ))}
                  {!Object.keys(now.byCat).length && <span className="bd-calm">No expenses this month yet.</span>}
                </div>
              </article>

              <article className={`bd-kpi bd-kpi-blue ${now.profit < 0 ? 'fin-loss' : ''}`}>
                <div className="bd-kpi-top"><span>{now.profit < 0 ? 'Loss' : 'Profit'}</span><Trend v={change(prev.profit, now.profit)} light /></div>
                <b className="bd-big">{now.profit < 0 ? '−' : ''}{money(Math.abs(now.profit), cur, { whole: true })}</b>
                <small>{margin === null ? 'Revenue minus expenses' : `${margin}% margin · revenue minus expenses`}</small>
                <div className="fin-eq">
                  <span><em>Revenue</em><b>{money(now.revenue, cur, { whole: true })}</b></span>
                  <i>−</i>
                  <span><em>Expenses</em><b>{money(now.expenses, cur, { whole: true })}</b></span>
                </div>
              </article>

              <article className="bd-kpi">
                <div className="bd-kpi-top"><span>Last 12 months</span>{yearGrowth !== null && <Trend v={yearGrowth} />}</div>
                <dl className="fin-year">
                  <div><dt>Revenue</dt><dd>{money(year.revenue, cur, { whole: true })}</dd></div>
                  <div><dt>Expenses</dt><dd>{money(year.expenses, cur, { whole: true })}</dd></div>
                  <div className="strong"><dt>{year.profit < 0 ? 'Loss' : 'Profit'}</dt><dd className={year.profit < 0 ? 'neg' : ''}>{year.profit < 0 ? '−' : ''}{money(Math.abs(year.profit), cur, { whole: true })}</dd></div>
                </dl>
                <small className="muted">{yearGrowth === null ? 'Growth shows once there are two months of revenue.' : `MRR growth since ${monthName(firstActive.key, { month: 'short', year: 'numeric' })}`}</small>
              </article>
            </section>
            {otherCur && <p className="muted bd-note">Figures count {cur} only.</p>}

            <section className="card fin-chart-card" aria-label="Finance growth">
              <div className="fin-chart-head">
                <div><h2>Finance growth</h2><p className="muted">Revenue, expenses and profit · {monthName(months[0], { month: 'short', year: 'numeric' })} – {monthName(month, { month: 'short', year: 'numeric' })}</p></div>
                <div className="fin-legend"><span className="rev">Revenue</span><span className="exp">Expenses</span><span className="pro">Profit</span></div>
              </div>
              <Chart rows={rows} cur={cur} onPick={setMonth} active={month} />
            </section>

            <div className="fin-grid">
              <section className="card fin-break" aria-label="Spending by category">
                <h2>Where the money goes</h2>
                <p className="muted">{monthName(month, { month: 'long', year: 'numeric' })}</p>
                {now.expenses ? (
                  <ul>
                    {EXPENSE_CATEGORIES.filter((c) => now.byCat[c.key]).sort((a, b) => now.byCat[b.key] - now.byCat[a.key]).map((c) => {
                      const v = now.byCat[c.key]
                      return (
                        <li key={c.key}>
                          <div className="fin-break-row"><span><i className={`fin-dot c-${c.key}`} />{c.label}</span><b>{money(v, cur, { whole: true })}</b></div>
                          <div className="fin-bar"><span className={`c-${c.key}`} style={{ width: `${Math.max(3, (v / now.expenses) * 100)}%` }} /></div>
                          <small>{Math.round((v / now.expenses) * 100)}% of spending{now.revenue ? ` · ${Math.round((v / now.revenue) * 100)}% of revenue` : ''}</small>
                        </li>
                      )
                    })}
                  </ul>
                ) : <p className="bd-calm fin-none">Nothing spent this month. Add salaries, subscriptions or marketing to see the split.</p>}
              </section>

              <section className="bd-panel fin-exp" aria-label="Expenses">
                <div className="bd-list">
                  <div className="bd-list-head fin-exp-head">
                    <h2>Expenses</h2>
                    <div className="fin-scope">
                      <button className={scope === 'month' ? 'on' : ''} onClick={() => setScope('month')}>{month === thisMonth ? 'This month' : monthName(month, { month: 'short' })}</button>
                      <button className={scope === 'all' ? 'on' : ''} onClick={() => setScope('all')}>All</button>
                    </div>
                  </div>
                  <div className="fin-cats">
                    <button className={cat === 'all' ? 'on' : ''} onClick={() => setCat('all')}>All</button>
                    {EXPENSE_CATEGORIES.map((c) => <button key={c.key} className={cat === c.key ? 'on' : ''} onClick={() => setCat(c.key)}>{c.label}</button>)}
                  </div>
                  {list.length ? (
                    <ul>
                      {list.map((e) => (
                        <li key={e.id} className="fin-row">
                          <span className={`fin-ico c-${e.category}`}>{CATEGORY_LABEL[e.category]?.[0] || '•'}</span>
                          <span className="bd-row-main">
                            <b className="fin-name">{e.name}</b>
                            <small>{CATEGORY_LABEL[e.category]} · {e.recurring
                              ? <><IconRefresh size={11} /> Monthly since {monthName(monthOf(e.spentOn), { month: 'short', year: 'numeric' })}{e.endsOn ? ` until ${monthName(monthOf(e.endsOn), { month: 'short', year: 'numeric' })}` : ''}</>
                              : new Date(`${e.spentOn}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}</small>
                          </span>
                          <span className="bd-row-amt">{money(e.amount, e.currency, { whole: true })}{e.recurring && <small>/mo</small>}</span>
                          <span className="fin-acts">
                            <button className="icon-btn" onClick={() => setEdit(e)} title="Edit" aria-label={`Edit ${e.name}`}><IconPencil size={14} /></button>
                            <button className="icon-btn danger" onClick={() => remove(e)} title="Delete" aria-label={`Delete ${e.name}`}><IconTrash size={14} /></button>
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <div className="bd-empty">
                      <IconArrowUpRight size={22} />
                      <b>{(billing.expenses || []).length ? 'Nothing here' : 'No expenses yet'}</b>
                      <p>{(billing.expenses || []).length ? 'Try another month or category.' : 'Add salaries, subscriptions and marketing spend to see your profit.'}</p>
                      {billing.expensesReady && <button className="btn cream sm" onClick={() => setEdit({})}><IconPlus size={14} />Add expense</button>}
                    </div>
                  )}
                </div>
              </section>
            </div>
          </>
        )}
      </div>

      {edit && <ExpenseModal expense={edit} currency={cur} month={month} onClose={() => setEdit(null)} />}
      {confirmNode}
    </>
  )
}

function Trend({ v, bad = false, light = false }) {
  if (v === null || !Number.isFinite(v)) return <span className={`fin-trend flat ${light ? 'light' : ''}`}>—</span>
  const up = v >= 0
  const good = bad ? !up : up
  return <span className={`fin-trend ${good ? 'good' : 'bad'} ${light ? 'light' : ''}`} title="Compared with the month before">{up ? '↑' : '↓'} {Math.abs(Math.round(v))}%</span>
}

function Spark({ values }) {
  const W = 200, H = 46, max = Math.max(...values, 1)
  const pts = values.map((v, i) => `${((i / (values.length - 1)) * W).toFixed(1)},${(H - 4 - (v / max) * (H - 10)).toFixed(1)}`)
  return (
    <svg className="fin-spark" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
      <path d={`M${pts.join(' L')} L${W},${H} L0,${H} Z`} className="area" />
      <path d={`M${pts.join(' L')}`} className="stroke" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

/** 12 months: revenue and expense bars, profit line. Click a month to look at it. */
function Chart({ rows, cur, onPick, active }) {
  const hi = Math.max(1, ...rows.flatMap((r) => [r.revenue, r.expenses, r.profit]))
  const lo = Math.min(0, ...rows.map((r) => r.profit))
  const span = hi - lo
  const y = (v) => ((hi - v) / span) * 100 // % from top
  const zero = y(0)
  const pts = rows.map((r, i) => [((i + 0.5) / rows.length) * 100, y(r.profit)])
  const ticks = [hi, hi / 2, 0, ...(lo < 0 ? [lo] : [])]
  const scroller = useRef(null)
  // phones: the chart scrolls sideways, so start at the latest months
  useEffect(() => { const el = scroller.current; if (el) el.scrollLeft = el.scrollWidth }, [rows.length])
  const short = (v) => { const a = Math.abs(v); const s = a >= 1e7 ? `${+(a / 1e7).toFixed(1)}Cr` : a >= 1e5 ? `${+(a / 1e5).toFixed(1)}L` : a >= 1e3 ? `${+(a / 1e3).toFixed(1)}k` : `${Math.round(a)}`; return `${v < 0 ? '−' : ''}${s}` }
  return (
    <div className="fin-chart-scroll" ref={scroller}>
      <div className="fin-chart">
        <div className="fin-y" aria-hidden="true">{ticks.map((t, i) => <span key={i} style={{ top: `${y(t)}%` }}>{short(t)}</span>)}</div>
        <div className="fin-plot">
          {ticks.map((t, i) => <i key={i} className={`fin-grid-line ${t === 0 ? 'zero' : ''}`} style={{ top: `${y(t)}%` }} />)}
          <div className="fin-cols">
            {rows.map((r) => (
              <button key={r.key} className={`fin-col ${r.key === active ? 'on' : ''}`} onClick={() => onPick(r.key)}
                title={`${monthName(r.key, { month: 'long', year: 'numeric' })}\nRevenue ${money(r.revenue, cur, { whole: true })}\nExpenses ${money(r.expenses, cur, { whole: true })}\nProfit ${money(r.profit, cur, { whole: true })}`}
                aria-label={`${monthName(r.key, { month: 'long', year: 'numeric' })}: revenue ${money(r.revenue, cur, { whole: true })}, expenses ${money(r.expenses, cur, { whole: true })}, profit ${money(r.profit, cur, { whole: true })}`}>
                <span className="fin-b rev" style={{ top: `${y(r.revenue)}%`, bottom: `${100 - zero}%` }} />
                <span className="fin-b exp" style={{ top: `${y(r.expenses)}%`, bottom: `${100 - zero}%` }} />
              </button>
            ))}
          </div>
          <svg className="fin-line" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            <path d={pts.map(([x, yy], i) => `${i ? 'L' : 'M'}${x.toFixed(2)},${yy.toFixed(2)}`).join(' ')} vectorEffect="non-scaling-stroke" />
          </svg>
          <div className="fin-dots" aria-hidden="true">{pts.map(([x, yy], i) => <span key={i} className={rows[i].profit < 0 ? 'neg' : ''} style={{ left: `${x}%`, top: `${yy}%` }} />)}</div>
        </div>
        <div className="fin-x" aria-hidden="true">{rows.map((r) => <em key={r.key} className={r.key === active ? 'on' : ''}>{monthName(r.key)}</em>)}</div>
      </div>
    </div>
  )
}

function ExpenseModal({ expense, currency, month, onClose }) {
  const { dispatch } = useStore()
  const today = isoDay()
  const start = expense.spentOn || (month === today.slice(0, 7) ? today : `${month}-01`)
  const [e, setE] = useState({
    name: '', category: 'salaries', amount: '', currency, recurring: false, notes: '', ...expense,
    spentOn: start, endsOn: expense.endsOn || null,
  })
  const [busy, setBusy] = useState(false)
  const set = (p) => setE((x) => ({ ...x, ...p }))
  const valid = e.name.trim() && Number(e.amount) > 0 && e.spentOn && (!e.recurring || !e.endsOn || monthOf(e.endsOn) >= monthOf(e.spentOn))
  const save = async (ev) => {
    ev?.preventDefault()
    if (!valid || busy) return
    setBusy(true)
    const out = { ...e, amount: Number(e.amount), spentOn: e.recurring ? `${monthOf(e.spentOn)}-01` : e.spentOn, endsOn: e.recurring && e.endsOn ? lastDayOf(monthOf(e.endsOn)) : null }
    const ok = await dispatch({ type: 'saveExpense', expense: out })
    setBusy(false)
    if (ok) onClose()
  }
  const pickCat = (k) => set({ category: k, recurring: e.id ? e.recurring : k === 'salaries' || k === 'subscriptions' || k === 'office' })
  return (
    <Modal title={expense.id ? 'Edit expense' : 'Add expense'} onClose={onClose}
      footer={<><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn blue" onClick={save} disabled={busy || !valid}>{busy ? 'Saving…' : 'Save expense'}</button></>}>
      <form onSubmit={save} style={{ display: 'contents' }}>
        <div className="field">
          <label>Category</label>
          <div className="fin-cat-pick">
            {EXPENSE_CATEGORIES.map((c) => <button type="button" key={c.key} className={`${e.category === c.key ? 'on' : ''}`} onClick={() => pickCat(c.key)}><i className={`fin-dot c-${c.key}`} />{c.label}</button>)}
          </div>
        </div>
        <div className="grid2">
          <div className="field"><label>Name</label><input className="input" autoFocus={CAN_AUTOFOCUS} maxLength={200} value={e.name} onChange={(x) => set({ name: x.target.value })} placeholder={{ salaries: 'e.g. Designer salary', subscriptions: 'e.g. Figma, Notion', marketing: 'e.g. Instagram ads', office: 'e.g. Office rent', freelancers: 'e.g. Video editor', other: 'What was it for?' }[e.category]} /></div>
          <div className="field"><label>Amount{e.recurring ? ' per month' : ''}</label>
            <div className="fin-amt">
              <select className="select" value={e.currency} onChange={(x) => set({ currency: x.target.value })} aria-label="Currency">{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select>
              <input className="input" type="number" min="0" step="any" inputMode="decimal" value={e.amount} onChange={(x) => set({ amount: x.target.value })} placeholder="0" />
            </div>
          </div>
        </div>
        <label className="fin-check"><input type="checkbox" checked={e.recurring} onChange={(x) => set({ recurring: x.target.checked })} /><span><b>Repeats every month</b><small>Salaries, subscriptions, rent: counted in each month until it ends.</small></span></label>
        {e.recurring ? (
          <div className="grid2">
            <div className="field"><label>Starts</label><input className="input" type="month" value={monthOf(e.spentOn)} onChange={(x) => x.target.value && set({ spentOn: `${x.target.value}-01` })} /></div>
            <div className="field"><label>Ends <span className="muted">(optional)</span></label><input className="input" type="month" value={e.endsOn ? monthOf(e.endsOn) : ''} min={monthOf(e.spentOn)} onChange={(x) => set({ endsOn: x.target.value ? `${x.target.value}-01` : null })} /></div>
          </div>
        ) : (
          <div className="field"><label>Date</label><input className="input" type="date" value={e.spentOn} onChange={(x) => x.target.value && set({ spentOn: x.target.value })} /></div>
        )}
        <div className="field"><label>Note <span className="muted">(optional)</span></label><input className="input" maxLength={2000} value={e.notes} onChange={(x) => set({ notes: x.target.value })} /></div>
        <button type="submit" hidden />
      </form>
    </Modal>
  )
}
