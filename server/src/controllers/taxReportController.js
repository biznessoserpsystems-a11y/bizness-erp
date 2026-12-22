const db = require('../config/db');
const asyncHandler = require('../utils/asyncHandler');
const { sendExport } = require('../services/exportService');
const ApiError = require('../utils/ApiError');
const { recordAudit } = require('../middleware/auditLog');

// Ghana's standard corporate income tax rate. It varies for some sectors (e.g. mining, hotels, banks),
// so the report lets the user change it for the run.
const DEFAULT_CIT_RATE = 25;

function parseRate(raw) {
  if (raw === undefined || raw === null || raw === '') return DEFAULT_CIT_RATE;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0 || n > 100) throw new ApiError(400, 'citRate must be a percentage between 0 and 100');
  return n;
}

const r2 = (n) => Math.round(Number(n) * 100) / 100;

/**
 * Corporate income tax for the period, less the withholding tax credits collected (TCC).
 * Profit before tax comes from the ledger: revenue less every expense except income tax expense itself.
 * Credits come from the WHT credit certificates register. Only a positive balance is payable; an excess of
 * credits is shown as a credit carried forward and is NOT netted off VAT (GRA applies it to later assessments).
 */
async function corporateTaxPosition(companyId, from, to, rate) {
  const pbtRow = await db.query(
    `SELECT COALESCE(SUM(CASE WHEN a.account_type = 'revenue' THEN jel.credit - jel.debit
                              WHEN a.account_type = 'expense' AND a.account_subtype IS DISTINCT FROM 'tax_expense' THEN jel.credit - jel.debit
                         END), 0) AS pbt,
            COALESCE(SUM(CASE WHEN a.account_subtype = 'tax_expense' THEN jel.debit - jel.credit END), 0) AS tax_expensed
     FROM journal_entry_lines jel
     JOIN journal_entries je ON je.id = jel.journal_entry_id
     JOIN chart_of_accounts a ON a.id = jel.account_id
     WHERE je.company_id = $1 AND je.status != 'reversed' AND je.entry_date BETWEEN $2 AND $3
       AND a.account_type IN ('revenue', 'expense')`,
    [companyId, from, to]
  );
  const credits = await db.query(
    `SELECT COALESCE(SUM(amount), 0) AS total, COUNT(*)::int AS n FROM wht_credit_certificates
     WHERE company_id = $1 AND certificate_date BETWEEN $2 AND $3`,
    [companyId, from, to]
  );
  const profitBeforeTax = Number(pbtRow.rows[0].pbt);
  const corporateTax = r2(Math.max(profitBeforeTax, 0) * rate / 100);
  const whtCredits = r2(credits.rows[0].total);
  const balance = r2(corporateTax - whtCredits);
  return {
    rate, profitBeforeTax: r2(profitBeforeTax), corporateTax, whtCredits, certificateCount: credits.rows[0].n,
    balance, payable: Math.max(balance, 0), excessCredit: Math.max(-balance, 0),
    taxAlreadyExpensed: r2(pbtRow.rows[0].tax_expensed),
  };
}

// Ghana's VAT Act, 2025 (Act 1151), effective 1 January 2026: the standard VAT rate (15%),
// NHIL (2.5%), and GETFund Levy (2.5%) are now all calculated on the same base — a combined
// 20% — replacing the pre-2026 cascading system (NHIL+GETFund+a since-abolished 1% COVID-19
// levy applied before VAT, ~21.9% effective, with NHIL/GETFund not creditable as input tax).
// Since the three components move in lockstep at these fixed statutory rates whenever tax is
// charged at all, tax_amount on a document (which LineItemsEditor.jsx now defaults new lines
// to computing at the full 20%) can be split into its VAT/NHIL/GETFund components by their
// fixed ratio to the combined rate — exact for anything taxed at the standard 20%, and the
// only sound way to show the GRA-required breakdown without a schema change to store three
// separate tax fields per line. A zero-rated or exempt line (tax_amount = 0) splits to zero
// across all three, which is correct.
const VAT_STANDARD_RATE = 0.15;
const NHIL_RATE = 0.025;
const GETFUND_RATE = 0.025;
const COMBINED_VAT_RATE = Math.round((VAT_STANDARD_RATE + NHIL_RATE + GETFUND_RATE) * 1000) / 1000; // 0.20

function splitVatComponents(taxAmount) {
  const amount = Number(taxAmount);
  return {
    vat: (amount * VAT_STANDARD_RATE) / COMBINED_VAT_RATE,
    nhil: (amount * NHIL_RATE) / COMBINED_VAT_RATE,
    getfund: (amount * GETFUND_RATE) / COMBINED_VAT_RATE,
  };
}

/**
 * GET /tax-reports/vat-summary?from=&to=
 * Output tax (charged to customers, on sales_invoices.tax_amount) minus Input tax (paid to
 * suppliers, on purchase_invoices.tax_amount) = the net amount payable to GRA for the period,
 * broken into its VAT/NHIL/GETFund components per Act 1151. Both sides come straight from the
 * documents themselves rather than the GL, since a single invoice's tax can span multiple
 * lines with different tax_percent — the header tax_amount is already the correct total.
 * Under Act 1151, NHIL and GETFund paid on purchases are creditable input tax just like VAT
 * (previously they weren't), so the net calculation nets all three components together rather
 * than treating NHIL/GETFund as a pure cost.
 */
const vatSummary = asyncHandler(async (req, res) => {
  const { from, to } = req.query;
  if (!from || !to) return res.status(400).json({ error: 'from and to are required' });

  const outputRows = await db.query(
    `SELECT invoice_no AS doc_no, invoice_date AS doc_date, customer_id AS party_id, c.name AS party_name,
            subtotal, tax_amount, total_amount
     FROM sales_invoices si JOIN customers c ON c.id = si.customer_id
     WHERE si.company_id = $1 AND si.invoice_date BETWEEN $2 AND $3 AND si.status != 'void'
     ORDER BY si.invoice_date`,
    [req.user.companyId, from, to]
  );

  const inputRows = await db.query(
    `SELECT invoice_no AS doc_no, invoice_date AS doc_date, supplier_id AS party_id, s.name AS party_name,
            subtotal, tax_amount, total_amount
     FROM purchase_invoices pi JOIN suppliers s ON s.id = pi.supplier_id
     WHERE pi.company_id = $1 AND pi.invoice_date BETWEEN $2 AND $3
     ORDER BY pi.invoice_date`,
    [req.user.companyId, from, to]
  );

  const output = outputRows.rows.map((r) => ({ ...r, ...splitVatComponents(r.tax_amount) }));
  const input = inputRows.rows.map((r) => ({ ...r, ...splitVatComponents(r.tax_amount) }));

  const totalOutputVat = output.reduce((s, r) => s + Number(r.tax_amount), 0);
  const totalInputVat = input.reduce((s, r) => s + Number(r.tax_amount), 0);
  const netVatPayable = totalOutputVat - totalInputVat;
  const corporate = await corporateTaxPosition(req.user.companyId, from, to, parseRate(req.query.citRate));
  const netPayableToGra = r2(netVatPayable + corporate.payable);

  const outputComponents = {
    vat: output.reduce((s, r) => s + r.vat, 0),
    nhil: output.reduce((s, r) => s + r.nhil, 0),
    getfund: output.reduce((s, r) => s + r.getfund, 0),
  };
  const inputComponents = {
    vat: input.reduce((s, r) => s + r.vat, 0),
    nhil: input.reduce((s, r) => s + r.nhil, 0),
    getfund: input.reduce((s, r) => s + r.getfund, 0),
  };
  const netComponents = {
    vat: outputComponents.vat - inputComponents.vat,
    nhil: outputComponents.nhil - inputComponents.nhil,
    getfund: outputComponents.getfund - inputComponents.getfund,
  };

  // GRA: "Taxpayers are to file their returns and make payments by the last working day of
  // each month immediately following the month to which the returns relate." Shown as
  // guidance only — actual due dates shift for weekends/holidays and GRA occasionally grants
  // extensions (e.g. for disruption events), so this isn't a substitute for the tax calendar.
  const filingNote = 'Ghana VAT/NHIL/GETFund returns are filed monthly via the GRA Taxpayers\u2019 Portal, due by the last working day of the month following the tax period.';

  if (req.query.format) {
    return sendExport(res, req.query.format, `vat-summary-${from}-to-${to}`, {
      title: 'VAT, NHIL & GETFund Summary',
      subtitle: `For the period ${from} to ${to} — combined rate 20% (VAT 15% + NHIL 2.5% + GETFund 2.5%), per the VAT Act, 2025 (Act 1151)`,
      sections: [
        {
          title: 'Output tax (charged on sales)',
          lines: [
            ...output.map((r) => ({ label: `${r.doc_no} — ${r.party_name}`, amount: r.tax_amount })),
            { label: 'of which VAT (15%)', amount: outputComponents.vat },
            { label: 'of which NHIL (2.5%)', amount: outputComponents.nhil },
            { label: 'of which GETFund Levy (2.5%)', amount: outputComponents.getfund },
          ],
          total: { label: 'Total Output Tax', amount: totalOutputVat },
        },
        {
          title: 'Input tax (paid on purchases — creditable per Act 1151)',
          lines: [
            ...input.map((r) => ({ label: `${r.doc_no} — ${r.party_name}`, amount: r.tax_amount })),
            { label: 'of which VAT (15%)', amount: inputComponents.vat },
            { label: 'of which NHIL (2.5%)', amount: inputComponents.nhil },
            { label: 'of which GETFund Levy (2.5%)', amount: inputComponents.getfund },
          ],
          total: { label: 'Total Input Tax', amount: totalInputVat },
        },
        {
          title: 'Net position by component',
          lines: [
            { label: 'Net VAT (15%)', amount: netComponents.vat },
            { label: 'Net NHIL (2.5%)', amount: netComponents.nhil },
            { label: 'Net GETFund Levy (2.5%)', amount: netComponents.getfund },
          ],
          total: { label: netVatPayable >= 0 ? 'Net VAT, NHIL & GETFund payable' : 'Net VAT credit', amount: netVatPayable },
        },
        {
          title: `Corporate income tax less withholding tax credits (TCC) collected — ${corporate.rate}%`,
          lines: [
            { label: 'Profit before tax (from the ledger)', amount: corporate.profitBeforeTax },
            { label: `Corporate income tax at ${corporate.rate}%`, amount: corporate.corporateTax },
            { label: `Less: withholding tax credits collected (${corporate.certificateCount} certificate${corporate.certificateCount === 1 ? '' : 's'})`, amount: -corporate.whtCredits },
            ...(corporate.excessCredit > 0 ? [{ label: 'Excess credits carried forward (not netted off VAT)', amount: corporate.excessCredit }] : []),
          ],
          total: { label: 'Corporate tax payable after credits', amount: corporate.payable },
        },
      ],
      grandTotal: { label: netPayableToGra >= 0 ? 'Net Payable to GRA' : 'Net Credit (carried forward)', amount: netPayableToGra },
    });
  }

  res.json({
    from, to,
    output, input,
    totals: {
      totalOutputVat, totalInputVat, netVatPayable,
      outputComponents, inputComponents, netComponents,
      netPayableToGra,
    },
    corporateTax: corporate,
    rates: { vat: VAT_STANDARD_RATE, nhil: NHIL_RATE, getfund: GETFUND_RATE, combined: COMBINED_VAT_RATE },
    filingNote,
  });
});

/**
 * GET /tax-reports/paye-summary?from=&to=
 * PAYE withheld from employees, by payroll run — payslips.income_tax is
 * already the computed PAYE per employee per run (see payrollService.js),
 * this just aggregates it. SSNIT employee contributions are included
 * alongside since they're filed together in practice even though SSNIT is
 * a statutory social-security contribution rather than a GRA tax.
 */
const payeSummary = asyncHandler(async (req, res) => {
  const { from, to } = req.query;
  if (!from || !to) return res.status(400).json({ error: 'from and to are required' });

  const { rows } = await db.query(
    `SELECT pr.id AS payroll_run_id, pr.period_year, pr.period_month, pr.status,
            make_date(pr.period_year, pr.period_month, 1) AS period_date,
            COALESCE(SUM(ps.income_tax), 0) AS total_paye,
            COALESCE(SUM(ps.ssnit_employee), 0) AS total_ssnit_employee,
            COALESCE(SUM(ps.gross_pay), 0) AS total_gross
     FROM payroll_runs pr
     LEFT JOIN payslips ps ON ps.payroll_run_id = pr.id
     WHERE pr.company_id = $1 AND make_date(pr.period_year, pr.period_month, 1) BETWEEN $2 AND $3
     GROUP BY pr.id, pr.period_year, pr.period_month, pr.status
     ORDER BY pr.period_year, pr.period_month`,
    [req.user.companyId, from, to]
  );

  const totalPaye = rows.reduce((s, r) => s + Number(r.total_paye), 0);
  const totalSsnitEmployee = rows.reduce((s, r) => s + Number(r.total_ssnit_employee), 0);

  // GRA: employers must remit monthly PAYE within 15 days of month-end; SSNIT contributions
  // (employee + employer share) are due by the 14th of the following month. Both filed
  // separately — PAYE via the GRA Taxpayers' Portal, SSNIT via the SSNIT employer portal.
  const filingNote = 'PAYE is due to GRA within 15 days after month-end; SSNIT contributions (employee + employer) are due to SSNIT by the 14th of the following month — two separate filings.';

  if (req.query.format) {
    return sendExport(res, req.query.format, `paye-summary-${from}-to-${to}`, {
      title: 'PAYE & Statutory Deductions Summary',
      subtitle: `For the period ${from} to ${to}`,
      columns: [
        { key: 'period_date', label: 'Period', format: 'date' },
        { key: 'total_gross', label: 'Gross Pay', format: 'currency', align: 'right' },
        { key: 'total_paye', label: 'PAYE Withheld', format: 'currency', align: 'right' },
        { key: 'total_ssnit_employee', label: 'SSNIT (Employee)', format: 'currency', align: 'right' },
      ],
      rows,
    });
  }

  res.json({ from, to, runs: rows, totals: { totalPaye, totalSsnitEmployee }, filingNote });
});

// ---------------- Withholding tax credit certificates (TCC credits collected) ----------------

// GET /tax-reports/wht-certificates?from=&to=
const listWhtCertificates = asyncHandler(async (req, res) => {
  const { from, to } = req.query;
  const params = [req.user.companyId];
  let range = '';
  if (from && to) { params.push(from, to); range = 'AND w.certificate_date BETWEEN $2 AND $3'; }
  const { rows } = await db.query(
    `SELECT w.*, c.name AS customer_name FROM wht_credit_certificates w
     LEFT JOIN customers c ON c.id = w.customer_id
     WHERE w.company_id = $1 ${range} ORDER BY w.certificate_date DESC, w.created_at DESC`, params);
  res.json({ certificates: rows, total: rows.reduce((s, r) => s + Number(r.amount), 0) });
});

function readCertificate(body) {
  const { certificateNo, customerId, issuerName, certificateDate, amount, notes } = body;
  if (!certificateNo || !String(certificateNo).trim()) throw new ApiError(400, 'certificateNo is required');
  if (!certificateDate) throw new ApiError(400, 'certificateDate is required');
  if (!(Number(amount) > 0)) throw new ApiError(400, 'amount must be greater than zero');
  return [String(certificateNo).trim(), customerId || null, issuerName || null, certificateDate, Number(amount), notes || null];
}

// POST /tax-reports/wht-certificates
const createWhtCertificate = asyncHandler(async (req, res) => {
  const v = readCertificate(req.body);
  try {
    const { rows } = await db.query(
      `INSERT INTO wht_credit_certificates (company_id, certificate_no, customer_id, issuer_name, certificate_date, amount, notes, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`, [req.user.companyId, ...v, req.user.id]);
    await recordAudit({ companyId: req.user.companyId, userId: req.user.id, action: 'CREATE', entityType: 'wht_credit_certificate', entityId: rows[0].id, newValues: req.body, ip: req.ip });
    res.status(201).json(rows[0]);
  } catch (err) {
    if (err.code === '23505') throw new ApiError(409, 'A certificate with that number is already recorded');
    throw err;
  }
});

// PATCH /tax-reports/wht-certificates/:id
const updateWhtCertificate = asyncHandler(async (req, res) => {
  const v = readCertificate(req.body);
  try {
    const { rows } = await db.query(
      `UPDATE wht_credit_certificates SET certificate_no = $1, customer_id = $2, issuer_name = $3, certificate_date = $4, amount = $5, notes = $6, updated_at = NOW()
       WHERE id = $7 AND company_id = $8 RETURNING *`, [...v, req.params.id, req.user.companyId]);
    if (!rows.length) throw new ApiError(404, 'Certificate not found');
    await recordAudit({ companyId: req.user.companyId, userId: req.user.id, action: 'UPDATE', entityType: 'wht_credit_certificate', entityId: req.params.id, newValues: req.body, ip: req.ip });
    res.json(rows[0]);
  } catch (err) {
    if (err.code === '23505') throw new ApiError(409, 'A certificate with that number is already recorded');
    throw err;
  }
});

// DELETE /tax-reports/wht-certificates/:id
const deleteWhtCertificate = asyncHandler(async (req, res) => {
  const { rows } = await db.query('DELETE FROM wht_credit_certificates WHERE id = $1 AND company_id = $2 RETURNING *', [req.params.id, req.user.companyId]);
  if (!rows.length) throw new ApiError(404, 'Certificate not found');
  await recordAudit({ companyId: req.user.companyId, userId: req.user.id, action: 'DELETE', entityType: 'wht_credit_certificate', entityId: req.params.id, oldValues: rows[0], ip: req.ip });
  res.status(204).end();
});

module.exports = { vatSummary, payeSummary, listWhtCertificates, createWhtCertificate, updateWhtCertificate, deleteWhtCertificate };
