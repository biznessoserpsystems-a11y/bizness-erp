import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useFinancialYear } from '../context/FinancialYearContext';

const ymd = (v) => String(v).slice(0, 10);

export default function FinancialYearBadge() {
  const { years, loaded, current, selected, setSelectedId, health } = useFinancialYear();
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const navigate = useNavigate();

  useEffect(() => {
    const close = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  if (!loaded) return null;

  const viewingOther = selected && current && selected.id !== current.id;
  let label; let tone;
  if (!selected) { label = 'No financial year'; tone = 'warn'; }
  else {
    label = `${selected.name} · ${selected.status === 'open' ? 'Open' : selected.status === 'closed' ? 'Closed' : 'Locked'}`;
    tone = health !== 'ok' || selected.status !== 'open' || viewingOther ? 'warn' : 'ok';
  }
  let hint = '';
  if (health === 'none') hint = 'Today is not inside any financial year, so new entries dated today will be refused. Create one in Financial Years.';
  else if (health === 'closed') hint = 'The period for today is closed or locked, so entries dated today may be refused.';
  else if (viewingOther) hint = `You are viewing ${selected.name}. Today falls in ${current.name}.`;
  else hint = 'New entries dated today post to this financial year.';

  const colors = tone === 'ok'
    ? { background: 'var(--color-success-bg, #e6f6ec)', color: 'var(--color-success, #12703a)', border: '1px solid var(--color-success, #12703a)' }
    : { background: 'var(--color-warning-bg, #fff4e0)', color: 'var(--color-warning, #9a5b00)', border: '1px solid var(--color-warning, #9a5b00)' };

  return (
    <div ref={ref} className="dropdown-anchor" style={{ display: 'inline-block' }}>
      <button type="button" title={hint} onClick={() => setOpen((o) => !o)}
        style={{ ...colors, borderRadius: 999, padding: '4px 12px', fontSize: 12, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap' }}>
        📅 {label} ▾
      </button>
      {open && (
        <div className="dropdown-menu" style={{ minWidth: 260, right: 0 }}>
          <div style={{ padding: '8px 12px', fontSize: 12, color: 'var(--color-text-muted)' }}>{hint}</div>
          {years.map((y) => (
            <button key={y.id} type="button" className="dropdown-menu-item"
              style={selected && y.id === selected.id ? { fontWeight: 700, color: 'var(--color-primary)' } : undefined}
              onClick={() => { setSelectedId(y.id); setOpen(false); }}>
              {y.name} <span style={{ opacity: 0.7 }}>({ymd(y.start_date)} to {ymd(y.end_date)}, {y.status}){current && y.id === current.id ? ' · today' : ''}</span>
            </button>
          ))}
          {viewingOther && <button type="button" className="dropdown-menu-item" onClick={() => { setSelectedId(null); setOpen(false); }}>Back to current year</button>}
          <button type="button" className="dropdown-menu-item" onClick={() => { setOpen(false); navigate('/admin/financial-years'); }}>Manage financial years…</button>
        </div>
      )}
    </div>
  );
}
