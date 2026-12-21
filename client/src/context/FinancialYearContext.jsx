import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import api from '../services/api';
import { useAuth } from './AuthContext';
import { setActiveFinancialYear } from '../components/DateRangeFilter';

const FinancialYearContext = createContext(null);
const FALLBACK = { years: [], loaded: false, current: null, selected: null, setSelectedId() {}, health: 'ok', reload() {} };
const KEY = (userId) => `bizness-os:fy-selected:${userId || 'anon'}`;
const ymd = (v) => String(v).slice(0, 10);
const todayStr = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

export function FinancialYearProvider({ children }) {
  const { user } = useAuth();
  const [years, setYears] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [selectedId, setSelectedIdState] = useState(null);

  const load = useCallback(() => {
    api.get('/financial-years').then(({ data }) => setYears(data)).catch(() => setYears([])).finally(() => setLoaded(true));
  }, []);
  useEffect(() => { if (user) load(); }, [user, load]);
  useEffect(() => {
    if (!user) return;
    try { setSelectedIdState(localStorage.getItem(KEY(user.id))); } catch { setSelectedIdState(null); }
  }, [user]);

  const today = todayStr();
  // The year that contains today's date, i.e. where new transactions dated today land.
  const current = useMemo(() => years.find((y) => ymd(y.start_date) <= today && today <= ymd(y.end_date)) || null, [years, today]);
  const selected = useMemo(() => years.find((y) => y.id === selectedId) || current || years[0] || null, [years, selectedId, current]);

  useEffect(() => {
    setActiveFinancialYear(selected ? { name: selected.name, from: ymd(selected.start_date), to: ymd(selected.end_date) } : null);
  }, [selected]);

  function setSelectedId(id) {
    setSelectedIdState(id);
    try { if (id) localStorage.setItem(KEY(user?.id), id); else localStorage.removeItem(KEY(user?.id)); } catch { /* ignore */ }
  }

  // 'ok' | 'closed' (today's period/year is closed or locked) | 'none' (today is in no financial year)
  let health = 'ok';
  if (loaded && !current) health = 'none';
  else if (current) {
    const period = (current.periods || []).find((p) => ymd(p.start_date) <= today && today <= ymd(p.end_date));
    if (current.status !== 'open' || (period && period.status !== 'open')) health = 'closed';
  }

  return (
    <FinancialYearContext.Provider value={{ years, loaded, current, selected, setSelectedId, health, reload: load }}>
      {children}
    </FinancialYearContext.Provider>
  );
}

export function useFinancialYear() {
  // Outside the provider (isolated tests, previews) behave as "no financial year data" rather than crash.
  return useContext(FinancialYearContext) || FALLBACK;
}
