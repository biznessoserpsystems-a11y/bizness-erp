import { useEffect, useMemo, useState } from 'react';
import DashboardLayout from '../layouts/DashboardLayout';
import api from '../services/api';

const TYPE_ORDER = ['asset', 'liability', 'equity', 'revenue', 'expense'];
const TYPE_LABEL = { asset: 'Assets', liability: 'Liabilities', equity: 'Equity', revenue: 'Revenue', expense: 'Expenses' };

function fmt(n) {
  return Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export default function OpeningBalances() {
  const [accounts, setAccounts] = useState([]);
  const [values, setValues] = useState({}); // accountId -> { debit, credit } as strings
  const [openingDate, setOpeningDate] = useState('');
  const [existing, setExisting] = useState(null);
  const [legacyRowCount, setLegacyRowCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  function load() {
    setLoading(true);
    Promise.all([api.get('/chart-of-accounts'), api.get('/opening-balance-entry')])
      .then(([a, o]) => {
        setAccounts(a.data.filter((acc) => acc.is_active !== false));
        const next = {};
        for (const l of o.data.lines) {
          next[l.account_id] = {
            debit: Number(l.debit) > 0 ? String(Number(l.debit)) : '',
            credit: Number(l.credit) > 0 ? String(Number(l.credit)) : '',
          };
        }
        setValues(next);
        setExisting(o.data.entry);
        setLegacyRowCount(o.data.legacyRowCount);
        if (o.data.entry) setOpeningDate(String(o.data.entry.entry_date).slice(0, 10));
      })
      .catch((err) => setError(err.response?.data?.error || 'Failed to load opening balances'))
      .finally(() => setLoading(false));
  }

  useEffect(load, []);

  function setField(accountId, field, value) {
    setValues((prev) => {
      const current = prev[accountId] || { debit: '', credit: '' };
      // A line is either a debit or a credit: typing in one clears the other.
      const next = field === 'debit' ? { debit: value, credit: value ? '' : current.credit } : { credit: value, debit: value ? '' : current.debit };
      return { ...prev, [accountId]: next };
    });
  }

  const totals = useMemo(() => {
    let debit = 0;
    let credit = 0;
    let used = 0;
    for (const v of Object.values(values)) {
      const d = Number(v.debit) || 0;
      const c = Number(v.credit) || 0;
      debit += d;
      credit += c;
      if (d > 0 || c > 0) used += 1;
    }
    return { debit, credit, used, difference: Math.round((debit - credit) * 100) / 100 };
  }, [values]);

  const grouped = useMemo(() => TYPE_ORDER.map((type) => ({
    type, rows: accounts.filter((a) => a.account_type === type).sort((a, b) => String(a.account_code).localeCompare(String(b.account_code), undefined, { numeric: true })),
  })).filter((g) => g.rows.length), [accounts]);

  const canSave = openingDate && totals.used >= 2 && totals.difference === 0 && !saving;

  async function handleSave() {
    setError('');
    setMessage('');
    setSaving(true);
    try {
      const lines = Object.entries(values)
        .map(([accountId, v]) => ({ accountId, debit: Number(v.debit) || 0, credit: Number(v.credit) || 0 }))
        .filter((l) => l.debit > 0 || l.credit > 0);
      await api.put('/opening-balance-entry', { openingDate, lines });
      setMessage('Opening balances saved and posted to the ledger.');
      load();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to save opening balances');
    } finally {
      setSaving(false);
    }
  }

  return (
    <DashboardLayout title="Opening Balances" breadcrumb={[{ label: 'Accounting & Finance', to: '/accounting' }, { label: 'Opening Balances' }]}>
      {error && <div className="error-banner">{error}</div>}
      {message && <div className="error-banner" style={{ background: '#E6F4EA', color: '#1E6B35', borderColor: '#BFE0C8' }}>{message}</div>}
      {legacyRowCount > 0 && (
        <div className="error-banner" style={{ background: '#FBF1DE', color: '#8A5B08', borderColor: '#EEDBAE' }}>
          This company also has {legacyRowCount} opening balance row(s) saved the old way. They are added to the financial statements on top of what you enter here, so they would be counted twice. Ask support to clear them before using this page.
        </div>
      )}

      <div className="card">
        <div className="card-header">
          <h2>Opening position</h2>
        </div>
        <p style={{ fontSize: 13, color: 'var(--color-text-muted)', marginBottom: 12 }}>
          Enter each account's balance on the day you start using the system. Put assets and expenses in <strong>Debit</strong>; liabilities, equity and revenue in <strong>Credit</strong>.
          The totals must be equal before you can save. Saving posts one journal entry on the opening date. Saving again replaces the previous entry and keeps it in the history as reversed.
          {existing && <> Current entry: <strong>{existing.entry_no}</strong>.</>}
        </p>
        <div className="form-group" style={{ maxWidth: 220 }}>
          <label>Opening date</label>
          <input type="date" value={openingDate} onChange={(e) => setOpeningDate(e.target.value)} required />
        </div>

        {loading ? <p>Loading...</p> : accounts.length === 0 ? (
          <p>No accounts yet. Set up your Chart of Accounts first.</p>
        ) : (
          <table>
            <thead><tr><th style={{ width: 110 }}>Code</th><th>Account</th><th style={{ width: 160 }}>Debit (GHS)</th><th style={{ width: 160 }}>Credit (GHS)</th></tr></thead>
            <tbody>
              {grouped.map((g) => (
                <GroupRows key={g.type} group={g} values={values} setField={setField} />
              ))}
            </tbody>
            <tfoot>
              <tr style={{ fontWeight: 700 }}>
                <td colSpan={2}>Totals</td>
                <td>{fmt(totals.debit)}</td>
                <td>{fmt(totals.credit)}</td>
              </tr>
              <tr>
                <td colSpan={2}>Difference</td>
                <td colSpan={2} style={{ color: totals.difference === 0 ? 'var(--color-success)' : 'var(--color-danger, #B3261E)', fontWeight: 600 }}>
                  {totals.difference === 0 ? 'Balanced' : `${fmt(Math.abs(totals.difference))} ${totals.difference > 0 ? 'more debit than credit' : 'more credit than debit'}`}
                </td>
              </tr>
            </tfoot>
          </table>
        )}

        <div className="modal-actions" style={{ marginTop: 16 }}>
          <button className="btn btn-primary" style={{ width: 'auto' }} disabled={!canSave} onClick={handleSave}>
            {saving ? 'Saving...' : existing ? 'Replace opening balances' : 'Save opening balances'}
          </button>
        </div>
        <p style={{ fontSize: 12, color: 'var(--color-text-muted)', marginTop: 8 }}>
          Customer and supplier balances: enter the control totals here (Accounts Receivable and Accounts Payable), but also create dated invoices for each customer or supplier so they can be paid off. Stock quantities are entered under Inventory.
        </p>
      </div>
    </DashboardLayout>
  );
}

function GroupRows({ group, values, setField }) {
  return (
    <>
      <tr><td colSpan={4} style={{ background: '#F7F4EC', fontWeight: 700 }}>{TYPE_LABEL[group.type]}</td></tr>
      {group.rows.map((a) => {
        const v = values[a.id] || { debit: '', credit: '' };
        return (
          <tr key={a.id}>
            <td>{a.account_code}</td>
            <td>{a.account_name}</td>
            <td><input type="number" step="0.01" min="0" value={v.debit} onChange={(e) => setField(a.id, 'debit', e.target.value)} style={{ width: '100%', padding: '6px 8px', border: '1px solid var(--color-border)', borderRadius: 6 }} /></td>
            <td><input type="number" step="0.01" min="0" value={v.credit} onChange={(e) => setField(a.id, 'credit', e.target.value)} style={{ width: '100%', padding: '6px 8px', border: '1px solid var(--color-border)', borderRadius: 6 }} /></td>
          </tr>
        );
      })}
    </>
  );
}
