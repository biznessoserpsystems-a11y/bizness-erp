import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ResponsiveContainer, ComposedChart, Bar, Line, XAxis, YAxis, Tooltip, CartesianGrid, Legend, PieChart, Pie, Cell } from 'recharts';
import DashboardLayout from '../layouts/DashboardLayout';
import DateRangeFilter, { resolveDateRange } from '../components/DateRangeFilter';
import LiveIndicator from '../components/LiveIndicator';
import { useAuth } from '../context/AuthContext';
import { formatMoney } from '../components/charts';
import api from '../services/api';
import '../executive-dashboard.css';

const BLUE = '#2563eb'; const GREEN = '#16a34a'; const AMBER = '#f59e0b'; const PURPLE = '#7c3aed';
const todayIso = () => { const d = new Date(); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
const compact = (v) => { const n = Math.abs(v); if (n >= 1e6) return `${(v / 1e6).toFixed(1)}M`; if (n >= 1e3) return `${Math.round(v / 1e3)}k`; return String(Math.round(v)); };

function Kpi({ tone, icon, label, kpi, money }) {
  const bars = [10, 16, 22, 30];
  return (
    <div className={`exec-kpi ${tone}`}>
      <div className="exec-kpi-icon">{icon}</div>
      <div>
        <div className="exec-kpi-label">{label}</div>
        <div className="exec-kpi-value">{kpi ? money(kpi.value) : 'No access'}</div>
        {kpi && (
          <div className="exec-kpi-change">
            {kpi.change === null || kpi.change === undefined ? 'No prior-year data' : `${kpi.change >= 0 ? '▲' : '▼'} ${kpi.change >= 0 ? '+' : ''}${kpi.change}% vs last year`}
          </div>
        )}
      </div>
      <div className="exec-kpi-bars" aria-hidden="true">{bars.map((h, i) => <i key={i} style={{ height: h }} />)}</div>
    </div>
  );
}

export default function ExecutiveDashboard() {
  const { user } = useAuth();
  const [rangeMode, setRangeMode] = useState('financial_year');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [months, setMonths] = useState(12);
  const [company, setCompany] = useState(null);
  const [data, setData] = useState(null);
  const [trend, setTrend] = useState(null);
  const [today, setToday] = useState(null);
  const [approvals, setApprovals] = useState(null);
  const [tasks, setTasks] = useState(null);
  const [lastUpdated, setLastUpdated] = useState(null);
  const [failed, setFailed] = useState(false);

  const range = resolveDateRange(rangeMode, customFrom, customTo);
  const currency = company?.base_currency || 'GHS';
  const money = (v) => formatMoney(v, currency);

  useEffect(() => { api.get('/company').then(({ data: c }) => setCompany(c)).catch(() => {}); }, []);
  useEffect(() => {
    api.get('/workflow-instances/my-approvals').then(({ data: d }) => setApprovals(d)).catch(() => setApprovals([]));
    api.get('/tasks?assignedTo=me&status=open').then(({ data: d }) => setTasks(d)).catch(() => setTasks([]));
    const t = todayIso();
    api.get('/dashboard/summary', { params: { from: t, to: t } }).then(({ data: d }) => setToday(d)).catch(() => setToday(null));
  }, []);

  useEffect(() => {
    let off = false;
    setFailed(false);
    api.get('/dashboard/executive', { params: { from: range.from, to: range.to, months } })
      .then(({ data: d }) => { if (!off) { setData(d); setTrend(d.trend); setLastUpdated(new Date()); } })
      .catch(() => { if (!off) setFailed(true); });
    return () => { off = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rangeMode, customFrom, customTo, months]);

  const k = data?.kpis;
  const summary = data?.summary;
  const donut = useMemo(() => {
    if (!summary) return [];
    return [
      { name: 'Sales', value: Math.max(summary.sales || 0, 0), color: BLUE },
      { name: 'Purchases', value: Math.max(summary.purchases || 0, 0), color: GREEN },
      { name: 'Net profit', value: Math.max(summary.netProfit || 0, 0), color: AMBER },
    ].filter((d) => d.value > 0);
  }, [summary]);
  const donutTotal = donut.reduce((s, d) => s + d.value, 0);

  const insight = (() => {
    if (!k?.sales) return 'Pick a period to see how the business is moving.';
    if (k.sales.change === null || k.sales.change === undefined) return 'There is no matching period last year yet, so there is nothing to compare against.';
    const dir = k.sales.change >= 0 ? 'up' : 'down';
    let s = `Sales are ${dir} ${Math.abs(k.sales.change)}% compared with the same period last year.`;
    if (k.netProfit && k.netProfit.change !== null && k.netProfit.change !== undefined) s += ` Net profit is ${k.netProfit.change >= 0 ? 'up' : 'down'} ${Math.abs(k.netProfit.change)}%.`;
    return s;
  })();

  const act = today?.activity || {};
  const glance = [
    { t: 'Sales invoiced', v: act.sales?.total, s: act.sales ? `${act.sales.count} invoices` : null, icon: '🛒', c: GREEN },
    { t: 'Money received', v: act.receipts?.total, s: act.receipts ? `${act.receipts.count} receipts` : null, icon: '💳', c: BLUE },
    { t: 'Purchases billed', v: act.purchases?.total, s: act.purchases ? `${act.purchases.count} bills` : null, icon: '📦', c: PURPLE },
    { t: 'Paid to suppliers', v: act.payments?.total, s: act.payments ? `${act.payments.count} payments` : null, icon: '💸', c: AMBER },
  ].filter((g) => g.v !== undefined);

  return (
    <DashboardLayout
      title="Executive Dashboard"
      subtitle={`Welcome back, ${user?.firstName || ''} ${user?.lastName || ''}!`.trim()}
      breadcrumb={[{ label: 'Home', to: '/' }]}
      actions={(
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <DateRangeFilter mode={rangeMode} onModeChange={setRangeMode} customFrom={customFrom} customTo={customTo} onCustomChange={(f, t) => { setCustomFrom(f); setCustomTo(t); }} />
          <Link to="/dashboard/classic" className="btn btn-secondary btn-sm" style={{ width: 'auto' }} title="The detailed dashboard with every widget">Classic view</Link>
          <LiveIndicator lastUpdated={lastUpdated} />
        </div>
      )}
    >
      <div className="exec-wrap">
        {failed && <div className="exec-card exec-empty">Could not load the dashboard numbers. Refresh to try again, or open the Classic view.</div>}

        <div className="exec-kpis">
          <Kpi tone="blue" icon="💰" label="Total Sales / Revenue" kpi={k?.sales} money={money} />
          <Kpi tone="green" icon="🛒" label="Total Purchases" kpi={k?.purchases} money={money} />
          <Kpi tone="purple" icon="📈" label="Gross Profit" kpi={k?.grossProfit} money={money} />
          <Kpi tone="amber" icon="🪙" label="Net Profit" kpi={k?.netProfit} money={money} />
        </div>

        <div className="exec-grid">
          <div className="exec-col">
            <div className="exec-card">
              <div className="exec-card-head">
                <h2>📊 Business Performance Trend</h2>
                <div className="exec-toggle" role="group" aria-label="Trend period">
                  {[12, 6, 3, 1].map((m) => <button key={m} type="button" className={months === m ? 'on' : ''} onClick={() => setMonths(m)}>{m}M</button>)}
                </div>
              </div>
              <div style={{ height: 300 }}>
                {!trend ? <div className="exec-empty">Loading…</div> : (
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={trend} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e7e0d2" vertical={false} />
                      <XAxis dataKey="label" tick={{ fontSize: 12 }} interval={months === 1 ? 4 : 0} />
                      <YAxis tick={{ fontSize: 12 }} tickFormatter={compact} width={48} />
                      <Tooltip formatter={(v) => money(v)} />
                      <Legend />
                      <Bar dataKey="sales" name="Sales" fill={BLUE} radius={[4, 4, 0, 0]} />
                      <Bar dataKey="purchases" name="Purchases" fill={GREEN} radius={[4, 4, 0, 0]} />
                      <Line dataKey="profit" name="Profit" type="monotone" stroke={AMBER} strokeWidth={3} dot={{ r: 3 }} />
                    </ComposedChart>
                  </ResponsiveContainer>
                )}
              </div>
              <div className="exec-note">Sales and purchases are invoiced totals. Profit is revenue less expenses from the ledger.</div>
            </div>

            {glance.length > 0 && (
              <div className="exec-card">
                <div className="exec-card-head"><h2>🗓 Today at a Glance</h2></div>
                <div className="exec-today">
                  {glance.map((g) => (
                    <div key={g.t} className="exec-today-item">
                      <div className="exec-today-icon" style={{ background: g.c }}>{g.icon}</div>
                      <div><div className="t">{g.t}</div><div className="v">{money(g.v)}</div><div className="s">{g.s}</div></div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="exec-two">
              {data?.topCustomers && (
                <div className="exec-card">
                  <div className="exec-card-head"><h2>👥 Top Customers</h2><Link className="exec-link" to="/sales/customers">View All →</Link></div>
                  {data.topCustomers.length === 0 ? <p className="exec-empty">No sales in this period yet.</p> : (
                    <table className="exec-table">
                      <thead><tr><th>#</th><th>Customer</th><th className="r">Sales</th><th className="r">%</th></tr></thead>
                      <tbody>
                        {data.topCustomers.map((c, i) => (
                          <tr key={c.id}><td>{i + 1}</td><td><Link className="exec-link" to={`/sales/customers/${c.id}`}>{c.name}</Link></td><td className="r">{money(c.total)}</td><td className="r">{c.share}%</td></tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              )}
              {data?.inventory && (
                <div className="exec-card">
                  <div className="exec-card-head"><h2>📦 Inventory Status</h2><Link className="exec-link" to="/inventory/workspace">View Inventory →</Link></div>
                  <div className="exec-donut-row">
                    <div style={{ width: 130, height: 130, position: 'relative' }}>
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie data={[{ v: data.inventory.healthyPct || 0 }, { v: 100 - (data.inventory.healthyPct || 0) }]} dataKey="v" innerRadius={42} outerRadius={60} startAngle={90} endAngle={-270} stroke="none">
                            <Cell fill={GREEN} /><Cell fill="#f3e7c4" />
                          </Pie>
                        </PieChart>
                      </ResponsiveContainer>
                      <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', fontWeight: 800, fontSize: 20 }}>{data.inventory.healthyPct === null ? '—' : `${data.inventory.healthyPct}%`}</div>
                    </div>
                    <div className="exec-legend">
                      <div><span>Total items</span><b>{data.inventory.total}</b></div>
                      <div><span>Low stock</span><b style={{ color: '#b9790a' }}>{data.inventory.lowStock}</b></div>
                      <div><span>Out of stock</span><b style={{ color: '#b3261e' }}>{data.inventory.outOfStock}</b></div>
                    </div>
                  </div>
                  <div className="exec-note">The ring shows items in healthy stock.</div>
                </div>
              )}
            </div>
          </div>

          <div className="exec-col">
            <div className="exec-card exec-approvals">
              <h2>✅ Approvals</h2>
              <div className="exec-count">{approvals === null ? '…' : approvals.length}</div>
              <div className="exec-sub">waiting on your decision</div>
              <Link className="exec-btn" to="/workflows">Review Approvals →</Link>
            </div>

            <div className="exec-card">
              <div className="exec-card-head"><h2>☑ Tasks</h2><Link className="exec-link" to="/tasks">View All →</Link></div>
              {tasks === null ? <p className="exec-empty">Loading…</p> : tasks.length === 0 ? <p className="exec-empty">No open tasks assigned to you.</p> : (
                <ul className="exec-list">
                  {tasks.slice(0, 4).map((t) => <li key={t.id}><span>{t.title}</span>{t.due_date && <span className="exec-note">{String(t.due_date).slice(0, 10)}</span>}</li>)}
                </ul>
              )}
            </div>

            {summary && (
              <div className="exec-card">
                <div className="exec-card-head"><h2>🥧 Financial Summary</h2></div>
                {donut.length === 0 ? <p className="exec-empty">Nothing to show for this period yet.</p> : (
                  <div className="exec-donut-row">
                    <div style={{ width: 130, height: 130, position: 'relative' }}>
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart><Pie data={donut} dataKey="value" innerRadius={42} outerRadius={60} stroke="none">{donut.map((d) => <Cell key={d.name} fill={d.color} />)}</Pie></PieChart>
                      </ResponsiveContainer>
                    </div>
                    <div className="exec-legend">
                      {donut.map((d) => (
                        <div key={d.name}><span><i className="exec-dot" style={{ background: d.color }} />{d.name}</span><b>{Math.round((d.value / donutTotal) * 1000) / 10}%</b></div>
                      ))}
                    </div>
                  </div>
                )}
                <div className="exec-note">Share of sales, purchases and net profit for the selected period.</div>
              </div>
            )}

            <div className="exec-card exec-insight">
              <h2>💡 Business Insight</h2>
              <p>{insight}</p>
            </div>
          </div>
        </div>
      </div>
    </DashboardLayout>
  );
}
