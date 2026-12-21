const db = require('../config/db');
const asyncHandler = require('../utils/asyncHandler');

const num = (v) => Number(v) || 0;
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
const addYears = (s, n) => { const d = new Date(`${s}T00:00:00Z`); d.setUTCFullYear(d.getUTCFullYear() + n); return d.toISOString().slice(0, 10); };
const pct = (cur, prev) => (prev > 0 ? Math.round(((cur - prev) / prev) * 1000) / 10 : null);

// Ledger result (revenue, cost of goods, expenses) for a date range, from posted non-reversed journals.
async function ledgerResult(companyId, from, to) {
  const { rows } = await db.query(
    `SELECT COALESCE(SUM(CASE WHEN a.account_type = 'revenue' THEN jel.credit - jel.debit END), 0) AS revenue,
            COALESCE(SUM(CASE WHEN a.account_type = 'expense' AND a.account_subtype = 'cogs' THEN jel.debit - jel.credit END), 0) AS cogs,
            COALESCE(SUM(CASE WHEN a.account_type = 'expense' THEN jel.debit - jel.credit END), 0) AS expenses
     FROM journal_entry_lines jel
     JOIN journal_entries je ON je.id = jel.journal_entry_id
     JOIN chart_of_accounts a ON a.id = jel.account_id
     WHERE je.company_id = $1 AND je.status != 'reversed' AND je.entry_date BETWEEN $2 AND $3`,
    [companyId, from, to]
  );
  const r = rows[0];
  return { revenue: num(r.revenue), grossProfit: num(r.revenue) - num(r.cogs), netProfit: num(r.revenue) - num(r.expenses) };
}

async function invoiceTotals(companyId, from, to, can) {
  const out = { sales: null, purchases: null };
  if (can.sales) {
    const r = await db.query(
      `SELECT COALESCE(SUM(total_amount), 0) AS t FROM sales_invoices WHERE company_id = $1 AND status NOT IN ('draft','void') AND invoice_date BETWEEN $2 AND $3`,
      [companyId, from, to]);
    out.sales = num(r.rows[0].t);
  }
  if (can.purchases) {
    const r = await db.query(
      `SELECT COALESCE(SUM(total_amount), 0) AS t FROM purchase_invoices WHERE company_id = $1 AND status NOT IN ('draft','void') AND invoice_date BETWEEN $2 AND $3`,
      [companyId, from, to]);
    out.purchases = num(r.rows[0].t);
  }
  return out;
}

// GET /dashboard/executive?from&to&months=1|3|6|12
// Everything the Executive Dashboard needs in one call. Sections the caller may not see come back null.
const executive = asyncHandler(async (req, res) => {
  const companyId = req.user.companyId;
  const perms = req.user.permissions || [];
  const has = (...c) => c.some((x) => perms.includes(x));
  const can = {
    sales: has('sales.invoices.manage', 'sales.reports.view'),
    purchases: has('procurement.invoices.manage', 'procurement.reports.view'),
    finance: has('accounting.ledger.view', 'accounting.reports.view', 'accounting.banking.manage'),
    inventory: has('inventory.reports.view', 'inventory.products.manage', 'inventory.stock.view'),
  };
  const today = new Date().toISOString().slice(0, 10);
  const from = isDate(req.query.from) ? req.query.from : `${today.slice(0, 4)}-01-01`;
  const to = isDate(req.query.to) ? req.query.to : today;
  const months = [1, 3, 6, 12].includes(Number(req.query.months)) ? Number(req.query.months) : 12;
  const out = { from, to, months, kpis: null, trend: null, topCustomers: null, inventory: null, summary: null };

  // ---- KPI cards, with the same range one year earlier for "vs last year"
  const cur = await invoiceTotals(companyId, from, to, can);
  const prevFrom = addYears(from, -1); const prevTo = addYears(to, -1);
  const prev = await invoiceTotals(companyId, prevFrom, prevTo, can);
  const led = can.finance ? await ledgerResult(companyId, from, to) : null;
  const ledPrev = can.finance ? await ledgerResult(companyId, prevFrom, prevTo) : null;
  out.kpis = {
    sales: can.sales ? { value: cur.sales, change: pct(cur.sales, prev.sales) } : null,
    purchases: can.purchases ? { value: cur.purchases, change: pct(cur.purchases, prev.purchases) } : null,
    grossProfit: led ? { value: led.grossProfit, change: pct(led.grossProfit, ledPrev.grossProfit) } : null,
    netProfit: led ? { value: led.netProfit, change: pct(led.netProfit, ledPrev.netProfit) } : null,
  };

  // ---- Trend: monthly buckets ending this month (or the last 30 days when months = 1)
  if (can.sales || can.purchases || can.finance) {
    const daily = months === 1;
    const step = daily ? '1 day' : '1 month';
    const unit = daily ? 'day' : 'month';
    const start = daily ? `($1::date - 29)` : `(date_trunc('month', $1::date) - interval '${months - 1} months')::date`;
    const { rows } = await db.query(
      `WITH b AS (SELECT gs::date AS s, (gs + interval '${step}' - interval '1 day')::date AS e
                  FROM generate_series(${start}, $1::date, interval '${step}') gs)
       SELECT to_char(b.s, 'YYYY-MM-DD') AS s,
         ${can.sales ? `(SELECT COALESCE(SUM(total_amount),0) FROM sales_invoices WHERE company_id=$2 AND status NOT IN ('draft','void') AND invoice_date BETWEEN b.s AND b.e)` : '0'} AS sales,
         ${can.purchases ? `(SELECT COALESCE(SUM(total_amount),0) FROM purchase_invoices WHERE company_id=$2 AND status NOT IN ('draft','void') AND invoice_date BETWEEN b.s AND b.e)` : '0'} AS purchases,
         ${can.finance ? `(SELECT COALESCE(SUM(CASE WHEN a.account_type='revenue' THEN jel.credit-jel.debit WHEN a.account_type='expense' THEN jel.credit-jel.debit END),0)
            FROM journal_entry_lines jel JOIN journal_entries je ON je.id=jel.journal_entry_id JOIN chart_of_accounts a ON a.id=jel.account_id
            WHERE je.company_id=$2 AND je.status!='reversed' AND je.entry_date BETWEEN b.s AND b.e AND a.account_type IN ('revenue','expense'))` : '0'} AS profit
       FROM b ORDER BY b.s`,
      [today, companyId]
    );
    out.trend = rows.map((r) => {
      const d = new Date(`${r.s}T00:00:00Z`);
      return {
        key: d.toISOString().slice(0, 10),
        label: daily ? d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }) : d.toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' }),
        unit, sales: num(r.sales), purchases: num(r.purchases), profit: num(r.profit),
      };
    });
  }

  // ---- Top customers in the range
  if (can.sales) {
    const { rows } = await db.query(
      `SELECT c.id, c.name, SUM(i.total_amount) AS total
       FROM sales_invoices i JOIN customers c ON c.id = i.customer_id
       WHERE i.company_id = $1 AND i.status NOT IN ('draft','void') AND i.invoice_date BETWEEN $2 AND $3
       GROUP BY c.id, c.name ORDER BY total DESC LIMIT 5`,
      [companyId, from, to]);
    const grand = cur.sales || 0;
    out.topCustomers = rows.map((r) => ({ id: r.id, name: r.name, total: num(r.total), share: grand > 0 ? Math.round((num(r.total) / grand) * 1000) / 10 : 0 }));
  }

  // ---- Inventory status (active products vs stock on hand and reorder level)
  if (can.inventory) {
    const { rows } = await db.query(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE s.qty <= 0)::int AS out_of_stock,
              COUNT(*) FILTER (WHERE s.qty > 0 AND s.qty <= p.reorder_level AND p.reorder_level > 0)::int AS low
       FROM products p
       LEFT JOIN LATERAL (SELECT COALESCE(SUM(quantity), 0) AS qty FROM stock_levels WHERE product_id = p.id) s ON TRUE
       WHERE p.company_id = $1 AND p.is_active`,
      [companyId]);
    const r = rows[0];
    const healthy = r.total - r.out_of_stock - r.low;
    out.inventory = { total: r.total, lowStock: r.low, outOfStock: r.out_of_stock, healthyPct: r.total > 0 ? Math.round((healthy / r.total) * 100) : null };
  }

  // ---- Financial summary: how the period's money splits
  if (cur.sales !== null || led) {
    out.summary = { sales: cur.sales, purchases: cur.purchases, netProfit: led ? led.netProfit : null };
  }
  res.json(out);
});

module.exports = { executive };
