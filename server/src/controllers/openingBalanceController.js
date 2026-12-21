const db = require('../config/db');
const ApiError = require('../utils/ApiError');
const asyncHandler = require('../utils/asyncHandler');
const accountingService = require('../services/accountingService');
const { recordAudit } = require('../middleware/auditLog');

// GET /opening-balances?financialYearId=
const listOpeningBalances = asyncHandler(async (req, res) => {
  const { financialYearId } = req.query;
  if (!financialYearId) throw new ApiError(400, 'financialYearId is required');

  const { rows } = await db.query(
    `SELECT ob.*, coa.account_code, coa.account_name, coa.account_type
     FROM opening_balances ob JOIN chart_of_accounts coa ON coa.id = ob.account_id
     WHERE ob.company_id = $1 AND ob.financial_year_id = $2
     ORDER BY coa.account_code`,
    [req.user.companyId, financialYearId]
  );
  const totalDebit = rows.reduce((s, r) => s + Number(r.debit), 0);
  const totalCredit = rows.reduce((s, r) => s + Number(r.credit), 0);
  res.json({ lines: rows, totalDebit, totalCredit, isBalanced: Math.abs(totalDebit - totalCredit) < 0.01 });
});

// PUT /opening-balances  { financialYearId, lines: [{ accountId, debit, credit }] }
// Replaces the full opening balance set for that financial year in one call.
const setOpeningBalances = asyncHandler(async (req, res) => {
  const { financialYearId, lines } = req.body;
  if (!financialYearId) throw new ApiError(400, 'financialYearId is required');
  if (!Array.isArray(lines)) throw new ApiError(400, 'lines must be an array');

  const totalDebit = lines.reduce((s, l) => s + Number(l.debit || 0), 0);
  const totalCredit = lines.reduce((s, l) => s + Number(l.credit || 0), 0);
  if (Math.abs(totalDebit - totalCredit) > 0.01) {
    throw new ApiError(400, `Opening balances must balance: debits ${totalDebit.toFixed(2)} vs credits ${totalCredit.toFixed(2)}`);
  }

  const client = await db.getClient();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM opening_balances WHERE financial_year_id = $1 AND company_id = $2', [financialYearId, req.user.companyId]);
    for (const line of lines) {
      if (!line.debit && !line.credit) continue;
      await client.query(
        `INSERT INTO opening_balances (company_id, financial_year_id, account_id, debit, credit) VALUES ($1,$2,$3,$4,$5)`,
        [req.user.companyId, financialYearId, line.accountId, line.debit || 0, line.credit || 0]
      );
    }
    await client.query('COMMIT');
    await recordAudit({ companyId: req.user.companyId, userId: req.user.id, action: 'UPDATE', entityType: 'opening_balances', newValues: { financialYearId }, ip: req.ip });
    res.json({ message: 'Opening balances saved' });
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
});

// ---------------------------------------------------------------------------
// Opening balances as a posted journal entry (what the Opening Balances page uses).
// The ledger, trial balance and statements all read journal entries, so posting the
// opening position as one entry keeps every report consistent. Saving again reverses
// the previous opening entry and posts the corrected one, so history is kept.
// ---------------------------------------------------------------------------

// GET /opening-balance-entry
const getOpeningEntry = asyncHandler(async (req, res) => {
  const entryResult = await db.query(
    `SELECT * FROM journal_entries
     WHERE company_id = $1 AND reference_type = 'opening_balance' AND status <> 'reversed'
     ORDER BY created_at DESC LIMIT 1`,
    [req.user.companyId]
  );
  const legacy = await db.query('SELECT COUNT(*)::int AS n FROM opening_balances WHERE company_id = $1', [req.user.companyId]);
  const entry = entryResult.rows[0] || null;
  let lines = [];
  if (entry) {
    const l = await db.query('SELECT account_id, debit, credit, supplier_id, customer_id FROM journal_entry_lines WHERE journal_entry_id = $1', [entry.id]);
    lines = l.rows;
  }
  // Which accounts are the Accounts Payable / Receivable control accounts (these accept per-supplier / per-customer balances).
  const maps = await db.query(
    `SELECT mapping_key, account_id FROM gl_account_mappings WHERE company_id = $1 AND mapping_key IN ('accounts_payable', 'accounts_receivable')`,
    [req.user.companyId]
  );
  const apAccountId = maps.rows.find((m) => m.mapping_key === 'accounts_payable')?.account_id || null;
  const arAccountId = maps.rows.find((m) => m.mapping_key === 'accounts_receivable')?.account_id || null;
  res.json({ entry, lines, legacyRowCount: legacy.rows[0].n, apAccountId, arAccountId });
});

// PUT /opening-balance-entry  { openingDate, lines: [{ accountId, debit, credit }] }
const saveOpeningEntry = asyncHandler(async (req, res) => {
  const { openingDate, lines } = req.body;
  if (!openingDate) throw new ApiError(400, 'openingDate is required');
  if (!Array.isArray(lines)) throw new ApiError(400, 'lines must be an array');

  const used = lines
    .map((l) => ({ accountId: l.accountId, debit: Number(l.debit) || 0, credit: Number(l.credit) || 0, supplierId: l.supplierId || null, customerId: l.customerId || null }))
    .filter((l) => l.debit > 0 || l.credit > 0);
  if (used.length < 2) throw new ApiError(400, 'Enter a balance on at least two accounts');
  if (used.some((l) => l.debit < 0 || l.credit < 0)) throw new ApiError(400, 'Amounts cannot be negative');
  if (used.some((l) => l.debit > 0 && l.credit > 0)) throw new ApiError(400, 'An account line can have a debit or a credit, not both');
  if (used.some((l) => l.supplierId && l.customerId)) throw new ApiError(400, 'A line can belong to a supplier or a customer, not both');
  // An account may repeat only when each line belongs to a different supplier/customer.
  if (new Set(used.map((l) => `${l.accountId}|${l.supplierId || ''}|${l.customerId || ''}`)).size !== used.length) throw new ApiError(400, 'An account (or the same supplier/customer) appears more than once');

  const totalDebit = used.reduce((s, l) => s + l.debit, 0);
  const totalCredit = used.reduce((s, l) => s + l.credit, 0);
  if (Math.abs(totalDebit - totalCredit) > 0.01) {
    throw new ApiError(400, `Opening balances must balance: debits ${totalDebit.toFixed(2)} vs credits ${totalCredit.toFixed(2)}`);
  }

  const client = await db.getClient();
  try {
    await client.query('BEGIN');

    const accountIds = [...new Set(used.map((l) => l.accountId))];
    const owned = await client.query('SELECT id FROM chart_of_accounts WHERE company_id = $1 AND id = ANY($2::uuid[])', [req.user.companyId, accountIds]);
    if (owned.rows.length !== accountIds.length) throw new ApiError(404, 'One or more accounts were not found');

    const supplierIds = [...new Set(used.filter((l) => l.supplierId).map((l) => l.supplierId))];
    if (supplierIds.length) {
      const sup = await client.query('SELECT id FROM suppliers WHERE company_id = $1 AND id = ANY($2::uuid[])', [req.user.companyId, supplierIds]);
      if (sup.rows.length !== supplierIds.length) throw new ApiError(404, 'One or more suppliers were not found');
    }
    const customerIds = [...new Set(used.filter((l) => l.customerId).map((l) => l.customerId))];
    if (customerIds.length) {
      const cus = await client.query('SELECT id FROM customers WHERE company_id = $1 AND id = ANY($2::uuid[])', [req.user.companyId, customerIds]);
      if (cus.rows.length !== customerIds.length) throw new ApiError(404, 'One or more customers were not found');
    }

    const existing = await client.query(
      `SELECT id FROM journal_entries WHERE company_id = $1 AND reference_type = 'opening_balance' AND status <> 'reversed'`,
      [req.user.companyId]
    );
    for (const e of existing.rows) {
      await accountingService.reverseJournalEntry(client, {
        companyId: req.user.companyId, userId: req.user.id, journalEntryId: e.id, reason: 'Replaced by updated opening balances',
      });
    }

    const entry = await accountingService.postJournalEntry(client, {
      companyId: req.user.companyId, userId: req.user.id, entryDate: String(openingDate).slice(0, 10),
      referenceType: 'opening_balance', description: 'Opening balances', entryNoPrefix: 'OB',
      lines: used.map((l) => ({ accountId: l.accountId, debit: l.debit, credit: l.credit, description: 'Opening balance', supplierId: l.supplierId, customerId: l.customerId })),
    });
    await client.query('COMMIT');
    await recordAudit({ companyId: req.user.companyId, userId: req.user.id, action: 'UPDATE', entityType: 'opening_balances', entityId: entry.id, newValues: { openingDate, lines: used.length }, ip: req.ip });
    res.json({ message: 'Opening balances saved', entry });
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
});

/**
 * Adds one account's opening balance to the company's single opening entry (creating it if there
 * isn't one yet), balanced against Retained Earnings. Used when a bank account is created with an
 * opening balance. `amount` > 0 is a debit on the account (money held), < 0 a credit (overdraft).
 * Runs inside the caller's transaction. Returns { entry, openingDate, usedExistingDate }.
 */
async function addAccountToOpeningEntry(client, { companyId, userId, accountId, amount, openingDate }) {
  const equityId = await accountingService.getMappedAccountId(client, companyId, 'retained_earnings');

  const existing = await client.query(
    `SELECT *, to_char(entry_date, 'YYYY-MM-DD') AS entry_date_text FROM journal_entries WHERE company_id = $1 AND reference_type = 'opening_balance' AND status <> 'reversed' ORDER BY created_at DESC`,
    [companyId]
  );
  // key -> { accountId, debit, credit, supplierId, customerId }
  const lines = [];
  for (const e of existing.rows) {
    const l = await client.query('SELECT account_id, debit, credit, supplier_id, customer_id FROM journal_entry_lines WHERE journal_entry_id = $1', [e.id]);
    for (const r of l.rows) lines.push({ accountId: r.account_id, debit: Number(r.debit), credit: Number(r.credit), supplierId: r.supplier_id, customerId: r.customer_id });
  }
  const date = existing.rows.length ? existing.rows[0].entry_date_text : String(openingDate).slice(0, 10);

  // This account's balance replaces anything already entered for it.
  const kept = lines.filter((l) => !(l.accountId === accountId && !l.supplierId && !l.customerId));
  const abs = Math.round(Math.abs(amount) * 100) / 100;
  kept.push({ accountId, debit: amount > 0 ? abs : 0, credit: amount < 0 ? abs : 0, supplierId: null, customerId: null });

  // Fold the balancing figure into a single Retained Earnings line.
  const others = kept.filter((l) => !(l.accountId === equityId && !l.supplierId && !l.customerId));
  const totalDebit = others.reduce((s, l) => s + l.debit, 0);
  const totalCredit = others.reduce((s, l) => s + l.credit, 0);
  const plug = Math.round((totalDebit - totalCredit) * 100) / 100; // >0 -> credit equity
  if (plug > 0) others.push({ accountId: equityId, debit: 0, credit: plug, supplierId: null, customerId: null });
  else if (plug < 0) others.push({ accountId: equityId, debit: -plug, credit: 0, supplierId: null, customerId: null });

  for (const e of existing.rows) {
    await accountingService.reverseJournalEntry(client, { companyId, userId, journalEntryId: e.id, reason: 'Replaced by updated opening balances' });
  }
  const entry = await accountingService.postJournalEntry(client, {
    companyId, userId, entryDate: date, referenceType: 'opening_balance', description: 'Opening balances', entryNoPrefix: 'OB',
    lines: others.map((l) => ({ accountId: l.accountId, debit: l.debit, credit: l.credit, description: 'Opening balance', supplierId: l.supplierId, customerId: l.customerId })),
  });
  return { entry, openingDate: date, usedExistingDate: existing.rows.length > 0 && date !== String(openingDate).slice(0, 10) };
}

/**
 * Adds amounts to the company's single opening entry (creating it if there isn't one yet) and
 * re-balances it against Retained Earnings. Unlike addAccountToOpeningEntry this ADDS to what an
 * account already holds, so several assets of one category accumulate on the same account.
 * deltas: [{ accountId, debit, credit }]. Runs inside the caller's transaction.
 */
async function addDeltasToOpeningEntry(client, { companyId, userId, openingDate, deltas }) {
  const equityId = await accountingService.getMappedAccountId(client, companyId, 'retained_earnings');
  const existing = await client.query(
    `SELECT *, to_char(entry_date, 'YYYY-MM-DD') AS entry_date_text FROM journal_entries WHERE company_id = $1 AND reference_type = 'opening_balance' AND status <> 'reversed' ORDER BY created_at DESC`,
    [companyId]
  );
  const lines = [];
  for (const e of existing.rows) {
    const l = await client.query('SELECT account_id, debit, credit, supplier_id, customer_id FROM journal_entry_lines WHERE journal_entry_id = $1', [e.id]);
    for (const r of l.rows) lines.push({ accountId: r.account_id, debit: Number(r.debit), credit: Number(r.credit), supplierId: r.supplier_id, customerId: r.customer_id });
  }
  const date = existing.rows.length ? existing.rows[0].entry_date_text : String(openingDate).slice(0, 10);

  for (const d of deltas) {
    const idx = lines.findIndex((l) => l.accountId === d.accountId && !l.supplierId && !l.customerId);
    if (idx === -1) {
      lines.push({ accountId: d.accountId, debit: Number(d.debit) || 0, credit: Number(d.credit) || 0, supplierId: null, customerId: null });
    } else {
      const net = (lines[idx].debit - lines[idx].credit) + ((Number(d.debit) || 0) - (Number(d.credit) || 0));
      lines[idx] = { ...lines[idx], debit: net > 0 ? Math.round(net * 100) / 100 : 0, credit: net < 0 ? Math.round(-net * 100) / 100 : 0 };
    }
  }

  const others = lines.filter((l) => !(l.accountId === equityId && !l.supplierId && !l.customerId) && (l.debit > 0 || l.credit > 0));
  const plug = Math.round((others.reduce((s, l) => s + l.debit, 0) - others.reduce((s, l) => s + l.credit, 0)) * 100) / 100;
  if (plug > 0) others.push({ accountId: equityId, debit: 0, credit: plug, supplierId: null, customerId: null });
  else if (plug < 0) others.push({ accountId: equityId, debit: -plug, credit: 0, supplierId: null, customerId: null });

  for (const e of existing.rows) {
    await accountingService.reverseJournalEntry(client, { companyId, userId, journalEntryId: e.id, reason: 'Replaced by updated opening balances' });
  }
  const entry = await accountingService.postJournalEntry(client, {
    companyId, userId, entryDate: date, referenceType: 'opening_balance', description: 'Opening balances', entryNoPrefix: 'OB',
    lines: others.map((l) => ({ accountId: l.accountId, debit: l.debit, credit: l.credit, description: 'Opening balance', supplierId: l.supplierId, customerId: l.customerId })),
  });
  return { entry, openingDate: date, usedExistingDate: existing.rows.length > 0 && date !== String(openingDate).slice(0, 10) };
}

module.exports = { listOpeningBalances, setOpeningBalances, getOpeningEntry, saveOpeningEntry, addAccountToOpeningEntry, addDeltasToOpeningEntry };
