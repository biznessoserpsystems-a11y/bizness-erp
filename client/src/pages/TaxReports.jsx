import { useEffect, useState } from 'react';
import DashboardLayout from '../layouts/DashboardLayout';
import api from '../services/api';
import ExportMenu from '../components/ExportMenu';
import DateRangeFilter, { resolveDateRange } from '../components/DateRangeFilter';
import { useActionEnabled } from '../context/ActionControls';

const TABS = [
  { key: 'vat', label: 'VAT Summary' },
  { key: 'paye', label: 'PAYE Summary' },
];

export default function TaxReports() {
  const [tab, setTab] = useState('vat');

  return (
    <DashboardLayout title="Tax Reports">
      <div className="toolbar">
        {TABS.map((t) => (
          <button key={t.key} className={tab === t.key ? 'btn btn-primary' : 'btn btn-secondary'} style={{ width: 'auto' }} onClick={() => setTab(t.key)}>{t.label}</button>
        ))}
      </div>
      {tab === 'vat' && <VatSummary />}
      {tab === 'paye' && <PayeSummary />}
    </DashboardLayout>
  );
}

const money = (n) => `GHS ${Number(n).toLocaleString(undefined, { minimumFractionDigits: 2 })}`;

function VatSummary() {
  const [rangeMode, setRangeMode] = useState('this_year');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const { from, to } = resolveDateRange(rangeMode, customFrom, customTo);
  const [citRate, setCitRate] = useState('25');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  function load() {
    const rate = citRate === '' ? 25 : citRate;
    api.get(`/tax-reports/vat-summary?from=${from}&to=${to}&citRate=${rate}`)
      .then(({ data }) => { setData(data); setError(''); })
      .catch((err) => setError(err.response?.data?.error || 'Could not load the report'));
  }

  useEffect(load, [from, to, citRate]);

  return (
    <div className="card">
      <div className="statement-header">
        <h2 className="statement-title">VAT, NHIL &amp; GETFund Summary</h2>
        <div className="statement-actions">
          <DateRangeFilter
            mode={rangeMode}
            onModeChange={setRangeMode}
            customFrom={customFrom}
            customTo={customTo}
            onCustomChange={(f, t) => { setCustomFrom(f); setCustomTo(t); }}
          />
          {data && <ExportMenu path="/tax-reports/vat-summary" params={{ from, to, citRate: citRate === '' ? 25 : citRate }} filename={`vat-summary-${from}-to-${to}`} />}
        </div>
      </div>
      <p style={{ fontSize: 12.5, color: 'var(--color-text-muted)', marginTop: -8 }}>
        Under the VAT Act, 2025 (Act 1151), effective 1 January 2026, VAT (15%), NHIL (2.5%), and GETFund Levy (2.5%) are all calculated on the same base — a combined 20% — and NHIL/GETFund paid on purchases are now creditable input tax, just like VAT.
      </p>

      {error && <p style={{ color: 'var(--color-danger, #b42318)' }}>{error}</p>}
      {!data ? <p>{error ? '' : 'Loading...'}</p> : (
        <>
          <div className="kpi-grid">
            <div className="kpi-card">
              <div className="kpi-label">Output Tax (charged on sales)</div>
              <div className="kpi-value">{money(data.totals.totalOutputVat)}</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">Input Tax (paid on purchases)</div>
              <div className="kpi-value">{money(data.totals.totalInputVat)}</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">{data.totals.netVatPayable >= 0 ? 'Net VAT, NHIL & GETFund' : 'Net VAT Credit'}</div>
              <div className="kpi-value">{money(Math.abs(data.totals.netVatPayable))}</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">Corporate Tax less WHT credits (TCC)</div>
              <div className="kpi-value">{money(data.corporateTax.payable)}</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">{data.totals.netPayableToGra >= 0 ? 'Net Payable to GRA' : 'Net Credit'}</div>
              <div className="kpi-value">{money(Math.abs(data.totals.netPayableToGra))}</div>
            </div>
          </div>

          <CorporateTaxCard corporate={data.corporateTax} citRate={citRate} onRateChange={setCitRate} from={from} to={to} onChanged={load} />

          <div className="card" style={{ marginTop: 0 }}>
            <h2>Net position by component</h2>
            <table>
              <thead><tr><th>Component</th><th>Rate</th><th>Output</th><th>Input</th><th>Net</th></tr></thead>
              <tbody>
                <tr>
                  <td>VAT</td><td>15%</td>
                  <td>{money(data.totals.outputComponents.vat)}</td>
                  <td>{money(data.totals.inputComponents.vat)}</td>
                  <td>{money(data.totals.netComponents.vat)}</td>
                </tr>
                <tr>
                  <td>NHIL</td><td>2.5%</td>
                  <td>{money(data.totals.outputComponents.nhil)}</td>
                  <td>{money(data.totals.inputComponents.nhil)}</td>
                  <td>{money(data.totals.netComponents.nhil)}</td>
                </tr>
                <tr>
                  <td>GETFund Levy</td><td>2.5%</td>
                  <td>{money(data.totals.outputComponents.getfund)}</td>
                  <td>{money(data.totals.inputComponents.getfund)}</td>
                  <td>{money(data.totals.netComponents.getfund)}</td>
                </tr>
              </tbody>
            </table>
            <p style={{ fontSize: 11.5, color: 'var(--color-text-muted)', marginTop: 8, marginBottom: 0 }}>
              Components are computed from each document's tax total, split by the fixed statutory ratio (15 : 2.5 : 2.5) — exact for tax charged at the standard combined 20% rate.
            </p>
          </div>

          <table className="statement-table">
            <tbody>
              <tr className="statement-section-row"><td colSpan={3}>Output Tax — Sales Invoices</td></tr>
              <tr className="statement-subheader-row"><td>Invoice #</td><td>Customer</td><td style={{ textAlign: 'right' }}>Tax</td></tr>
              {data.output.map((r) => (
                <tr className="statement-line-row" key={r.doc_no}><td>{r.doc_no}</td><td>{r.party_name}</td><td className="statement-amount">{money(r.tax_amount)}</td></tr>
              ))}
              {data.output.length === 0 && <tr><td colSpan={3} style={{ textAlign: 'center', color: 'var(--color-text-muted)' }}>No sales invoices in range.</td></tr>}
              <tr className="statement-total-row"><td colSpan={2}>Total Output Tax</td><td className="statement-amount">{money(data.totals.totalOutputVat)}</td></tr>

              <tr className="statement-section-row"><td colSpan={3}>Input Tax — Purchase Invoices</td></tr>
              <tr className="statement-subheader-row"><td>Invoice #</td><td>Supplier</td><td style={{ textAlign: 'right' }}>Tax</td></tr>
              {data.input.map((r) => (
                <tr className="statement-line-row" key={r.doc_no}><td>{r.doc_no}</td><td>{r.party_name}</td><td className="statement-amount">{money(r.tax_amount)}</td></tr>
              ))}
              {data.input.length === 0 && <tr><td colSpan={3} style={{ textAlign: 'center', color: 'var(--color-text-muted)' }}>No purchase invoices in range.</td></tr>}
              <tr className="statement-total-row"><td colSpan={2}>Total Input Tax</td><td className="statement-amount">{money(data.totals.totalInputVat)}</td></tr>

              <tr className="statement-total-row">
                <td colSpan={2}>{data.totals.netVatPayable >= 0 ? 'Net VAT, NHIL & GETFund payable' : 'Net VAT credit'}</td>
                <td className="statement-amount">{money(Math.abs(data.totals.netVatPayable))}</td>
              </tr>

              <tr className="statement-section-row"><td colSpan={3}>Corporate Income Tax less Withholding Tax Credits (TCC)</td></tr>
              <tr className="statement-line-row"><td colSpan={2}>Profit before tax (from the ledger)</td><td className="statement-amount">{money(data.corporateTax.profitBeforeTax)}</td></tr>
              <tr className="statement-line-row"><td colSpan={2}>Corporate income tax at {data.corporateTax.rate}%</td><td className="statement-amount">{money(data.corporateTax.corporateTax)}</td></tr>
              <tr className="statement-line-row"><td colSpan={2}>Less: withholding tax credits collected ({data.corporateTax.certificateCount})</td><td className="statement-amount">({money(data.corporateTax.whtCredits)})</td></tr>
              <tr className="statement-total-row"><td colSpan={2}>Corporate tax payable after credits</td><td className="statement-amount">{money(data.corporateTax.payable)}</td></tr>
              {data.corporateTax.excessCredit > 0 && (
                <tr className="statement-line-row"><td colSpan={2}>Excess credits carried forward (not netted off VAT)</td><td className="statement-amount">{money(data.corporateTax.excessCredit)}</td></tr>
              )}

              <tr className="statement-grand-total-row">
                <td colSpan={2}>{data.totals.netPayableToGra >= 0 ? 'Net Payable to GRA' : 'Net Credit (carried forward)'}</td>
                <td className="statement-amount">{money(Math.abs(data.totals.netPayableToGra))}</td>
              </tr>
            </tbody>
          </table>

          {data.filingNote && (
            <div className="card" style={{ background: 'var(--color-bg)', fontSize: 12.5, color: 'var(--color-text-muted)' }}>
              {data.filingNote}
            </div>
          )}
        </>
      )}
    </div>
  );
}

const EMPTY_CERT = { certificateNo: '', issuerName: '', certificateDate: '', amount: '', notes: '' };

function CorporateTaxCard({ corporate, citRate, onRateChange, from, to, onChanged }) {
  const canEdit = useActionEnabled('taxCredit.edit');
  const canDelete = useActionEnabled('taxCredit.delete');
  const [certs, setCerts] = useState([]);
  const [form, setForm] = useState(EMPTY_CERT);
  const [editingId, setEditingId] = useState(null);
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState('');

  function loadCerts() {
    api.get(`/tax-reports/wht-certificates?from=${from}&to=${to}`).then(({ data }) => setCerts(data.certificates)).catch(() => {});
  }
  useEffect(loadCerts, [from, to, corporate.whtCredits]);

  function startEdit(c) {
    setEditingId(c.id);
    setForm({ certificateNo: c.certificate_no, issuerName: c.issuer_name || '', certificateDate: String(c.certificate_date).slice(0, 10), amount: String(Number(c.amount)), notes: c.notes || '' });
    setOpen(true);
  }

  async function save(e) {
    e.preventDefault();
    setMsg('');
    try {
      if (editingId) await api.patch(`/tax-reports/wht-certificates/${editingId}`, form);
      else await api.post('/tax-reports/wht-certificates', form);
      setForm(EMPTY_CERT); setEditingId(null); setOpen(false);
      onChanged();
    } catch (err) {
      setMsg(err.response?.data?.error || 'Could not save the certificate');
    }
  }

  async function remove(c) {
    if (!window.confirm(`Delete certificate ${c.certificate_no}? Corporate tax payable will go up by ${money(c.amount)}.`)) return;
    try { await api.delete(`/tax-reports/wht-certificates/${c.id}`); onChanged(); }
    catch (err) { setMsg(err.response?.data?.error || 'Could not delete the certificate'); }
  }

  return (
    <div className="card" style={{ marginTop: 0 }}>
      <div className="card-header">
        <h2>Corporate tax less withholding tax credits (TCC)</h2>
        <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13 }}>
          Corporate tax rate %
          <input type="number" min="0" max="100" step="0.5" value={citRate} onChange={(e) => onRateChange(e.target.value)} style={{ width: 80 }} />
        </label>
      </div>
      <p style={{ fontSize: 12.5, color: 'var(--color-text-muted)', marginTop: -8 }}>
        Corporate tax is the rate above applied to profit before tax from the ledger (revenue less all expenses except income tax expense). Withholding tax credit certificates collected from customers in the period are deducted. Only a positive balance is added to Net Payable to GRA; excess credits are carried forward.
      </p>
      <table>
        <tbody>
          <tr><td>Profit before tax</td><td className="statement-amount">{money(corporate.profitBeforeTax)}</td></tr>
          <tr><td>Corporate income tax at {corporate.rate}%</td><td className="statement-amount">{money(corporate.corporateTax)}</td></tr>
          <tr><td>Less: withholding tax credits collected</td><td className="statement-amount">({money(corporate.whtCredits)})</td></tr>
          <tr><td><strong>Corporate tax payable after credits</strong></td><td className="statement-amount"><strong>{money(corporate.payable)}</strong></td></tr>
        </tbody>
      </table>

      <div style={{ marginTop: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <strong>Withholding tax credit certificates ({certs.length})</strong>
        <button className="btn btn-secondary" style={{ width: 'auto' }} onClick={() => { setOpen(!open); setEditingId(null); setForm(EMPTY_CERT); setMsg(''); }}>{open ? 'Close' : 'Add certificate'}</button>
      </div>

      {open && (
        <form onSubmit={save} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 8, marginTop: 8 }}>
          <input placeholder="Certificate no." value={form.certificateNo} onChange={(e) => setForm({ ...form, certificateNo: e.target.value })} required />
          <input placeholder="Issued by (customer)" value={form.issuerName} onChange={(e) => setForm({ ...form, issuerName: e.target.value })} />
          <input type="date" value={form.certificateDate} onChange={(e) => setForm({ ...form, certificateDate: e.target.value })} required />
          <input type="number" min="0.01" step="0.01" placeholder="Amount" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} required />
          <input placeholder="Notes" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          <button className="btn btn-primary" style={{ width: 'auto' }} type="submit">{editingId ? 'Save changes' : 'Record certificate'}</button>
        </form>
      )}
      {msg && <p style={{ color: 'var(--color-danger, #b42318)', fontSize: 13 }}>{msg}</p>}

      {certs.length > 0 && (
        <table style={{ marginTop: 8 }}>
          <thead><tr><th>Certificate</th><th>Issued by</th><th>Date</th><th>Amount</th><th /></tr></thead>
          <tbody>
            {certs.map((c) => (
              <tr key={c.id}>
                <td>{c.certificate_no}</td>
                <td>{c.customer_name || c.issuer_name || '—'}</td>
                <td>{String(c.certificate_date).slice(0, 10)}</td>
                <td>{money(c.amount)}</td>
                <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                  {canEdit && <button className="btn btn-secondary" style={{ width: 'auto', marginRight: 6 }} onClick={() => startEdit(c)}>Edit</button>}
                  {canDelete && <button className="btn btn-secondary" style={{ width: 'auto' }} onClick={() => remove(c)}>Delete</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function PayeSummary() {
  const [rangeMode, setRangeMode] = useState('this_year');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const { from, to } = resolveDateRange(rangeMode, customFrom, customTo);
  const [data, setData] = useState(null);

  function load() {
    api.get(`/tax-reports/paye-summary?from=${from}&to=${to}`).then(({ data }) => setData(data));
  }

  useEffect(load, [from, to]);

  return (
    <div className="card">
      <div className="card-header">
        <h2>PAYE & Statutory Deductions Summary</h2>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <DateRangeFilter
            mode={rangeMode}
            onModeChange={setRangeMode}
            customFrom={customFrom}
            customTo={customTo}
            onCustomChange={(f, t) => { setCustomFrom(f); setCustomTo(t); }}
          />
          {data && <ExportMenu path="/tax-reports/paye-summary" params={{ from, to }} filename={`paye-summary-${from}-to-${to}`} />}
        </div>
      </div>
      <p style={{ fontSize: 12.5, color: 'var(--color-text-muted)', marginTop: -8 }}>
        PAYE withheld from employees by payroll run. SSNIT employee contributions are shown alongside since they're filed together in practice.
      </p>

      {!data ? <p>Loading...</p> : (
        <>
          <div className="kpi-grid">
            <div className="kpi-card">
              <div className="kpi-label">Total PAYE withheld</div>
              <div className="kpi-value">{money(data.totals.totalPaye)}</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">Total SSNIT (employee)</div>
              <div className="kpi-value">{money(data.totals.totalSsnitEmployee)}</div>
            </div>
          </div>

          <table>
            <thead><tr><th>Period</th><th>Status</th><th>Gross Pay</th><th>PAYE</th><th>SSNIT (Employee)</th></tr></thead>
            <tbody>
              {data.runs.map((r) => (
                <tr key={r.payroll_run_id}>
                  <td>{r.period_year}-{String(r.period_month).padStart(2, '0')}</td>
                  <td><span className={`badge ${r.status === 'paid' ? 'badge-success' : 'badge-neutral'}`}>{r.status}</span></td>
                  <td>{money(r.total_gross)}</td>
                  <td>{money(r.total_paye)}</td>
                  <td>{money(r.total_ssnit_employee)}</td>
                </tr>
              ))}
              {data.runs.length === 0 && <tr><td colSpan={5} style={{ textAlign: 'center', color: 'var(--color-text-muted)' }}>No payroll runs in range.</td></tr>}
            </tbody>
          </table>

          {data.filingNote && (
            <div className="card" style={{ background: 'var(--color-bg)', fontSize: 12.5, color: 'var(--color-text-muted)' }}>
              {data.filingNote}
            </div>
          )}
        </>
      )}
    </div>
  );
}
