import { useEffect, useMemo, useState } from 'react';

const selectStyle = { width: '100%', padding: '6px 8px', border: '1px solid var(--color-border)', borderRadius: 6 };

function label(a) {
  return `${a.account_code} — ${a.account_name}`;
}

function byCode(a, b) {
  return String(a.account_code).localeCompare(String(b.account_code), undefined, { numeric: true });
}

/**
 * Account picker that follows the Chart of Accounts hierarchy.
 * Pick a parent account and a second dropdown appears with its sub-accounts; keep going
 * while the chosen account has sub-accounts. onChange only receives an account id once a
 * posting-level account (one with no active sub-accounts) is chosen, otherwise ''.
 *
 *   accounts  every account the picker may use (children are looked up here)
 *   groups    optional [{ label, accounts }] to group the top-level list (optgroups)
 */
export default function AccountSelect({ accounts, groups, value, onChange, required = true, placeholder = 'Select account', style }) {
  const byId = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  const childrenOf = useMemo(() => {
    const map = new Map();
    for (const a of accounts) {
      if (a.is_active === false || !a.parent_account_id || !byId.has(a.parent_account_id)) continue;
      if (!map.has(a.parent_account_id)) map.set(a.parent_account_id, []);
      map.get(a.parent_account_id).push(a);
    }
    for (const list of map.values()) list.sort(byCode);
    return map;
  }, [accounts, byId]);

  const isRoot = (a) => a.is_active !== false && (!a.parent_account_id || !byId.has(a.parent_account_id));
  const rootGroups = (groups || [{ label: '', accounts }]).map((g) => ({ label: g.label, accounts: g.accounts.filter(isRoot).sort(byCode) }));

  function chainFor(id) {
    const chain = [];
    let cursor = id ? byId.get(id) : null;
    for (let depth = 0; cursor && depth < 20; depth += 1) {
      chain.unshift(cursor.id);
      cursor = cursor.parent_account_id ? byId.get(cursor.parent_account_id) : null;
    }
    return chain;
  }

  const [chain, setChain] = useState(() => chainFor(value));

  const effective = (c) => {
    const last = c[c.length - 1];
    return last && !(childrenOf.get(last) || []).length ? last : '';
  };

  // Follow outside changes (editing an existing record, form reset) without losing a half-made choice.
  useEffect(() => {
    if ((value || '') !== effective(chain)) setChain(chainFor(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, accounts]);

  function pick(level, id) {
    const next = id ? [...chain.slice(0, level), id] : chain.slice(0, level);
    setChain(next);
    onChange(effective(next));
  }

  const last = chain[chain.length - 1];
  const needsMore = last && (childrenOf.get(last) || []).length > 0;
  const levels = needsMore ? chain.length + 1 : chain.length;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {Array.from({ length: Math.max(levels, 1) }).map((_, level) => {
        if (level === 0) {
          return (
            <select key={0} value={chain[0] || ''} onChange={(e) => pick(0, e.target.value)} style={style || selectStyle} required={required}>
              <option value="">{placeholder}</option>
              {rootGroups.map((g) => (g.label ? (
                g.accounts.length > 0 && <optgroup key={g.label} label={g.label}>{g.accounts.map((a) => <option key={a.id} value={a.id}>{label(a)}</option>)}</optgroup>
              ) : g.accounts.map((a) => <option key={a.id} value={a.id}>{label(a)}</option>)))}
            </select>
          );
        }
        const parent = byId.get(chain[level - 1]);
        return (
          <select key={level} value={chain[level] || ''} onChange={(e) => pick(level, e.target.value)} style={style || selectStyle} required>
            <option value="">Select sub-account of {parent?.account_name}</option>
            {(childrenOf.get(chain[level - 1]) || []).map((a) => <option key={a.id} value={a.id}>{label(a)}</option>)}
          </select>
        );
      })}
    </div>
  );
}
