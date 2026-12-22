const db = require('../config/db');
const ApiError = require('../utils/ApiError');

// Every edit/delete action an administrator can switch on or off. All are ON unless switched off.
// To add one, append here, then guard its route with requireActionEnabled('<key>').
const ACTIONS = [
  { key: 'asset.edit', group: 'Fixed assets', label: 'Edit assets in the register', blurb: 'Change an asset\'s details, and its cost and category while it is not in the ledger.' },
  { key: 'asset.delete', group: 'Fixed assets', label: 'Delete assets from the register', blurb: 'Remove a wrongly entered asset. Reverses its ledger entry if it was posted.' },
  { key: 'assetCategory.edit', group: 'Fixed assets', label: 'Edit asset categories', blurb: 'Change a category\'s name, defaults and (while unused) its ledger accounts.' },
  { key: 'coa.edit', group: 'Chart of accounts', label: 'Edit accounts', blurb: 'Rename or change the details of a ledger account.' },
  { key: 'coa.delete', group: 'Chart of accounts', label: 'Delete accounts', blurb: 'Delete an account that has never been used.' },
  { key: 'compliance.edit', group: 'Compliance', label: 'Edit compliance records', blurb: 'Edit calendar items, documents, policies and incidents.' },
  { key: 'compliance.delete', group: 'Compliance', label: 'Delete compliance records', blurb: 'Delete calendar items, documents, policies and incidents.' },
  { key: 'complianceCategory.manage', group: 'Compliance', label: 'Add, rename and delete categories', blurb: 'Manage the category lists for the calendar, documents and incidents.' },
  { key: 'taxCredit.edit', group: 'Tax reports', label: 'Edit withholding tax credit certificates', blurb: 'Change a certificate recorded against corporate tax.' },
  { key: 'taxCredit.delete', group: 'Tax reports', label: 'Delete withholding tax credit certificates', blurb: 'Remove a certificate, which raises the corporate tax payable.' },
  { key: 'bank.edit', group: 'Banking', label: 'Edit bank accounts', blurb: 'Change a bank account\'s details or the ledger account it is linked to.' },
];

const keyOf = (k) => `action.${k}`;
const cache = new Map(); // companyId -> { at, map }
const TTL_MS = 10000;

async function loadMap(companyId) {
  const hit = cache.get(companyId);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.map;
  const { rows } = await db.query(`SELECT key, value FROM system_preferences WHERE company_id = $1 AND key LIKE 'action.%'`, [companyId]);
  const stored = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  const map = {};
  for (const a of ACTIONS) map[a.key] = stored[keyOf(a.key)] !== 'false';
  cache.set(companyId, { at: Date.now(), map });
  return map;
}

async function setActions(companyId, changes) {
  for (const [k, v] of Object.entries(changes)) {
    if (!ACTIONS.some((a) => a.key === k)) continue;
    await db.query(
      `INSERT INTO system_preferences (company_id, key, value) VALUES ($1, $2, $3)
       ON CONFLICT (company_id, key) DO UPDATE SET value = EXCLUDED.value`,
      [companyId, keyOf(k), v ? 'true' : 'false']
    );
  }
  cache.delete(companyId);
}

// Route guard. Place it after authenticate/requirePermission.
function requireActionEnabled(actionKey) {
  const action = ACTIONS.find((a) => a.key === actionKey);
  return async (req, res, next) => {
    try {
      const map = await loadMap(req.user.companyId);
      if (map[actionKey] === false) {
        return next(new ApiError(403, `"${action ? action.label : actionKey}" has been switched off in Settings → Edit & Delete Controls.`));
      }
      next();
    } catch (err) { next(err); }
  };
}

module.exports = { ACTIONS, loadMap, setActions, requireActionEnabled };
