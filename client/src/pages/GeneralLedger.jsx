import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import DashboardLayout from '../layouts/DashboardLayout';
import api from '../services/api';
import { useFinancialYear } from '../context/FinancialYearContext';

export default function GeneralLedger() {
  // The dashboard links here with ?account=<id> to open that account's ledger directly.
  const [searchParams] = useSearchParams();
  const linkedAccount = searchParams.get('account') || '';
  const [tab, setTab] = useState(linkedAccount ? 'ledger' : 'trial-balance');

  return (
    <DashboardLayout title="General Ledger" breadcrumb={[{ label: 'Accounting & Finance', to: '/accounting' }, { label: 'General Ledger' }]}>
      <div className="toolbar">
        <button className={tab === 'trial-balance' ? 'btn btn-primary' : 'btn btn-secondary'} style={{ width: 'auto' }} onClick={() => setTab('trial-balance')}>Trial Balance</button>
        <button className={tab === 'ledger' ? 'btn btn-primary' : 'btn btn-secondary'} style={{ width: 'auto' }} onClick={() => setTab('ledger')}>Account Ledger</button>
      </div>
      {tab === 'trial-balance' && <TrialBalance />}
      {tab === 'ledger' && <AccountLedger initialAccountId={linkedAccount} />}
    </DashboardLayout>
  );
}

function TrialBalance() {
  const [data, setData] = useState(null);
  const { selected: fy, current: fyCurrent } = useFinancialYear();
  const [asOf, setAsOf] = useState('');
  // Viewing a past year: show the trial balance at that year's end. Otherwise leave it as 'now'.
  useEffect(() => {
    if (fy && fyCurrent && fy.id !== fyCurrent.id) setAsOf(String(fy.end_date).slice(0, 10)); else setAsOf('');
  }, [fy, fyCurrent]);

  function load() {
    const q = asOf ? `?asOf=${asOf}` : '';
    api.get(`/trial-balance${q}`).then(({ data }) => setData(data));
  }

  useEffect(load, [asOf]);

  if (!data) return <div className="card"><p>Loading...</p></div>;

  return (
    <div className="card">
      <div className="card-header">
        <h2>Trial balance {data.isBalanced ? <span className="badge badge-success">balanced</span> : <span className="badge badge-danger">out of balance</span>}</h2>
        <input type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} style={{ padding: '6px 8px', border: '1px solid var(--color-border)', borderRadius: 6 }} />
      </div>
      <table>
        <thead><tr><th>Code</th><th>Account</th><th>Type</th><th>Debit</th><th>Credit</th></tr></thead>
        <tbody>
          {data.lines.map((l) => (
            <tr key={l.id}>
              <td>{l.account_code}</td>
              <td>{l.account_name}</td>
              <td style={{ textTransform: 'capitalize' }}>{l.account_type}</td>
              <td>{Number(l.debit_balance) > 0 ? `GHS ${Number(l.debit_balance).toFixed(2)}` : ''}</td>
              <td>{Number(l.credit_balance) > 0 ? `GHS ${Number(l.credit_balance).toFixed(2)}` : ''}</td>
            </tr>
          ))}
          {data.lines.length === 0 && <tr><td colSpan={5} style={{ textAlign: 'center', color: 'var(--color-text-muted)' }}>No account activity yet.</td></tr>}
        </tbody>
        <tfoot>
          <tr style={{ fontWeight: 700, borderTop: '2px solid var(--color-border)' }}>
            <td colSpan={3}>Totals</td>
            <td>GHS {data.totalDebitBalances.toFixed(2)}</td>
            <td>GHS {data.totalCreditBalances.toFixed(2)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function AccountLedger({ initialAccountId = '' }) {
  const [accounts, setAccounts] = useState([]);
  const [accountId, setAccountId] = useState(initialAccountId);
  const [data, setData] = useState(null);
  const [bySupplier, setBySupplier] = useState(null);
  const [supplierId, setSupplierId] = useState('');
  const [byCustomer, setByCustomer] = useState(null);
  const [customerId, setCustomerId] = useState('');

  useEffect(() => {
    api.get('/chart-of-accounts').then(({ data }) => setAccounts(data));
  }, []);

  // Choosing a different account clears the supplier filter and reloads the supplier breakdown.
  useEffect(() => {
    setSupplierId('');
    setCustomerId('');
    if (!accountId) { setBySupplier(null); setByCustomer(null); return; }
    api.get(`/ledger/${accountId}/by-customer`).then(({ data }) => setByCustomer(data)).catch(() => setByCustomer(null));
    api.get(`/ledger/${accountId}/by-supplier`).then(({ data }) => setBySupplier(data)).catch(() => setBySupplier(null));
  }, [accountId]);

  useEffect(() => {
    if (!accountId) { setData(null); return; }
    api.get(`/ledger/${accountId}`, { params: { ...(supplierId ? { supplierId } : {}), ...(customerId ? { customerId } : {}) } }).then(({ data }) => setData(data));
  }, [accountId, supplierId, customerId]);

  // Supplier columns and the breakdown only appear for accounts that have supplier-tagged lines (Accounts Payable).
  const hasSuppliers = Boolean(bySupplier?.rows.some((r) => r.supplierId));
  const hasCustomers = Boolean(byCustomer?.rows.some((r) => r.customerId));

  return (
    <div className="card">
      <div className="card-header">
        <h2>Account ledger</h2>
        <select value={accountId} onChange={(e) => setAccountId(e.target.value)} style={{ width: 320, padding: '6px 8px', border: '1px solid var(--color-border)', borderRadius: 6 }}>
          <option value="">Select an account</option>
          {accounts.map((a) => <option key={a.id} value={a.id}>{a.account_code} — {a.account_name}</option>)}
        </select>
      </div>

      {!data ? (
        <p style={{ color: 'var(--color-text-muted)' }}>Choose an account to view its ledger.</p>
      ) : (
        <>
          <p style={{ fontSize: 14, marginBottom: 12 }}>
            <strong>{data.account.account_code} — {data.account.account_name}</strong> · Closing balance: GHS {Number(data.closingBalance).toFixed(2)}
            {(supplierId || customerId) && <> (this {supplierId ? 'supplier' : 'customer'} only)</>}
          </p>

          {hasSuppliers && (
            <>
              <h3 style={{ fontSize: 14, margin: '12px 0 6px' }}>Balance by supplier</h3>
              <table style={{ marginBottom: 16 }}>
                <thead><tr><th>Supplier</th><th>Debit</th><th>Credit</th><th>Balance</th><th></th></tr></thead>
                <tbody>
                  {bySupplier.rows.map((r) => (
                    <tr key={r.supplierId || 'none'}>
                      <td>{r.supplierId ? `${r.supplierCode} — ${r.supplierName}` : <em>Not assigned to a supplier (manual journals, opening balances)</em>}</td>
                      <td>{r.debit > 0 ? r.debit.toFixed(2) : ''}</td>
                      <td>{r.credit > 0 ? r.credit.toFixed(2) : ''}</td>
                      <td>GHS {r.balance.toFixed(2)}</td>
                      <td>{r.supplierId && <button className="btn btn-secondary btn-sm" onClick={() => setSupplierId(supplierId === r.supplierId ? '' : r.supplierId)}>{supplierId === r.supplierId ? 'Show all' : 'View ledger'}</button>}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot><tr style={{ fontWeight: 700 }}><td colSpan={3}>Total (equals the account balance)</td><td colSpan={2}>GHS {bySupplier.total.toFixed(2)}</td></tr></tfoot>
              </table>
            </>
          )}

          {hasCustomers && (
            <>
              <h3 style={{ fontSize: 14, margin: '12px 0 6px' }}>Balance by customer</h3>
              <table style={{ marginBottom: 16 }}>
                <thead><tr><th>Customer</th><th>Debit</th><th>Credit</th><th>Balance</th><th></th></tr></thead>
                <tbody>
                  {byCustomer.rows.map((r) => (
                    <tr key={r.customerId || 'none'}>
                      <td>{r.customerId ? `${r.customerCode} — ${r.customerName}` : <em>Not assigned to a customer (manual journals, opening balances)</em>}</td>
                      <td>{r.debit > 0 ? r.debit.toFixed(2) : ''}</td>
                      <td>{r.credit > 0 ? r.credit.toFixed(2) : ''}</td>
                      <td>GHS {r.balance.toFixed(2)}</td>
                      <td>{r.customerId && <button className="btn btn-secondary btn-sm" onClick={() => setCustomerId(customerId === r.customerId ? '' : r.customerId)}>{customerId === r.customerId ? 'Show all' : 'View ledger'}</button>}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot><tr style={{ fontWeight: 700 }}><td colSpan={3}>Total (equals the account balance)</td><td colSpan={2}>GHS {byCustomer.total.toFixed(2)}</td></tr></tfoot>
              </table>
            </>
          )}

          <table>
            <thead><tr><th>Date</th><th>Entry #</th>{hasCustomers && <th>Customer</th>}{hasSuppliers && <th>Supplier</th>}<th>Description</th><th>Debit</th><th>Credit</th><th>Running balance</th></tr></thead>
            <tbody>
              {data.lines.map((l) => (
                <tr key={l.id}>
                  <td>{new Date(l.entry_date).toLocaleDateString()}</td>
                  <td>{l.entry_no}</td>
                  {hasCustomers && <td>{l.customer_name || '—'}</td>}
                  {hasSuppliers && <td>{l.supplier_name || '—'}</td>}
                  <td>{l.entry_description || l.description || '—'}</td>
                  <td>{Number(l.debit) > 0 ? Number(l.debit).toFixed(2) : ''}</td>
                  <td>{Number(l.credit) > 0 ? Number(l.credit).toFixed(2) : ''}</td>
                  <td>GHS {Number(l.running_balance).toFixed(2)}</td>
                </tr>
              ))}
              {data.lines.length === 0 && <tr><td colSpan={6 + (hasSuppliers ? 1 : 0) + (hasCustomers ? 1 : 0)} style={{ textAlign: 'center', color: 'var(--color-text-muted)' }}>No transactions on this account.</td></tr>}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}
