import { useState } from 'react';
import { Link } from 'react-router-dom';
import { formatMoney } from './charts';

// "Today at a glance": what happened in the selected period, what needs attention, and (for a company
// that has not posted anything yet) a short setup checklist. Every tile links to the list behind it.
export default function DashboardTodayPanel({ summary, periodLabel, currency, extraAlerts = [], show = () => true }) {
  const [dismissedSetup, setDismissedSetup] = useState(() => {
    try { return localStorage.getItem('dashboard.setupDismissed') === '1'; } catch { return false; }
  });
  if (!summary) return null;
  const money = (v) => formatMoney(v, currency);
  const a = summary.activity || {};
  const att = summary.attention || {};

  const tiles = [
    a.sales && { key: 'sales', label: 'Sales invoiced', value: money(a.sales.total), sub: `${a.sales.count} invoice${a.sales.count === 1 ? '' : 's'}`, to: '/sales/invoices' },
    a.receipts && { key: 'receipts', label: 'Money received', value: money(a.receipts.total), sub: `${a.receipts.count} receipt${a.receipts.count === 1 ? '' : 's'}`, to: '/sales/payments' },
    a.purchases && { key: 'purchases', label: 'Purchases billed', value: money(a.purchases.total), sub: `${a.purchases.count} bill${a.purchases.count === 1 ? '' : 's'}`, to: '/procurement/purchase-invoices' },
    a.payments && { key: 'payments', label: 'Paid to suppliers', value: money(a.payments.total), sub: `${a.payments.count} payment${a.payments.count === 1 ? '' : 's'}`, to: '/procurement/supplier-payments' },
    a.expenses !== undefined && { key: 'expenses', label: 'Expenses', value: money(a.expenses), sub: 'Posted to expense accounts', to: '/accounting/expenses' },
  ].filter(Boolean).filter((t) => show(`today.${t.key}`));

  const attention = [
    att.overdueInvoices?.count > 0 && { text: `${att.overdueInvoices.count} overdue sales invoice${att.overdueInvoices.count === 1 ? '' : 's'} — ${money(att.overdueInvoices.total)} unpaid`, to: '/sales/invoices' },
    att.billsDue?.count > 0 && { text: `${att.billsDue.count} supplier bill${att.billsDue.count === 1 ? '' : 's'} due within 7 days or overdue — ${money(att.billsDue.total)}`, to: '/procurement/purchase-invoices' },
    ...extraAlerts,
  ].filter(Boolean);

  const b = summary.balances;
  const allZero = b && [b.bank, b.receivables, b.payables].every((v) => !v);
  const noActivity = Object.values(a).every((v) => !v || (typeof v === 'object' ? !v.total : false));
  const showSetup = allZero && noActivity && !dismissedSetup;

  return (
    <div style={{ display: 'grid', gap: 16, marginBottom: 16 }}>
      {tiles.length > 0 && (
        <div className="card">
          <div className="card-header"><h2>{periodLabel} at a glance</h2></div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12 }}>
            {tiles.map((t) => (
              <Link key={t.key} to={t.to} className="kpi-card kpi-card-link" style={{ textDecoration: 'none' }}>
                <div className="kpi-label">{t.label}</div>
                <div className="kpi-value">{t.value}</div>
                <div className="kpi-footer" style={{ color: 'var(--color-text-muted)', fontSize: 11.5 }}>{t.sub}</div>
              </Link>
            ))}
          </div>
        </div>
      )}

      {show('attention') && (
        <div className="card">
          <div className="card-header"><h2>Needs attention</h2></div>
          {attention.length === 0 ? (
            <p className="dashboard-empty-note">Nothing overdue or due soon.</p>
          ) : (
            <ul className="alert-list">
              {attention.map((al, i) => (
                <li key={i} className="alert-item-row">
                  <Link to={al.to} className="alert-item"><span>{al.text}</span></Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {showSetup && (
        <div className="card">
          <div className="card-header">
            <h2>Get your books started</h2>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => { try { localStorage.setItem('dashboard.setupDismissed', '1'); } catch { /* storage unavailable */ } setDismissedSetup(true); }}>Hide</button>
          </div>
          <p style={{ fontSize: 13, color: 'var(--color-text-muted)', marginBottom: 8 }}>Balances show GHS 0.00 until the ledger has entries. A good order:</p>
          <ol style={{ fontSize: 13, paddingLeft: 18, lineHeight: 1.9 }}>
            <li><Link to="/accounting/chart-of-accounts">Set GL Mappings</Link> (receivables, payables, sales, cash)</li>
            <li><Link to="/accounting/banking">Add your bank accounts</Link> with their opening balances</li>
            <li><Link to="/procurement/suppliers">Add suppliers</Link> and <Link to="/sales/customers">customers</Link></li>
            <li><Link to="/accounting/opening-balances">Enter opening balances</Link> (including what each supplier and customer owes)</li>
          </ol>
        </div>
      )}
    </div>
  );
}
