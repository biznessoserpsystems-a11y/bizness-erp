import { useEffect, useState } from 'react';
import api from '../services/api';

// Which edit/delete actions the administrator has switched on (Settings → Edit & Delete Controls).
// One shared fetch, refreshed every 30 seconds and whenever settings are saved. Actions are ON until switched off.
let cache = null;
let cachedAt = 0;
let inflight = null;
const listeners = new Set();

function publish() { listeners.forEach((fn) => fn(cache)); }

export function refreshActionControls() {
  if (!inflight) {
    inflight = api.get('/action-controls')
      .then(({ data }) => { cache = data; cachedAt = Date.now(); publish(); })
      .catch(() => {})
      .finally(() => { inflight = null; });
  }
  return inflight;
}

export function useActionControls() {
  const [data, setData] = useState(cache);
  useEffect(() => {
    listeners.add(setData);
    if (!cache || Date.now() - cachedAt > 30000) refreshActionControls();
    return () => { listeners.delete(setData); };
  }, []);
  return data;
}

// true unless the action has been switched off (and while still loading, so buttons don't flicker away).
export function useActionEnabled(key) {
  const data = useActionControls();
  return !data || data.enabled[key] !== false;
}
