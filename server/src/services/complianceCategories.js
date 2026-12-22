const db = require('../config/db');
const ApiError = require('../utils/ApiError');

// Where each kind of category is used, and how long its code may be (the column width).
const SCOPES = {
  calendar: { table: 'compliance_calendar_items', column: 'category', max: 30, noun: 'calendar items' },
  document: { table: 'compliance_documents', column: 'document_type', max: 50, noun: 'documents' },
  incident: { table: 'compliance_incidents', column: 'incident_type', max: 30, noun: 'incidents' },
};

// Starting lists. They are copied into the company's own table the first time it is used,
// after which every entry can be renamed, switched off or deleted like a custom one.
const DEFAULTS = {
  calendar: [
    ['tax_filing', 'Tax Filing'], ['labour_law', 'Labour Law'], ['epa', 'EPA'], ['fda', 'FDA'],
    ['business_operating_permit', 'Business Operating Permit'], ['property_rate', 'Property Rate'],
    ['business_registration', 'Business Registration'], ['ssnit_filing', 'SSNIT Filing'], ['other', 'Other'],
  ],
  document: [
    ['work_permit', 'Work Permit'], ['professional_license', 'Professional License'], ['ssnit_certificate', 'SSNIT Certificate'],
    ['background_check', 'Background Check'], ['drug_test', 'Drug Test'], ['business_license', 'Business License'], ['other', 'Other'],
  ],
  incident: [
    ['grievance', 'Grievance'], ['disciplinary', 'Disciplinary'], ['safety_incident', 'Safety Incident'],
    ['harassment_complaint', 'Harassment Complaint'], ['other', 'Other'],
  ],
};

function assertScope(scope) {
  if (!SCOPES[scope]) throw new ApiError(400, `scope must be one of: ${Object.keys(SCOPES).join(', ')}`);
}

async function ensureDefaults(companyId, scope) {
  assertScope(scope);
  const have = await db.query('SELECT 1 FROM compliance_categories WHERE company_id = $1 AND scope = $2 LIMIT 1', [companyId, scope]);
  if (have.rows.length) return;
  for (const [code, label] of DEFAULTS[scope]) {
    await db.query(
      `INSERT INTO compliance_categories (company_id, scope, code, label, is_builtin) VALUES ($1,$2,$3,$4,TRUE) ON CONFLICT DO NOTHING`,
      [companyId, scope, code, label]
    );
  }
}

async function list(companyId, scope) {
  await ensureDefaults(companyId, scope);
  const { table, column } = SCOPES[scope];
  const { rows } = await db.query(
    `SELECT c.id, c.scope, c.code, c.label, c.is_active, c.is_builtin,
            (SELECT COUNT(*)::int FROM ${table} t WHERE t.company_id = c.company_id AND t.${column} = c.code) AS in_use
     FROM compliance_categories c WHERE c.company_id = $1 AND c.scope = $2 ORDER BY c.label`,
    [companyId, scope]
  );
  return rows;
}

// A value being saved must be an active category. A record that keeps its current value is always fine,
// even if that category has since been switched off.
async function assertValid(companyId, scope, code, currentCode) {
  if (code === undefined || code === null) return;
  if (currentCode !== undefined && code === currentCode) return;
  await ensureDefaults(companyId, scope);
  const { rows } = await db.query(
    'SELECT 1 FROM compliance_categories WHERE company_id = $1 AND scope = $2 AND code = $3 AND is_active', [companyId, scope, code]);
  if (!rows.length) throw new ApiError(400, 'That category does not exist or has been switched off. Pick one from the list, or add it under Manage categories.');
}

function slugify(label, max) {
  const s = String(label).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  return (s || 'category').slice(0, max - 3);
}

async function create(companyId, scope, label) {
  assertScope(scope);
  const clean = String(label || '').trim();
  if (!clean) throw new ApiError(400, 'A name is required');
  await ensureDefaults(companyId, scope);
  const dup = await db.query('SELECT 1 FROM compliance_categories WHERE company_id = $1 AND scope = $2 AND lower(label) = lower($3)', [companyId, scope, clean]);
  if (dup.rows.length) throw new ApiError(409, 'A category with that name already exists');
  const base = slugify(clean, SCOPES[scope].max);
  let code = base; let n = 2;
  for (;;) {
    const taken = await db.query('SELECT 1 FROM compliance_categories WHERE company_id = $1 AND scope = $2 AND code = $3', [companyId, scope, code]);
    if (!taken.rows.length) break;
    code = `${base}_${n++}`;
  }
  const { rows } = await db.query(
    'INSERT INTO compliance_categories (company_id, scope, code, label) VALUES ($1,$2,$3,$4) RETURNING *', [companyId, scope, code, clean]);
  return rows[0];
}

async function update(companyId, id, { label, isActive }) {
  const cur = await db.query('SELECT * FROM compliance_categories WHERE id = $1 AND company_id = $2', [id, companyId]);
  if (!cur.rows.length) throw new ApiError(404, 'Category not found');
  const c = cur.rows[0];
  const clean = label === undefined ? null : String(label).trim();
  if (label !== undefined && !clean) throw new ApiError(400, 'A name is required');
  if (clean && clean.toLowerCase() !== c.label.toLowerCase()) {
    const dup = await db.query('SELECT 1 FROM compliance_categories WHERE company_id = $1 AND scope = $2 AND lower(label) = lower($3) AND id <> $4', [companyId, c.scope, clean, id]);
    if (dup.rows.length) throw new ApiError(409, 'A category with that name already exists');
  }
  const { rows } = await db.query(
    'UPDATE compliance_categories SET label = COALESCE($1,label), is_active = COALESCE($2,is_active) WHERE id = $3 RETURNING *',
    [clean, typeof isActive === 'boolean' ? isActive : null, id]);
  return rows[0];
}

async function remove(companyId, id) {
  const cur = await db.query('SELECT * FROM compliance_categories WHERE id = $1 AND company_id = $2', [id, companyId]);
  if (!cur.rows.length) throw new ApiError(404, 'Category not found');
  const c = cur.rows[0];
  const { table, column, noun } = SCOPES[c.scope];
  const used = await db.query(`SELECT COUNT(*)::int AS n FROM ${table} WHERE company_id = $1 AND ${column} = $2`, [companyId, c.code]);
  if (used.rows[0].n > 0) throw new ApiError(409, `${used.rows[0].n} ${noun} use this category. Rename it or switch it off instead of deleting it.`);
  await db.query('DELETE FROM compliance_categories WHERE id = $1', [id]);
}

module.exports = { SCOPES, list, assertValid, create, update, remove };
