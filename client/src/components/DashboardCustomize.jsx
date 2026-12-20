import { useEffect, useRef, useState } from 'react';

// Lets each user hide dashboard cards they don't need. The choice is remembered in this browser, per user.
export default function DashboardCustomize({ items, hidden, onToggle, onReset }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    const close = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);
  return (
    <div ref={ref} className="dropdown-anchor" style={{ display: 'inline-block' }}>
      <button type="button" className="btn btn-secondary btn-sm" style={{ width: 'auto' }} onClick={() => setOpen((o) => !o)}>⚙ Customize</button>
      {open && (
        <div className="dropdown-menu" style={{ minWidth: 230, maxHeight: 360, overflowY: 'auto', padding: 10 }}>
          <div style={{ fontSize: 12, color: 'var(--color-text-muted)', marginBottom: 6 }}>Show these cards</div>
          {items.map((it) => (
            <label key={it.key} style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, padding: '3px 0', cursor: 'pointer' }}>
              <input type="checkbox" checked={!hidden.includes(it.key)} onChange={() => onToggle(it.key)} /> {it.label}
            </label>
          ))}
          <button type="button" className="btn btn-secondary btn-sm" style={{ marginTop: 8, width: '100%' }} onClick={onReset}>Show all</button>
        </div>
      )}
    </div>
  );
}
