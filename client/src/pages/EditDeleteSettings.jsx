import { useEffect, useState } from 'react';
import DashboardLayout from '../layouts/DashboardLayout';
import api from '../services/api';
import { useToast } from '../context/ToastContext';
import { refreshActionControls } from '../context/ActionControls';

export default function EditDeleteSettings() {
  const { showToast } = useToast();
  const [actions, setActions] = useState([]);
  const [enabled, setEnabled] = useState({});
  const [saved, setSaved] = useState({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api.get('/action-controls').then(({ data }) => { setActions(data.actions); setEnabled(data.enabled); setSaved(data.enabled); })
      .catch(() => setError('Could not load the settings.'));
  }, []);

  const dirty = actions.some((a) => enabled[a.key] !== saved[a.key]);
  const groups = [...new Set(actions.map((a) => a.group))];

  async function save() {
    setSaving(true); setError('');
    try {
      const { data } = await api.put('/action-controls', { enabled });
      setEnabled(data.enabled); setSaved(data.enabled);
      await refreshActionControls();
      showToast('Settings saved.', 'success');
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to save the settings');
    } finally { setSaving(false); }
  }

  function setGroup(group, value) {
    setEnabled((e) => { const n = { ...e }; actions.filter((a) => a.group === group).forEach((a) => { n[a.key] = value; }); return n; });
  }

  return (
    <DashboardLayout title="Edit & Delete Controls" breadcrumb={[{ label: 'Settings' }, { label: 'Edit & Delete Controls' }]}>
      <div className="card">
        <h2>Who can change records</h2>
        <p style={{ fontSize: 13, color: 'var(--color-text-muted)', marginTop: -8 }}>
          Switch an action off to remove its button for everyone and refuse it on the server. A user also needs the matching permission. Everything is on until you switch it off.
        </p>
        {error && <p style={{ color: 'var(--color-danger)' }}>{error}</p>}
        {groups.map((g) => (
          <div key={g} style={{ marginTop: 18 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <h3 style={{ margin: 0, fontSize: 15 }}>{g}</h3>
              <span style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="btn btn-secondary btn-sm" style={{ width: 'auto' }} onClick={() => setGroup(g, true)}>All on</button>
                <button type="button" className="btn btn-secondary btn-sm" style={{ width: 'auto' }} onClick={() => setGroup(g, false)}>All off</button>
              </span>
            </div>
            {actions.filter((a) => a.group === g).map((a) => (
              <label key={a.key} style={{ display: 'flex', gap: 12, alignItems: 'flex-start', padding: '10px 0', borderBottom: '1px solid var(--color-border)', cursor: 'pointer' }}>
                <input type="checkbox" style={{ marginTop: 3 }} checked={enabled[a.key] !== false} onChange={(e) => setEnabled((s) => ({ ...s, [a.key]: e.target.checked }))} />
                <span>
                  <strong>{a.label}</strong>
                  <span style={{ display: 'block', fontSize: 12, color: 'var(--color-text-muted)' }}>{a.blurb}</span>
                </span>
              </label>
            ))}
          </div>
        ))}
        <div style={{ marginTop: 18, display: 'flex', gap: 10 }}>
          <button type="button" className="btn btn-primary" style={{ width: 'auto' }} disabled={!dirty || saving} onClick={save}>{saving ? 'Saving...' : 'Save changes'}</button>
          {dirty && <button type="button" className="btn btn-secondary" style={{ width: 'auto' }} onClick={() => setEnabled(saved)}>Discard</button>}
        </div>
      </div>
    </DashboardLayout>
  );
}
