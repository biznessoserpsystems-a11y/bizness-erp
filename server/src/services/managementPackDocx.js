const { Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, WidthType, AlignmentType, HeadingLevel, ShadingType, BorderStyle, PageBreak, Footer, PageNumber } = require('docx');

const NAVY = '1F2A44', GREY = 'F2F2F2';
const fmt = (n, dp = 2) => (n === null || n === undefined || Number.isNaN(Number(n)) ? '—' : (Number(n) < 0 ? `(${Math.abs(Number(n)).toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp })})` : Number(n).toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp })));
const pctf = (n) => (n === null || n === undefined ? '—' : `${Number(n).toFixed(1)}%`);
const ratio = (n) => (n === null || n === undefined ? '—' : `${Number(n).toFixed(2)}x`);

const p = (text, o = {}) => new Paragraph({ spacing: { after: 100 }, ...(o.align ? { alignment: o.align } : {}), children: [new TextRun({ text: String(text ?? ''), bold: o.bold, italics: o.italics, size: o.size || 20, color: o.color })] });
const h = (text) => new Paragraph({ heading: HeadingLevel.HEADING_1, spacing: { before: 280, after: 120 }, children: [new TextRun({ text, bold: true, size: 28, color: NAVY })] });
const border = { style: BorderStyle.SINGLE, size: 4, color: 'BFBFBF' };
const borders = { top: border, bottom: border, left: border, right: border };

function cell(text, { head, bold, right, width } = {}) {
  return new TableCell({
    borders, width: width ? { size: width, type: WidthType.PERCENTAGE } : undefined,
    shading: head ? { type: ShadingType.CLEAR, fill: NAVY, color: 'auto' } : (bold ? { type: ShadingType.CLEAR, fill: GREY, color: 'auto' } : undefined),
    margins: { top: 40, bottom: 40, left: 80, right: 80 },
    children: [new Paragraph({ alignment: right ? AlignmentType.RIGHT : AlignmentType.LEFT, children: [new TextRun({ text: String(text ?? ''), bold: head || bold, size: 17, color: head ? 'FFFFFF' : undefined })] })],
  });
}
// cols: array of header labels; rows: arrays of strings; boldRows: set of row indexes; first column is left-aligned, the rest right-aligned
function table(cols, rows, { boldRows = [], leftCols = 1 } = {}) {
  const w = Math.floor(100 / cols.length);
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [
      new TableRow({ tableHeader: true, children: cols.map((c, i) => cell(c, { head: true, right: i >= leftCols, width: i === 0 ? 100 - w * (cols.length - 1) : w })) }),
      ...rows.map((r, ri) => new TableRow({ children: r.map((c, i) => cell(c, { bold: boldRows.includes(ri), right: i >= leftCols })) })),
    ],
  });
}
const gap = () => new Paragraph({ spacing: { after: 120 }, children: [] });
const note = (t) => p(t, { italics: true, size: 17, color: '666666' });

async function buildPackDocx(pk, companyName) {
  const c = pk.cover;
  const name = c.companyName || companyName || '';
  const kids = [];
  kids.push(new Paragraph({ spacing: { after: 60 }, children: [new TextRun({ text: 'Management Accounts Report', bold: true, size: 44, color: NAVY })] }));
  kids.push(p(name + (c.registrationNo ? ` (${c.registrationNo})` : ''), { bold: true, size: 26 }));
  kids.push(table(['Report details', ''], [
    ['Company', name + (c.registrationNo ? ` — ${c.registrationNo}` : '')],
    ['Period', `${pk.from} to ${pk.to}`], ['Currency', c.currencyNote || 'GHS'], ['Presented to', c.presentedTo || ''],
    ['Prepared by', c.preparedBy || ''], ['Reviewed by', c.reviewedBy || ''], ['Status', c.status || 'Unaudited and confidential'],
  ], { leftCols: 2 }));
  kids.push(gap());
  kids.push(p('Disclaimer: These management accounts are unaudited. Management has prepared them from the company\'s accounting records for the information of its shareholders and lenders. Forecasts are based on current assumptions, and actual results may differ.', { size: 18 }));

  kids.push(h("Chief Executive's Statement"));
  pk.ceo.paragraphs.forEach((t) => kids.push(p(t)));
  if (pk.ceo.name) kids.push(p(`${pk.ceo.name}, Chief Executive Officer`, { bold: true }));

  kids.push(h('Financial highlights'));
  kids.push(table(['Measure', 'Current period', 'Budget', 'Prior year', 'Change on prior year %'],
    pk.highlights.map((r) => {
      const f = r.unit === 'pct' ? pctf : (v) => fmt(v);
      return [r.label, f(r.current), r.budget === null ? '—' : f(r.budget), f(r.prior), r.change === null ? '—' : (r.changeIsPoints ? `${r.change.toFixed(1)} pts` : pctf(r.change))];
    })));
  kids.push(note('For margins, the change is shown in percentage points.'));

  kids.push(h('Income Statement'));
  kids.push(table(['', 'Period actual', 'Period budget', 'Variance', 'YTD actual', 'YTD budget', 'Prior YTD'],
    pk.income.map((r) => [r.label, fmt(r.periodActual), fmt(r.periodBudget), fmt(r.variance), fmt(r.ytdActual), fmt(r.ytdBudget), fmt(r.priorYtd)]),
    { boldRows: pk.income.map((r, i) => (r.bold ? i : -1)).filter((i) => i >= 0) }));
  kids.push(note(pk.hasBudget ? 'Favourable variances are positive and adverse variances are in brackets, for both income and costs.' : 'No budget has been set up for this period, so budget and variance columns are blank.'));
  kids.push(p('Significant variances', { bold: true, size: 22 }));
  kids.push(table(['Item', 'Variance', 'Cause', 'Timing or permanent', 'Action'],
    pk.significantVariances.length ? pk.significantVariances.map((v) => [v.item, fmt(v.variance), v.note.cause || '', v.note.timing || '', v.note.action || '']) : [['None above the 10% threshold', '', '', '', '']], { leftCols: 1 }));

  const P = pk.position;
  kids.push(h('Statement of Financial Position'));
  const posRows = [
    ['Property, plant and equipment', 'ppe'], ['Other non-current assets', 'otherNonCurrent'], ['Inventory', 'inventory'], ['Trade and other receivables', 'receivables'], ['Other current assets', 'otherCurrent'], ['Cash and bank', 'cash'],
    ['Total assets', 'totalAssets', true], ['Trade and other payables', 'payables'], ['Short-term borrowings and overdraft', 'shortBorrow'], ['Tax payable', 'taxPayable'], ['Long-term borrowings', 'longBorrow'], ['Other non-current liabilities', 'otherNonCurrentLiab'],
    ['Total liabilities', 'totalLiabilities', true], ['Net assets', 'netAssets', true], ['Share capital', 'shareCapital'], ['Retained earnings', 'retained'], ['Other reserves', 'otherReserves'], ['Total equity', 'totalEquity', true],
  ];
  kids.push(table(['', `Current period end (${P.current.asOf})`, `Previous period end (${P.previous.asOf})`, `Last year end (${P.lastYear.asOf})`],
    posRows.map(([l, k]) => [l, fmt(P.current[k]), fmt(P.previous[k]), fmt(P.lastYear[k])]), { boldRows: posRows.map((r, i) => (r[2] ? i : -1)).filter((i) => i >= 0) }));
  kids.push(note('Total equity must equal net assets.'));

  const C = pk.cashFlow;
  kids.push(h('Cash Flow Statement'));
  const cfRows = [
    ['Profit before tax', 'pbt'], ['Add back depreciation and amortisation', 'da'], ['Add back finance costs', 'financeCosts'], ['Working capital movements', 'workingCapital'], ['Tax paid', 'taxPaid'], ['Net cash from operations', 'netOperating', true],
    ['Purchase of assets', 'capex'], ['Proceeds from asset sales', 'disposals'], ['Net cash from investing', 'netInvesting', true],
    ['Loans received', 'loans'], ['Loan principal repaid', 'principalRepaid'], ['Interest paid', 'interestPaid'], ['Shares issued', 'shares'], ['Dividends paid / owner drawings', 'dividends'], ['Net cash from financing', 'netFinancing', true],
    ['Net change in cash', 'netChange', true], ['Opening cash', 'opening'], ['Closing cash', 'closing', true],
  ];
  kids.push(table(['', 'Period actual', 'Period budget', 'YTD actual', 'Prior YTD'], cfRows.map(([l, k]) => [l, fmt(C.period[k]), '—', fmt(C.ytd[k]), fmt(C.priorYtd[k])]), { boldRows: cfRows.map((r, i) => (r[2] ? i : -1)).filter((i) => i >= 0) }));
  kids.push(note('Closing cash agrees to cash and bank in the Statement of Financial Position.'));

  const E = pk.equityStatement.columns;
  kids.push(h('Statement of changes in equity'));
  const eqRow = (label, key) => [label, fmt(E.shareCapital[key]), fmt(E.retained[key]), fmt(E.reserves[key]), fmt(E.shareCapital[key] + E.retained[key] + E.reserves[key])];
  kids.push(table(['', 'Share capital', 'Retained earnings', 'Other reserves', 'Total'], [eqRow('Opening balance', 'opening'), eqRow('Net profit for the period', 'profit'), eqRow('Other movements (dividends, drawings, shares, revaluation)', 'other'), eqRow('Closing balance', 'closing')], { boldRows: [3] }));

  kids.push(h('Shareholder returns'));
  kids.push(table(['Measure', 'Formula', 'Current period', 'Prior year'], pk.returns.map((r) => [r.label, r.formula, r.pct ? pctf(r.current === null ? null : r.current * 100) : fmt(r.current), r.pct ? pctf(r.prior === null ? null : r.prior * 100) : fmt(r.prior)]), { leftCols: 2 }));
  if (pk.dividendNote) kids.push(p(pk.dividendNote));

  kids.push(h('Borrowings and facilities'));
  const B = pk.borrowings;
  kids.push(table(['Lender and facility', 'Limit', 'Balance', 'Undrawn', 'Interest rate', 'Maturity', 'Security'],
    [...B.rows.map((b) => [b.lender || '', fmt(b.limit), fmt(b.balance), fmt(b.undrawn), b.rate === null ? '—' : `${b.rate}%`, b.maturity || '', b.security || '']), ['Total', fmt(B.total.limit), fmt(B.total.balance), fmt(B.total.undrawn), '', '', '']], { boldRows: [B.rows.length] }));
  kids.push(p(`Borrowings per the ledger: GHS ${fmt(B.ledgerBorrowings)}.${pk.repaymentNote ? ` ${pk.repaymentNote}` : ''}`));

  kids.push(h('Covenant compliance'));
  kids.push(table(['Covenant', 'Formula', 'Required', 'Actual', 'Headroom', 'Met?'], pk.covenants.map((v) => [v.name, v.formula, v.required === null ? '—' : ratio(v.required), ratio(v.actual), v.headroom === null ? '—' : ratio(v.headroom), v.met === null ? '—' : (v.met ? 'Yes' : 'No')]), { leftCols: 2 }));
  kids.push(note('Use the definitions and test periods in your loan agreement, which may differ from these.'));

  const W = pk.workingCapital, ag = (x) => [fmt(x.notDue), fmt(x.d1_30), fmt(x.d31_60), fmt(x.d61_90), fmt(x.over90), fmt(x.total)];
  kids.push(h('Working Capital'));
  kids.push(table(['', 'Not yet due', '1–30 days overdue', '31–60 days', '61–90 days', 'Over 90 days', 'Total'], [['Receivables', ...ag(W.ageing.receivables)], ['Payables', ...ag(W.ageing.payables)]]));
  kids.push(gap());
  kids.push(table(['Measure', 'Formula', 'Current period', 'Prior year'], W.ratios.map((r) => [r.label, r.formula, r.current === null ? '—' : `${r.current.toFixed(0)} days`, r.prior === null ? '—' : `${r.prior.toFixed(0)} days`]), { leftCols: 2 }));
  kids.push(p(`The largest overdue balance is GHS ${fmt(W.ageing.receivables.largest)}${W.ageing.receivables.largestName ? ` (${W.ageing.receivables.largestName})` : ''}${W.collectionAction ? `, and ${W.collectionAction} is under way to collect it` : ''}. The provision for doubtful debts is ${W.provisionDoubtful === null ? '[not recorded]' : `GHS ${fmt(W.provisionDoubtful)}`}.`));

  const F = pk.forecast;
  kids.push(h('12-month forecast and repayment capacity'));
  const fr = (label, k) => [label, ...F.quarters.map((q) => fmt(q[k])), fmt(F.total[k])];
  kids.push(table(['', 'Q1', 'Q2', 'Q3', 'Q4', 'Total'], [fr('Revenue', 'revenue'), fr('EBITDA', 'ebitda'), fr('Tax, capital spending and working capital', 'otherCash'), fr('Cash available for debt service', 'cads'), fr('Loan principal and interest', 'debtService'), fr('Surplus/(shortfall)', 'surplus')], { boldRows: [3, 5] }));
  kids.push(gap());
  kids.push(table(['Scenario', 'Revenue', 'EBITDA', 'Debt service cover', 'Lowest cash balance'], F.scenarios.map((s) => [s.name, fmt(s.revenue), fmt(s.ebitda), ratio(s.dscr), fmt(s.lowestCash)])));
  kids.push(p(F.assumptions ? `The forecast assumes ${F.assumptions}.` : 'The forecast assumptions have not been entered.'));

  kids.push(h('Principal risks'));
  kids.push(table(['Risk', 'Likelihood', 'Financial impact', 'Mitigation', 'Owner'], pk.risks.map((r) => [r.risk, r.likelihood, r.impact, r.mitigation, r.owner]), { leftCols: 5 }));

  kids.push(h('Basis for preparation and approval'));
  kids.push(p(`These accounts have been prepared on an accruals and going concern basis, using accounting policies consistent with the company's last annual financial statements, prepared under ${pk.basis.framework || 'IFRS for SMEs'}. Significant estimates include ${pk.basis.estimates || 'depreciation, doubtful debts, inventory provisions and tax'}.`));
  kids.push(p('The directors confirm that, to the best of their knowledge, these accounts fairly reflect the company\'s financial performance and position for the period.'));
  kids.push(table(['Role', 'Name', 'Signature', 'Date'], pk.signatories.map((s) => [s.role, s.name || '', '', '']), { leftCols: 4 }));

  const doc = new Document({
    styles: { default: { document: { run: { font: 'Calibri', size: 20 } } } },
    sections: [{
      properties: { page: { margin: { top: 1000, bottom: 1000, left: 1000, right: 1000 } } },
      footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: `${name} — Management accounts ${pk.from} to ${pk.to} — Page `, size: 16, color: '888888' }), new TextRun({ children: [PageNumber.CURRENT], size: 16, color: '888888' })] })] }) },
      children: kids,
    }],
  });
  return Packer.toBuffer(doc);
}
module.exports = { buildPackDocx };
