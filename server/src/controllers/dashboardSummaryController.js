const db = require('../config/db');
const ApiError = require('../utils/ApiError');
const asyncHandler = require('../utils/asyncHandler');

const num = (v) => Number(v) || 0;
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));

// Ledger balance of an account AND all its sub-accounts, as at a date, from posted (non-reversed) journals.
async function ledgerBalance(companyId, accountIds, asOf, debitNormal) {
  if (!accountIds.length) return null;
  const { rows } = await db.query(
    `WITH RECURSIVE tree AS (
       SELECT id FROM chart_of_accounts WHERE company_id = $1 AND id = ANY($2::uuid[])
       UNION
       SELECT c.id FROM chart_of_accounts c JOIN tree t ON c.parent_account_id = t.id WHERE c.company_id = $1
     )
     SELECT COALESCE(SUM(jel.debit), 0) AS debit, COALESCE(SUM(jel.credit), 0) AS credit
     FROM journal_entry_lines jel
     JOIN journal_entries je ON je.id = jel.journal_entry_id
     WHERE je.company_id = $1 AND je.status != 'reversed' AND je.entry_date <= $3
       AND jel.account_id IN (SELECT id FROM tree)`,
    [companyId, accountIds, asOf]
  );
  const d = num(rows[0].debit);
  const c = num(rows[0].credit);
  return debitNormal ? d - c : c - d;
}

// GET /dashboard/summary?from=YYYY-MM-DD&to=YYYY-MM-DD
// One call for the dashboard's headline numbers. Balances come from the general ledger (so they match
// the Ledger, Trial Balance and Statements exactly); activity is what happened between from and to.
// Each section is only returned if the user is allowed to see it.
const summary = asyncHandler(async (req, res) => {
  const today = new Date().toISOString().slice(0, 10);
  const from = isDate(req.query.from) ? req.query.from : today;
  const to = isDate(req.query.to) ? req.query.to : today;
  if (from > to) throw new ApiError(400, 'from must not be after to');
  const companyId = req.user.companyId;
  const perms = req.user.permissions || [];
  const can = (...codes) => codes.some((c) => perms.includes(c));
  const out = { from, to, asOf: to, balances: null, activity: {}, attention: {}, links: {} };

  if (can('accounting.ledger.view', 'accounting.banking.manage')) {
    const maps = await db.query(
      `SELECT mapping_key, account_id FROM gl_account_mappings WHERE company_id = $1 AND mapping_key IN ('accounts_receivable', 'accounts_payable')`,
      [companyId]
    );
    const mapped = (k) => maps.rows.find((m) => m.mapping_key === k)?.account_id || null;
    const bankAccts = await db.query('SELECT account_id FROM bank_accounts WHERE company_id = $1 AND is_active', [companyId]);
    const arId = mapped('accounts_receivable');
    const apId = mapped('accounts_payable');
    out.balances = {
      bank: await ledgerBalance(companyId, [...new Set(bankAccts.rows.map((b) => b.account_id))], to, true),
      receivables: await ledgerBalance(companyId, arId ? [arId] : [], to, true),
      payables: await ledgerBalance(companyId, apId ? [apId] : [], to, false),
    };
    out.links = { receivablesAccountId: arId, payablesAccountId: apId };

    // Expenses in the period: debits less credits on expense-type accounts.
    const exp = await db.query(
      `SELECT COALESCE(SUM(jel.debit - jel.credit), 0) AS total
       FROM journal_entry_lines jel
       JOIN journal_entries je ON je.id = jel.journal_entry_id
       JOIN chart_of_accounts a ON a.id = jel.account_id
       WHERE je.company_id = $1 AND je.status != 'reversed' AND a.account_type = 'expense'
         AND je.entry_date BETWEEN $2 AND $3`,
      [companyId, from, to]
    );
    out.activity.expenses = num(exp.rows[0].total);
  }

  if (can('sales.invoices.manage', 'sales.reports.view')) {
    const inv = await db.query(
      `SELECT COUNT(*)::int AS n, COALESCE(SUM(total_amount), 0) AS total FROM sales_invoices
       WHERE company_id = $1 AND status NOT IN ('draft', 'void') AND invoice_date BETWEEN $2 AND $3`,
      [companyId, from, to]
    );
    out.activity.sales = { count: inv.rows[0].n, total: num(inv.rows[0].total) };
    const od = await db.query(
      `SELECT COUNT(*)::int AS n, COALESCE(SUM(total_amount - amount_paid - amount_credited), 0) AS total FROM sales_invoices
       WHERE company_id = $1 AND status NOT IN ('draft', 'void', 'paid') AND due_date < $2 AND (total_amount - amount_paid - amount_credited) > 0.005`,
      [companyId, today]
    );
    out.attention.overdueInvoices = { count: od.rows[0].n, total: num(od.rows[0].total) };
  }
  if (can('sales.payments.manage', 'sales.reports.view')) {
    const r = await db.query(
      `SELECT COUNT(*)::int AS n, COALESCE(SUM(amount), 0) AS total FROM customer_payments
       WHERE company_id = $1 AND payment_date BETWEEN $2 AND $3`,
      [companyId, from, to]
    );
    out.activity.receipts = { count: r.rows[0].n, total: num(r.rows[0].total) };
  }
  if (can('procurement.invoices.manage', 'procurement.reports.view')) {
    const p = await db.query(
      `SELECT COUNT(*)::int AS n, COALESCE(SUM(total_amount), 0) AS total FROM purchase_invoices
       WHERE company_id = $1 AND status NOT IN ('draft', 'void') AND invoice_date BETWEEN $2 AND $3`,
      [companyId, from, to]
    );
    out.activity.purchases = { count: p.rows[0].n, total: num(p.rows[0].total) };
    const due = await db.query(
      `SELECT COUNT(*)::int AS n, COALESCE(SUM(total_amount - amount_paid - amount_credited), 0) AS total FROM purchase_invoices
       WHERE company_id = $1 AND status NOT IN ('draft', 'void', 'paid') AND due_date <= ($2::date + 7) AND (total_amount - amount_paid - amount_credited) > 0.005`,
      [companyId, today]
    );
    out.attention.billsDue = { count: due.rows[0].n, total: num(due.rows[0].total) };
  }
  if (can('procurement.payments.manage', 'procurement.reports.view')) {
    const s = await db.query(
      `SELECT COUNT(*)::int AS n, COALESCE(SUM(amount), 0) AS total FROM supplier_payments
       WHERE company_id = $1 AND payment_date BETWEEN $2 AND $3`,
      [companyId, from, to]
    );
    out.activity.payments = { count: s.rows[0].n, total: num(s.rows[0].total) };
  }

  res.json(out);
});

module.exports = { summary };
