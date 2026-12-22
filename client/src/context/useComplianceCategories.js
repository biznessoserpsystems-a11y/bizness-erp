import { useCallback, useEffect, useState } from 'react';
import api from '../services/api';

const pretty = (code) => String(code || '').split('_').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');

// The category list for one compliance area ('calendar' | 'document' | 'incident').
// `active` fills dropdowns; `labelOf` turns a stored code into its current name (falls back to a tidied code).
export function useComplianceCategories(scope) {
  const [all, setAll] = useState([]);
  const reload = useCallback(() => {
    api.get('/compliance-categories', { params: { scope } }).then(({ data }) => setAll(data)).catch(() => {});
  }, [scope]);
  useEffect(() => { reload(); }, [reload]);
  const labelOf = useCallback((code) => all.find((c) => c.code === code)?.label || pretty(code), [all]);
  return { all, active: all.filter((c) => c.is_active), labelOf, reload };
}
