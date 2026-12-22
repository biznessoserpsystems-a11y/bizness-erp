const db = require('../config/db');
const asyncHandler = require('../utils/asyncHandler');
const ApiError = require('../utils/ApiError');
const { accountBalancesAsOf, movementBetween, currentFinancialYearStart } = require('./financialStatementController');
const { cashFlowStatement, changesInEquity } = require('./ifrsAdditionalStatementsController');
const { buildPackDocx } = require('../services/managementPackDocx');

// ---------- date helpers ----------
const iso = (d) => d.toISOString().slice(0, 10);
function shiftYear(s, n = -1) { const d = new Date(`${s}T00:00:00Z`); d.setUTCFullYear(d.getUTCFullYear() + n); return iso(d); }
function dayBefore(s) { const d = new Date(`${s}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - 1); return iso(d); }
function daysBetween(a, b) { return Math.round((new Date(`${b}T00:00:00Z`) - new Date(`${a}T00:00:00Z`)) / 86400000) + 1; }
const n2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const div = (a, b) => (b && Math.abs(b) > 0.0001 ? a / b : null);

// Run an existing statement handler in-process and capture the JSON it would return, so the pack can never disagree with the statement pages.
function capture(handler, companyId, from, to) {
  return new Promise((resolve, reject) => {
    const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { resolve(b); }, end() { resolve(null); } };
    handler({ user: { companyId }, query: { from, to }, params: {}, body: {} }, res, reject);
  });
}

// ---------- income statement ----------
const NAME = {
  staff: /salar|wage|payroll|staff|bonus|ssnit|pension|allowance/i,
  premises: /rent|utilit|electric|water|premises|cleaning|security|repair|maintenance/i,
  marketing: /market|advert|promot/i,
  da: /depreciat|amortis|amortiz/i,
};

async function incomeLines(companyId, from, to) {
  const [rev, exp] = await Promise.all([movementBetween(companyId, from, to, ['revenue']), movementBetween(companyId, from, to, ['expense'])]);
  const L = { revenue: 0, cogs: 0, otherIncome: 0, staff: 0, premises: 0, admin: 0, marketing: 0, da: 0, finance: 0, tax: 0 };
  for (const a of rev) { if (a.account_subtype === 'other_revenue') L.otherIncome += a.balance; else L.revenue += a.balance; }
  for (const a of exp) {
    const b = a.balance;
    if (a.account_subtype === 'cogs') L.cogs += b;
    else if (a.account_subtype === 'finance_cost') L.finance += b;
    else if (a.account_subtype === 'tax_expense') L.tax += b;
    else if (NAME.da.test(a.account_name)) L.da += b;
    else if (NAME.staff.test(a.account_name)) L.staff += b;
    else if (NAME.premises.test(a.account_name)) L.premises += b;
    else if (NAME.marketing.test(a.account_name)) L.marketing += b;
    else L.admin += b;
  }
  return derive(L);
}
function derive(L) {
  const grossProfit = L.revenue - L.cogs;
  const ebitda = grossProfit + L.otherIncome - L.staff - L.premises - L.admin - L.marketing;
  const ebit = ebitda - L.da;
  const pbt = ebit - L.finance;
  const netProfit = pbt - L.tax;
  return { ...L, grossProfit, ebitda, ebit, pbt, netProfit };
}

// Budget for the same lines, from budget_lines whose fiscal period lies inside the range. Approved budgets win over drafts.
async function budgetLines(companyId, from, to) {
  const { rows } = await db.query(
    `SELECT coa.account_name, coa.account_type, coa.account_subtype, SUM(bl.budgeted_amount) AS amt
     FROM budget_lines bl
     JOIN budgets b ON b.id = bl.budget_id
     JOIN fiscal_periods fp ON fp.id = bl.fiscal_period_id
     JOIN chart_of_accounts coa ON coa.id = bl.account_id
     WHERE b.company_id = $1 AND fp.start_date >= $2 AND fp.end_date <= $3
       AND (b.status = 'approved' OR NOT EXISTS (SELECT 1 FROM budgets x WHERE x.company_id = b.company_id AND x.financial_year_id = b.financial_year_id AND x.status = 'approved'))
     GROUP BY coa.account_name, coa.account_type, coa.account_subtype`, [companyId, from, to]);
  if (!rows.length) return null;
  const L = { revenue: 0, cogs: 0, otherIncome: 0, staff: 0, premises: 0, admin: 0, marketing: 0, da: 0, finance: 0, tax: 0 };
  for (const r of rows) {
    const b = Number(r.amt);
    if (r.account_type === 'revenue') { if (r.account_subtype === 'other_revenue') L.otherIncome += b; else L.revenue += b; }
    else if (r.account_type === 'expense') {
      if (r.account_subtype === 'cogs') L.cogs += b;
      else if (r.account_subtype === 'finance_cost') L.finance += b;
      else if (r.account_subtype === 'tax_expense') L.tax += b;
      else if (NAME.da.test(r.account_name)) L.da += b;
      else if (NAME.staff.test(r.account_name)) L.staff += b;
      else if (NAME.premises.test(r.account_name)) L.premises += b;
      else if (NAME.marketing.test(r.account_name)) L.marketing += b;
      else L.admin += b;
    }
  }
  return derive(L);
}

const INCOME_ROWS = [
  ['revenue', 'Revenue', 'income'], ['cogs', 'Cost of sales', 'cost'], ['grossProfit', 'Gross profit', 'income', true],
  ['otherIncome', 'Other income', 'income'], ['staff', 'Staff costs', 'cost'], ['premises', 'Premises costs', 'cost'],
  ['admin', 'Administration', 'cost'], ['marketing', 'Marketing', 'cost'], ['ebitda', 'EBITDA', 'income', true],
  ['da', 'Depreciation and amortisation', 'cost'], ['ebit', 'Operating profit (EBIT)', 'income', true],
  ['finance', 'Finance costs', 'cost'], ['pbt', 'Profit before tax', 'income', true], ['tax', 'Tax', 'cost'], ['netProfit', 'Net profit', 'income', true],
];
// Favourable variance is positive for income and for costs (template guidance): income = actual - budget, cost = budget - actual.
function incomeStatement(cur, bud, ytd, ytdBud, priorYtd) {
  return INCOME_ROWS.map(([key, label, kind, bold]) => {
    const periodBudget = bud ? bud[key] : null;
    return {
      key, label, bold: !!bold, kind,
      periodActual: n2(cur[key]), periodBudget: periodBudget === null ? null : n2(periodBudget),
      variance: periodBudget === null ? null : n2(kind === 'income' ? cur[key] - periodBudget : periodBudget - cur[key]),
      ytdActual: n2(ytd[key]), ytdBudget: ytdBud ? n2(ytdBud[key]) : null, priorYtd: n2(priorYtd[key]),
    };
  });
}

// ---------- financial position ----------
const isCash = (a, cashIds) => cashIds.has(a.id);
async function position(companyId, asOf, fyStart, fyStatus, cashIds) {
  const [assets, liabs, equity] = await Promise.all([
    accountBalancesAsOf(companyId, asOf, ['asset']), accountBalancesAsOf(companyId, asOf, ['liability']), accountBalancesAsOf(companyId, asOf, ['equity']),
  ]);
  const sum = (rows) => rows.reduce((s, a) => s + a.balance, 0);
  const ppe = sum(assets.filter((a) => a.account_subtype === 'fixed_asset'));
  const cur = assets.filter((a) => a.account_subtype !== 'fixed_asset');
  const cash = sum(cur.filter((a) => isCash(a, cashIds)));
  const rest = cur.filter((a) => !isCash(a, cashIds));
  const inventory = sum(rest.filter((a) => /inventor|stock/i.test(a.account_name)));
  const receivables = sum(rest.filter((a) => /receivable|debtor/i.test(a.account_name)));
  const otherCurrent = sum(rest) - inventory - receivables;
  const totalAssets = sum(assets);

  const longTerm = liabs.filter((l) => l.account_subtype === 'long_term_liability');
  const shortTerm = liabs.filter((l) => l.account_subtype !== 'long_term_liability');
  const taxPayable = sum(shortTerm.filter((l) => /tax|vat|paye|withholding|nhil|getfund/i.test(l.account_name)));
  const shortBorrow = sum(shortTerm.filter((l) => /loan|overdraft|borrow/i.test(l.account_name)));
  const payables = sum(shortTerm) - taxPayable - shortBorrow;
  const longBorrow = sum(longTerm.filter((l) => /loan|borrow|mortgage|finance lease/i.test(l.account_name)));
  const otherNonCurrentLiab = sum(longTerm) - longBorrow;
  const totalLiabilities = sum(liabs);

  let unappropriated = 0;
  if (fyStart && fyStatus !== 'closed' && fyStart <= asOf) {
    const l = await incomeLines(companyId, fyStart, asOf);
    unappropriated = l.netProfit;
  }
  const shareCapital = sum(equity.filter((a) => /capital|share/i.test(a.account_name) && !/premium/i.test(a.account_name)));
  const retained = sum(equity.filter((a) => /retained/i.test(a.account_name))) + unappropriated;
  const otherReserves = sum(equity) - shareCapital - sum(equity.filter((a) => /retained/i.test(a.account_name)));
  const totalEquity = shareCapital + retained + otherReserves;
  return {
    asOf, ppe, otherNonCurrent: 0, inventory, receivables, otherCurrent, cash, totalAssets,
    payables, shortBorrow, taxPayable, longBorrow, otherNonCurrentLiab, totalLiabilities,
    netAssets: totalAssets - totalLiabilities, shareCapital, retained, otherReserves, totalEquity,
    currentAssets: totalAssets - ppe, currentLiabilities: sum(shortTerm),
  };
}

// ---------- ageing ----------
function bucketise(rows) {
  const b = { notDue: 0, d1_30: 0, d31_60: 0, d61_90: 0, over90: 0, total: 0, largest: 0, largestName: null };
  for (const r of rows) {
    const bal = Number(r.balance), d = Number(r.days_overdue);
    if (d <= 0) b.notDue += bal; else if (d <= 30) b.d1_30 += bal; else if (d <= 60) b.d31_60 += bal; else if (d <= 90) b.d61_90 += bal; else b.over90 += bal;
    b.total += bal;
    if (d > 0 && bal > b.largest) { b.largest = bal; b.largestName = r.party; }
  }
  for (const k of Object.keys(b)) if (typeof b[k] === 'number') b[k] = n2(b[k]);
  return b;
}
async function ageing(companyId, asOf) {
  const [ar, ap] = await Promise.all([
    db.query(`SELECT c.name AS party, (si.total_amount - si.amount_paid - si.amount_credited) AS balance, GREATEST(0, $2::date - COALESCE(si.due_date, si.invoice_date)) AS days_overdue
              FROM sales_invoices si JOIN customers c ON c.id = si.customer_id
              WHERE si.company_id = $1 AND si.status NOT IN ('paid','void','draft') AND si.invoice_date <= $2 AND (si.total_amount - si.amount_paid - si.amount_credited) > 0.01`, [companyId, asOf]),
    db.query(`SELECT s.name AS party, (pi.total_amount - pi.amount_paid - pi.amount_credited) AS balance, GREATEST(0, $2::date - COALESCE(pi.due_date, pi.invoice_date)) AS days_overdue
              FROM purchase_invoices pi JOIN suppliers s ON s.id = pi.supplier_id
              WHERE pi.company_id = $1 AND pi.status NOT IN ('paid','void','draft') AND pi.invoice_date <= $2 AND (pi.total_amount - pi.amount_paid - pi.amount_credited) > 0.01`, [companyId, asOf]),
  ]);
  return { receivables: bucketise(ar.rows), payables: bucketise(ap.rows) };
}
async function flows(companyId, from, to) {
  const [s, p] = await Promise.all([
    db.query(`SELECT COALESCE(SUM(total_amount),0) AS t FROM sales_invoices WHERE company_id = $1 AND status NOT IN ('void','draft') AND invoice_date BETWEEN $2 AND $3`, [companyId, from, to]),
    db.query(`SELECT COALESCE(SUM(total_amount),0) AS t FROM purchase_invoices WHERE company_id = $1 AND status NOT IN ('void','draft') AND invoice_date BETWEEN $2 AND $3`, [companyId, from, to]),
  ]);
  return { creditSales: Number(s.rows[0].t), purchases: Number(p.rows[0].t) };
}

// ---------- cash flow ----------
// Presents the ledger cash flow (indirect, starting from net profit) in the template's row order. The numbers still tie to the ledger:
// profit before tax + finance costs added back + working capital - tax = the statement's operating cash flow plus finance costs, and
// the same finance costs come back out as interest paid under financing, so the net change in cash is unchanged.
function cashFlowColumn(cf, L) {
  const wc = cf.operating.totalWorkingCapitalChange;
  const netOperating = L.pbt + cf.operating.depreciation + L.finance + wc - L.tax;
  const loanIn = Math.max(cf.financing.netLoanChange, 0), loanOut = Math.min(cf.financing.netLoanChange, 0);
  const sharesIn = Math.max(cf.financing.netEquityContribution, 0), divOut = Math.min(cf.financing.netEquityContribution, 0);
  const netFinancing = loanIn + loanOut - L.finance + sharesIn + divOut;
  return {
    pbt: n2(L.pbt), da: n2(cf.operating.depreciation), financeCosts: n2(L.finance), workingCapital: n2(wc), taxPaid: n2(-L.tax),
    netOperating: n2(netOperating),
    capex: n2(-cf.investing.capex), disposals: n2(cf.investing.disposalProceeds), netInvesting: n2(cf.investing.netCashFromInvesting),
    loans: n2(loanIn), principalRepaid: n2(loanOut), interestPaid: n2(-L.finance), shares: n2(sharesIn), dividends: n2(divOut),
    netFinancing: n2(netFinancing), netChange: n2(cf.netChangeInCash), opening: n2(cf.openingCash), closing: n2(cf.closingCash),
    reconciled: cf.isReconciled,
  };
}

// ---------- manual input defaults ----------
const DEFAULT_RISKS = [
  { risk: 'Customer concentration' }, { risk: 'Interest or exchange rates' }, { risk: 'Cost inflation' }, { risk: 'Liquidity' },
].map((r) => ({ ...r, likelihood: '', impact: '', mitigation: '', owner: '' }));

function defaultManual() {
  return {
    cover: { companyName: '', registrationNo: '', currencyNote: 'GHS', presentedTo: 'Shareholders and lenders', preparedBy: '', reviewedBy: '', status: 'Unaudited and confidential' },
    ceo: { drivers: '', priorities: '', shareholderAsk: '', bankAsk: 'note the report', loanRepayments: 'paid on time', name: '' },
    varianceNotes: {},
    shares: { sharesInIssue: '', weightedShares: '', dividendsDeclared: '', dividendNote: '' },
    borrowings: [], repaymentNote: '', principalRepaid: '',
    covenants: { dscr: '', interestCover: '', leverage: '', currentRatio: '' },
    provisionDoubtful: '', collectionAction: '',
    forecast: { quarters: [0, 1, 2, 3].map(() => ({ revenue: '', ebitda: '', otherCash: '', debtService: '' })), downsidePct: 15, lowestCash: '', assumptions: '' },
    risks: DEFAULT_RISKS,
    basis: { framework: 'IFRS for SMEs', estimates: 'depreciation, doubtful debts, inventory provisions and tax' },
    signatories: [{ role: 'Director', name: '' }, { role: 'Director', name: '' }, { role: 'Chief Financial Officer', name: '' }],
  };
}
const num = (v) => (v === '' || v === null || v === undefined || Number.isNaN(Number(v)) ? null : Number(v));

async function loadManual(companyId, from, to) {
  const { rows } = await db.query('SELECT data, updated_at FROM management_report_pack WHERE company_id = $1 AND from_date = $2 AND to_date = $3', [companyId, from, to]);
  const base = defaultManual();
  if (!rows.length) return { manual: base, savedAt: null };
  const saved = rows[0].data || {};
  const merged = { ...base };
  for (const k of Object.keys(saved)) merged[k] = (saved[k] && typeof saved[k] === 'object' && !Array.isArray(saved[k]) && base[k] && !Array.isArray(base[k])) ? { ...base[k], ...saved[k] } : saved[k];
  return { manual: merged, savedAt: rows[0].updated_at };
}

// ---------- the pack ----------
async function computePack(companyId, from, to) {
  const priorFrom = shiftYear(from), priorTo = shiftYear(to);
  const fy = await currentFinancialYearStart(companyId, to);
  const ytdFrom = fy ? iso(new Date(fy.start_date)) : `${to.slice(0, 4)}-01-01`;
  const fyStart = fy ? String(fy.start_date).slice(0, 10) : ytdFrom;
  const priorYtdFrom = shiftYear(fyStart);
  const days = daysBetween(from, to), priorDays = daysBetween(priorFrom, priorTo);

  const cashRows = await Promise.all([
    db.query('SELECT account_id FROM bank_accounts WHERE company_id = $1', [companyId]),
    db.query('SELECT account_id FROM petty_cash_accounts WHERE company_id = $1', [companyId]),
  ]);
  const cashIds = new Set(cashRows.flatMap((r) => r.rows.map((x) => x.account_id)));

  const [cur, prior, ytd, priorYtd, bud, ytdBud, posNow, posPrev, posLastYear, posPriorYear, posPriorOpen, age, fl, flPrior, cfPeriod, cfYtd, cfPriorYtd, cfPriorPeriod, eq, eqPrior, manualRes] = await Promise.all([
    incomeLines(companyId, from, to), incomeLines(companyId, priorFrom, priorTo),
    incomeLines(companyId, fyStart, to), incomeLines(companyId, priorYtdFrom, shiftYear(to)),
    budgetLines(companyId, from, to), budgetLines(companyId, fyStart, to),
    position(companyId, to, fyStart, fy && fy.status, cashIds),
    position(companyId, dayBefore(from), fyStart, fy && fy.status, cashIds),
    position(companyId, dayBefore(fyStart), shiftYear(fyStart), 'closed', cashIds),
    position(companyId, priorTo, priorYtdFrom, 'open', cashIds),
    position(companyId, dayBefore(priorFrom), priorYtdFrom, 'open', cashIds),
    ageing(companyId, to), flows(companyId, from, to), flows(companyId, priorFrom, priorTo),
    capture(cashFlowStatement, companyId, from, to), capture(cashFlowStatement, companyId, fyStart, to), capture(cashFlowStatement, companyId, priorYtdFrom, shiftYear(to)), capture(cashFlowStatement, companyId, priorFrom, priorTo),
    capture(changesInEquity, companyId, from, to), capture(changesInEquity, companyId, priorFrom, priorTo),
    loadManual(companyId, from, to),
  ]);
  const manual = manualRes.manual;

  const pct = (a, b) => (b && Math.abs(b) > 0.0001 ? ((a - b) / Math.abs(b)) * 100 : null);
  const cfOpNow = cashFlowColumn(cfPeriod, cur).netOperating, cfOpPrior = cashFlowColumn(cfPriorPeriod, prior).netOperating;
  const margin = (l) => div(l.grossProfit, l.revenue);
  const netDebit = (p) => p.shortBorrow + p.longBorrow - p.cash;
  const highlights = [
    { label: 'Revenue', current: cur.revenue, budget: bud ? bud.revenue : null, prior: prior.revenue, change: pct(cur.revenue, prior.revenue), unit: 'money' },
    { label: 'Gross margin %', current: (margin(cur) ?? 0) * 100, budget: bud && margin(bud) !== null ? margin(bud) * 100 : null, prior: (margin(prior) ?? 0) * 100, change: (margin(cur) ?? 0) * 100 - (margin(prior) ?? 0) * 100, unit: 'pct', changeIsPoints: true },
    { label: 'EBITDA', current: cur.ebitda, budget: bud ? bud.ebitda : null, prior: prior.ebitda, change: pct(cur.ebitda, prior.ebitda), unit: 'money' },
    { label: 'Net profit', current: cur.netProfit, budget: bud ? bud.netProfit : null, prior: prior.netProfit, change: pct(cur.netProfit, prior.netProfit), unit: 'money' },
    { label: 'Operating cash flow', current: cfOpNow, budget: null, prior: cfOpPrior, change: pct(cfOpNow, cfOpPrior), unit: 'money' },
    { label: 'Net debt (borrowings less cash)', current: netDebit(posNow), budget: null, prior: netDebit(posPriorYear), change: pct(netDebit(posNow), netDebit(posPriorYear)), unit: 'money' },
    { label: 'Total equity', current: posNow.totalEquity, budget: null, prior: posPriorYear.totalEquity, change: pct(posNow.totalEquity, posPriorYear.totalEquity), unit: 'money' },
  ];

  const cfCols = { period: cashFlowColumn(cfPeriod, cur), ytd: cashFlowColumn(cfYtd, ytd), priorYtd: cashFlowColumn(cfPriorYtd, priorYtd) };
  const income = incomeStatement(cur, bud, ytd, ytdBud, priorYtd);
  const sig = income.filter((r) => r.variance !== null && r.periodBudget !== null && (Math.abs(r.variance) >= 0.1 * Math.abs(r.periodBudget) && Math.abs(r.variance) > 0.005) && !r.bold)
    .map((r) => ({ key: r.key, item: r.label, variance: r.variance, note: manual.varianceNotes[r.key] || {} }));

  // equity statement (map each equity account to the template's three columns)
  const eqCols = { shareCapital: { opening: 0, other: 0, profit: 0, closing: 0 }, retained: { opening: 0, other: 0, profit: 0, closing: 0 }, reserves: { opening: 0, other: 0, profit: 0, closing: 0 } };
  for (const a of eq.accounts) {
    const col = /retained/i.test(a.name) ? 'retained' : (/capital|share/i.test(a.name) && !/premium/i.test(a.name) ? 'shareCapital' : 'reserves');
    eqCols[col].opening += a.opening; eqCols[col].other += a.otherMovements + a.revaluation; eqCols[col].profit += a.profitTransferred + a.unappropriated; eqCols[col].closing += a.closing;
  }
  const equityStatement = {
    columns: eqCols,
    netProfit: cur.netProfit,
    totalOpening: eq.totals.opening, totalClosing: eq.totals.closing,
  };

  // shareholder returns
  const sh = manual.shares;
  const shares = num(sh.sharesInIssue), wShares = num(sh.weightedShares) ?? shares, divs = num(sh.dividendsDeclared);
  const avgEq = (posNow.totalEquity + posLastYear.totalEquity) / 2, avgEqPrior = (posPriorYear.totalEquity + posPriorOpen.totalEquity) / 2;
  const returns = [
    { label: 'Earnings per share', formula: 'Net profit ÷ weighted average shares', current: wShares ? cur.netProfit / wShares : null, prior: null },
    { label: 'Dividend per share', formula: 'Dividends ÷ shares in issue', current: shares && divs !== null ? divs / shares : null, prior: null },
    { label: 'Dividend cover', formula: 'Net profit ÷ dividends', current: divs ? cur.netProfit / divs : null, prior: null },
    { label: 'Return on equity', formula: 'Net profit ÷ average equity', current: div(cur.netProfit, avgEq), prior: div(prior.netProfit, avgEqPrior), pct: true },
    { label: 'Net assets per share', formula: 'Total equity ÷ shares in issue', current: shares ? posNow.totalEquity / shares : null, prior: null },
  ];

  // borrowings
  const borrowRows = (manual.borrowings || []).map((b) => ({ ...b, limit: num(b.limit), balance: num(b.balance), undrawn: num(b.limit) !== null && num(b.balance) !== null ? num(b.limit) - num(b.balance) : null, rate: num(b.rate) }));
  const borrowings = {
    rows: borrowRows,
    total: { limit: borrowRows.reduce((s, b) => s + (b.limit || 0), 0), balance: borrowRows.reduce((s, b) => s + (b.balance || 0), 0), undrawn: borrowRows.reduce((s, b) => s + (b.undrawn || 0), 0) },
    ledgerBorrowings: posNow.shortBorrow + posNow.longBorrow,
  };

  // covenants (actuals from the ledger; limits are typed in from the loan agreement)
  const annual = 365 / days;
  const principal = num(manual.principalRepaid) ?? 0;
  const debtService = cur.finance + principal;
  const cads = cur.ebitda - cur.tax;
  const covenantRows = [
    { key: 'dscr', name: 'Debt service cover', formula: 'Cash available for debt service ÷ (principal + interest)', actual: div(cads, debtService), min: true },
    { key: 'interestCover', name: 'Interest cover', formula: 'EBIT ÷ interest', actual: div(cur.ebit, cur.finance), min: true },
    { key: 'leverage', name: 'Leverage', formula: 'Net debt ÷ EBITDA (annualised)', actual: div(netDebit(posNow), cur.ebitda * annual), min: false },
    { key: 'currentRatio', name: 'Current ratio', formula: 'Current assets ÷ current liabilities', actual: div(posNow.currentAssets, posNow.currentLiabilities), min: true },
  ].map((c) => {
    const req = num(manual.covenants[c.key]);
    const headroom = req === null || c.actual === null ? null : (c.min ? c.actual - req : req - c.actual);
    return { ...c, required: req, headroom, met: headroom === null ? null : headroom >= 0 };
  });

  // working capital
  const dayRatios = [
    { label: 'Debtor days', formula: 'Trade receivables ÷ credit sales × days in period', current: div(posNow.receivables, fl.creditSales) !== null ? posNow.receivables / fl.creditSales * days : null, prior: div(posPriorYear.receivables, flPrior.creditSales) !== null ? posPriorYear.receivables / flPrior.creditSales * priorDays : null },
    { label: 'Inventory days', formula: 'Inventory ÷ cost of sales × days in period', current: cur.cogs > 0 ? posNow.inventory / cur.cogs * days : null, prior: prior.cogs > 0 ? posPriorYear.inventory / prior.cogs * priorDays : null },
    { label: 'Creditor days', formula: 'Trade payables ÷ credit purchases × days in period', current: fl.purchases > 0 ? posNow.payables / fl.purchases * days : null, prior: flPrior.purchases > 0 ? posPriorYear.payables / flPrior.purchases * priorDays : null },
  ];

  // forecast
  const fq = manual.forecast.quarters.map((q) => ({ revenue: num(q.revenue) || 0, ebitda: num(q.ebitda) || 0, otherCash: num(q.otherCash) || 0, debtService: num(q.debtService) || 0 }));
  const fqRows = fq.map((q) => ({ ...q, cads: q.ebitda + q.otherCash, surplus: q.ebitda + q.otherCash - q.debtService }));
  const ft = fqRows.reduce((t, q) => ({ revenue: t.revenue + q.revenue, ebitda: t.ebitda + q.ebitda, otherCash: t.otherCash + q.otherCash, debtService: t.debtService + q.debtService, cads: t.cads + q.cads, surplus: t.surplus + q.surplus }), { revenue: 0, ebitda: 0, otherCash: 0, debtService: 0, cads: 0, surplus: 0 });
  const dPct = (num(manual.forecast.downsidePct) ?? 15) / 100;
  const gm = margin(cur) ?? 0;
  const dRevenue = ft.revenue * (1 - dPct), dEbitda = ft.ebitda - ft.revenue * dPct * gm, dCads = dEbitda + ft.otherCash;
  const lowest = num(manual.forecast.lowestCash);
  const scenarios = [
    { name: 'Base case', revenue: ft.revenue, ebitda: ft.ebitda, dscr: div(ft.cads, ft.debtService), lowestCash: lowest },
    { name: `Downside: revenue ${Math.round(dPct * 100)}% lower`, revenue: dRevenue, ebitda: dEbitda, dscr: div(dCads, ft.debtService), lowestCash: lowest === null ? null : lowest - (ft.cads - dCads) },
  ];

  const cover = manual.cover;
  const ceoDefault = [
    `${cover.companyName || '[Company name]'} recorded revenue of GHS ${n2(cur.revenue).toLocaleString()} for the period, ${bud && bud.revenue ? `${Math.abs(pct(cur.revenue, bud.revenue)).toFixed(1)}% ${cur.revenue >= bud.revenue ? 'above' : 'below'} budget and ` : ''}${prior.revenue ? `${Math.abs(pct(cur.revenue, prior.revenue)).toFixed(1)}% ${cur.revenue >= prior.revenue ? 'above' : 'below'} the prior year` : 'with no prior-year comparative'}. Net profit was GHS ${n2(cur.netProfit).toLocaleString()}${bud ? `, against a budget of GHS ${n2(bud.netProfit).toLocaleString()}` : ''}.`,
    `${manual.ceo.drivers ? `The result was driven mainly by ${manual.ceo.drivers}. ` : ''}Closing cash was GHS ${n2(posNow.cash).toLocaleString()}, and all loan repayments due in the period were ${manual.ceo.loanRepayments || 'paid on time'}.`,
    `${manual.ceo.priorities ? `Our priorities for the next 12 months are ${manual.ceo.priorities}. ` : ''}${manual.ceo.shareholderAsk ? `We ask shareholders to ${manual.ceo.shareholderAsk} and our bank to ${manual.ceo.bankAsk || 'note the report'}.` : ''}`.trim(),
  ].filter(Boolean);

  return {
    from, to, priorFrom, priorTo, ytdFrom: fyStart, days, hasBudget: !!bud,
    cover, ceo: { paragraphs: ceoDefault, name: manual.ceo.name },
    highlights, income, significantVariances: sig,
    position: { current: posNow, previous: posPrev, lastYear: posLastYear },
    cashFlow: cfCols,
    equityStatement, returns, dividendNote: sh.dividendNote || '',
    borrowings, repaymentNote: manual.repaymentNote || '', covenants: covenantRows,
    workingCapital: { ageing: age, ratios: dayRatios, provisionDoubtful: num(manual.provisionDoubtful), collectionAction: manual.collectionAction || '' },
    forecast: { quarters: fqRows, total: ft, scenarios, assumptions: manual.forecast.assumptions || '' },
    risks: manual.risks, basis: manual.basis, signatories: manual.signatories,
    manual, savedAt: manualRes.savedAt,
  };
}
const getPack = asyncHandler(async (req, res) => {
  const { from, to } = req.query;
  if (!from || !to) return res.status(400).json({ error: 'from and to are required' });
  const pack = await computePack(req.user.companyId, from, to);
  if (req.query.format === 'docx') {
    const { rows } = await db.query('SELECT name FROM companies WHERE id = $1', [req.user.companyId]);
    const buf = await buildPackDocx(pack, rows[0] ? rows[0].name : '');
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    res.setHeader('Content-Disposition', `attachment; filename="management-accounts-${from}-to-${to}.docx"`);
    return res.send(buf);
  }
  res.json(pack);
});

const savePack = asyncHandler(async (req, res) => {
  const { from, to, data } = req.body;
  if (!from || !to) throw new ApiError(400, 'from and to are required');
  if (!data || typeof data !== 'object') throw new ApiError(400, 'data is required');
  const { rows } = await db.query(
    `INSERT INTO management_report_pack (company_id, from_date, to_date, data, updated_by, updated_at) VALUES ($1,$2,$3,$4,$5,NOW())
     ON CONFLICT (company_id, from_date, to_date) DO UPDATE SET data = $4, updated_by = $5, updated_at = NOW() RETURNING updated_at`,
    [req.user.companyId, from, to, JSON.stringify(data), req.user.id]);
  res.json({ savedAt: rows[0].updated_at });
});

module.exports = { getPack, savePack, computePack };
