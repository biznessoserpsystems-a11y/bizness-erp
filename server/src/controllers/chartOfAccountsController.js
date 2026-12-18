const db = require('../config/db');
const ApiError = require('../utils/ApiError');
const asyncHandler = require('../utils/asyncHandler');
const accountingService = require('../services/accountingService');
const { recordAudit } = require('../middleware/auditLog');

const listAccounts = asyncHandler(async (req, res) => {
  const { rows } = await db.query(
    `SELECT coa.*, parent.account_name AS parent_account_name
     FROM chart_of_accounts coa
     LEFT JOIN chart_of_accounts parent ON parent.id = coa.parent_account_id
     WHERE coa.company_id = $1 ORDER BY coa.account_code`,
    [req.user.companyId]
  );
  res.json(rows);
});

const createAccount = asyncHandler(async (req, res) => {
  const { accountCode, accountName, accountType, accountSubtype, parentAccountId, description } = req.body;
  if (!accountCode || !accountName || !accountType) throw new ApiError(400, 'accountCode, accountName, and accountType are required');
  if (!accountingService.NORMAL_BALANCE[accountType]) throw new ApiError(400, 'accountType must be one of: asset, liability, equity, revenue, expense');

  const existing = await db.query('SELECT id FROM chart_of_accounts WHERE company_id = $1 AND account_code = $2', [req.user.companyId, accountCode]);
  if (existing.rows.length) throw new ApiError(409, 'An account with this code already exists');

  const { rows } = await db.query(
    `INSERT INTO chart_of_accounts (company_id, account_code, account_name, account_type, account_subtype, normal_balance, parent_account_id, description)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [req.user.companyId, accountCode, accountName, accountType, accountSubtype || null, accountingService.NORMAL_BALANCE[accountType], parentAccountId || null, description || null]
  );

  await recordAudit({ companyId: req.user.companyId, userId: req.user.id, action: 'CREATE', entityType: 'chart_of_accounts', entityId: rows[0].id, newValues: { accountCode, accountName }, ip: req.ip });
  res.status(201).json(rows[0]);
});

// PATCH /chart-of-accounts/:id
// Editable: code, name, type, subtype, parent, description, active flag.
// Guards that keep the books consistent:
//  - system accounts (wired to GL mappings) keep their code and type;
//  - an account can't be deactivated while a GL mapping points at it;
//  - the type (and so the normal balance) can only change before the account has any postings;
//  - a parent can't be the account itself or one of its own descendants.
const updateAccount = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const body = req.body;

  const found = await db.query('SELECT * FROM chart_of_accounts WHERE id = $1 AND company_id = $2', [id, req.user.companyId]);
  if (!found.rows.length) throw new ApiError(404, 'Account not found');
  const account = found.rows[0];

  const next = {
    code: body.accountCode !== undefined ? String(body.accountCode).trim() : account.account_code,
    name: body.accountName !== undefined ? String(body.accountName).trim() : account.account_name,
    type: body.accountType !== undefined ? body.accountType : account.account_type,
    subtype: body.accountSubtype !== undefined ? (body.accountSubtype || null) : account.account_subtype,
    parent: 'parentAccountId' in body ? (body.parentAccountId || null) : account.parent_account_id,
    description: body.description !== undefined ? (body.description || null) : account.description,
    active: body.isActive !== undefined ? Boolean(body.isActive) : account.is_active,
  };
  if (!next.code) throw new ApiError(400, 'Account code cannot be empty');
  if (!next.name) throw new ApiError(400, 'Account name cannot be empty');

  if (next.code !== account.account_code) {
    if (account.is_system_account) throw new ApiError(400, `Account ${account.account_code} is a system account, so its code cannot be changed.`);
    const dup = await db.query('SELECT id FROM chart_of_accounts WHERE company_id = $1 AND account_code = $2 AND id <> $3', [req.user.companyId, next.code, id]);
    if (dup.rows.length) throw new ApiError(409, 'Another account already uses this code');
  }

  let normalBalance = account.normal_balance;
  if (next.type !== account.account_type) {
    if (!accountingService.NORMAL_BALANCE[next.type]) throw new ApiError(400, 'accountType must be one of: asset, liability, equity, revenue, expense');
    if (account.is_system_account) throw new ApiError(400, `Account ${account.account_code} is a system account, so its type cannot be changed.`);
    const posted = await db.query('SELECT 1 FROM journal_entry_lines WHERE account_id = $1 LIMIT 1', [id]);
    const opening = await db.query('SELECT 1 FROM opening_balances WHERE account_id = $1 LIMIT 1', [id]);
    if (posted.rows.length || opening.rows.length) {
      throw new ApiError(409, 'This account already has transactions, so its type cannot be changed. Create a new account instead and move the balance with a journal entry.');
    }
    normalBalance = accountingService.NORMAL_BALANCE[next.type];
  }

  if (!next.active && account.is_active) {
    const mapped = await db.query('SELECT mapping_key FROM gl_account_mappings WHERE account_id = $1 AND company_id = $2', [id, req.user.companyId]);
    if (mapped.rows.length) {
      throw new ApiError(409, `This account is used as ${mapped.rows.map((m) => m.mapping_key).join(', ')} in GL Mappings. Point that mapping at another account before deactivating it.`);
    }
  }

  if (next.parent) {
    if (next.parent === id) throw new ApiError(400, 'An account cannot be its own parent');
    let cursor = next.parent;
    for (let depth = 0; cursor && depth < 50; depth += 1) {
      const p = await db.query('SELECT id, parent_account_id FROM chart_of_accounts WHERE id = $1 AND company_id = $2', [cursor, req.user.companyId]);
      if (!p.rows.length) throw new ApiError(404, 'Parent account not found');
      if (p.rows[0].parent_account_id === id) throw new ApiError(400, 'That parent is already under this account, which would create a loop');
      cursor = p.rows[0].parent_account_id;
    }
  }

  const { rows } = await db.query(
    `UPDATE chart_of_accounts SET account_code = $1, account_name = $2, account_type = $3, normal_balance = $4, account_subtype = $5,
       parent_account_id = $6, description = $7, is_active = $8, updated_at = NOW()
     WHERE id = $9 AND company_id = $10 RETURNING *`,
    [next.code, next.name, next.type, normalBalance, next.subtype, next.parent, next.description, next.active, id, req.user.companyId]
  );

  await recordAudit({
    companyId: req.user.companyId, userId: req.user.id, action: 'UPDATE', entityType: 'chart_of_accounts', entityId: id,
    oldValues: { accountCode: account.account_code, accountName: account.account_name, accountType: account.account_type, isActive: account.is_active },
    newValues: body, ip: req.ip,
  });
  res.json(rows[0]);
});

// Asks Postgres for every column that references chart_of_accounts(id)
// through a foreign key (single-column or composite), so deleting an account
// can check each one for existing usage. Reading the catalog instead of
// keeping a hand-written table list means a module added later that stores
// account ids is covered automatically rather than silently skipped.
async function findAccountReferences(client) {
  const { rows } = await client.query(
    `SELECT con.conrelid::regclass::text AS table_name, quote_ident(att.attname) AS column_name
     FROM pg_constraint con
     JOIN LATERAL unnest(con.conkey, con.confkey) AS k(child_attnum, parent_attnum) ON TRUE
     JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = k.child_attnum
     JOIN pg_attribute patt ON patt.attrelid = con.confrelid AND patt.attnum = k.parent_attnum AND patt.attname = 'id'
     WHERE con.contype = 'f' AND con.confrelid = 'public.chart_of_accounts'::regclass`
  );
  return rows;
}

// DELETE /chart-of-accounts/:id
// Only an account that has never been used can be deleted. An account with
// posted journal lines can't be removed without orphaning them and breaking
// the ledger and trial balance, and unlike a petty cash voucher there is no
// reversing entry that makes that safe. Anything in use is refused with a
// message to deactivate it instead (the existing PATCH with isActive: false).
const deleteAccount = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const client = await db.getClient();
  try {
    await client.query('BEGIN');

    const result = await client.query('SELECT * FROM chart_of_accounts WHERE id = $1 AND company_id = $2 FOR UPDATE', [id, req.user.companyId]);
    if (!result.rows.length) throw new ApiError(404, 'Account not found');
    const account = result.rows[0];

    if (account.is_system_account) {
      throw new ApiError(400, `Account ${account.account_code} is a system account that other modules post to, so it cannot be deleted. Deactivate it instead.`);
    }

    const references = await findAccountReferences(client);
    for (const ref of references) {
      // table_name and column_name come from the Postgres catalog (already
      // quoted by regclass / quote_ident), never from user input.
      const used = await client.query(`SELECT 1 FROM ${ref.table_name} WHERE ${ref.column_name} = $1 LIMIT 1`, [id]);
      if (used.rows.length) {
        const isSelfReference = ref.table_name.replace('public.', '') === 'chart_of_accounts';
        const reason = isSelfReference ? 'it has sub-accounts under it' : 'it is already used in the books or in a setting';
        throw new ApiError(409, `Account ${account.account_code} cannot be deleted because ${reason}. Deactivate it instead so history stays intact.`);
      }
    }

    await client.query('DELETE FROM chart_of_accounts WHERE id = $1', [id]);
    await client.query('COMMIT');

    await recordAudit({
      companyId: req.user.companyId, userId: req.user.id, action: 'DELETE', entityType: 'chart_of_accounts', entityId: id,
      oldValues: { accountCode: account.account_code, accountName: account.account_name }, ip: req.ip,
    });
    res.status(204).send();
  } catch (err) {
    await client.query('ROLLBACK');
    // A foreign-key violation here means something started using the account
    // between the usage check and the delete.
    if (err.code === '23503') throw new ApiError(409, 'This account is in use and cannot be deleted. Deactivate it instead.');
    throw err;
  } finally {
    client.release();
  }
});

// GET /gl-mappings
const listMappings = asyncHandler(async (req, res) => {
  const { rows } = await db.query(
    `SELECT m.mapping_key, m.account_id, coa.account_code, coa.account_name
     FROM gl_account_mappings m JOIN chart_of_accounts coa ON coa.id = m.account_id
     WHERE m.company_id = $1`,
    [req.user.companyId]
  );
  res.json(rows);
});

// PUT /gl-mappings/:mappingKey  { accountId }
const setMapping = asyncHandler(async (req, res) => {
  const { mappingKey } = req.params;
  const { accountId } = req.body;
  if (!accountId) throw new ApiError(400, 'accountId is required');

  const account = await db.query('SELECT id FROM chart_of_accounts WHERE id = $1 AND company_id = $2', [accountId, req.user.companyId]);
  if (!account.rows.length) throw new ApiError(404, 'Account not found');

  const { rows } = await db.query(
    `INSERT INTO gl_account_mappings (company_id, mapping_key, account_id) VALUES ($1,$2,$3)
     ON CONFLICT (company_id, mapping_key) DO UPDATE SET account_id = EXCLUDED.account_id
     RETURNING *`,
    [req.user.companyId, mappingKey, accountId]
  );
  res.json(rows[0]);
});

// POST /accounting/setup-defaults — seeds standard chart of accounts + mappings (safe to re-run)
const setupDefaults = asyncHandler(async (req, res) => {
  const client = await db.getClient();
  try {
    await client.query('BEGIN');
    await accountingService.seedDefaultChartOfAccounts(client, req.user.companyId);
    await client.query('COMMIT');
    res.json({ message: 'Default chart of accounts and GL mappings are set up.' });
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
});

module.exports = { listAccounts, createAccount, updateAccount, deleteAccount, listMappings, setMapping, setupDefaults };
