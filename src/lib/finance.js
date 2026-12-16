/* Finance tracker maths (0023_expenses.sql).
 *
 * Revenue for a month = paid invoices whose paid date falls in that month, counted without tax
 * (total - tax: GST collected isn't income). MRR is that month's revenue.
 * Expenses for a month = one-off expenses dated in that month + recurring expenses running that month.
 * Profit = revenue - expenses. Only one currency is counted (the business profile's). */

import { isoDay } from './invoice.js'

export const EXPENSE_CATEGORIES = [
  { key: 'salaries', label: 'Salaries' },
  { key: 'subscriptions', label: 'Subscriptions' },
  { key: 'marketing', label: 'Marketing' },
  { key: 'office', label: 'Office & rent' },
  { key: 'freelancers', label: 'Freelancers' },
  { key: 'other', label: 'Other' },
]
export const CATEGORY_LABEL = Object.fromEntries(EXPENSE_CATEGORIES.map((c) => [c.key, c.label]))

/** 'YYYY-MM' of a YYYY-MM-DD string. */
export const monthOf = (iso) => (iso ? iso.slice(0, 7) : '')

/** The n months ending with `last` ('YYYY-MM'), oldest first. */
export function lastMonths(last, n = 12) {
  const [y, m] = last.split('-').map(Number)
  return Array.from({ length: n }, (_, k) => {
    const d = new Date(y, m - 1 - (n - 1 - k), 1)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
  })
}

export const monthName = (key, opts = { month: 'short' }) => new Date(`${key}-01T00:00:00`).toLocaleDateString('en-IN', opts)

/** Does this expense count in month `key`? */
export function countsIn(e, key) {
  const start = monthOf(e.spentOn)
  if (!e.recurring) return start === key
  return key >= start && (!e.endsOn || key <= monthOf(e.endsOn))
}

/** Revenue (without tax) from an invoice. */
export const revenueOf = (inv) => Math.max(0, (Number(inv.total) || 0) - (Number(inv.tax) || 0))

/** Monthly figures for the given months. */
export function monthly(months, invoices, expenses, currency) {
  const paid = invoices.filter((i) => i.status === 'paid' && i.paidAt && i.currency === currency)
  const exp = expenses.filter((e) => e.currency === currency)
  return months.map((key) => {
    const revenue = paid.filter((i) => isoDay(i.paidAt).startsWith(key)).reduce((n, i) => n + revenueOf(i), 0)
    const byCat = {}
    let spent = 0
    exp.forEach((e) => {
      if (!countsIn(e, key)) return
      spent += e.amount
      byCat[e.category] = (byCat[e.category] || 0) + e.amount
    })
    const r = Math.round(revenue * 100) / 100
    const x = Math.round(spent * 100) / 100
    return { key, revenue: r, expenses: x, profit: Math.round((r - x) * 100) / 100, byCat }
  })
}

/** % change from a to b, or null when there's nothing to compare with. */
export const change = (a, b) => (a ? ((b - a) / Math.abs(a)) * 100 : null)
