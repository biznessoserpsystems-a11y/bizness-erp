import { useEffect, useState } from 'react';
import DashboardLayout from '../layouts/DashboardLayout';
import api from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import AttachmentsPanel from '../components/AttachmentsPanel';
import { PieChartWidget, BarChartWidget } from '../components/charts';
import { useConfirm } from '../context/ConfirmContext';
import { useActionEnabled } from '../context/ActionControls';
import { useComplianceCategories } from '../context/useComplianceCategories';
import ComplianceCategoryManager from '../components/ComplianceCategoryManager';

const EXPIRY_BADGE = { expired: 'badge-danger', expiring_soon: 'badge-danger', valid: 'badge-success', no_expiry: 'badge-neutral' };
const EXPIRY_LABEL = { expired: 'Expired', expiring_soon: 'Expiring soon', valid: 'Valid', no_expiry: 'No expiry' };
const INCIDENT_STATUS_BADGE = { open: 'badge-danger', investigating: 'badge-neutral', resolved: 'badge-success', closed: 'badge-neutral' };

export default function Compliance() {
  const { user } = useAuth();
  const canManage = (user?.permissions || []).includes('hr.compliance.manage');
  const [tab, setTab] = useState('documents');

  return (
    <DashboardLayout title="HR Compliance">
      <div className="toolbar">
        {[
          ['documents', 'Compliance Documents'],
          ['policies', 'Policies'],
          ['incidents', 'Incidents & Grievances'],
          ...(canManage ? [['reports', 'Reports']] : []),
        ].map(([key, label]) => (
          <button key={key} className={tab === key ? 'btn btn-primary' : 'btn btn-secondary'} style={{ width: 'auto' }} onClick={() => setTab(key)}>
            {label}
          </button>
        ))}
      </div>
      {tab === 'documents' && <DocumentsTab canManage={canManage} />}
      {tab === 'policies' && <PoliciesTab canManage={canManage} />}
      {tab === 'incidents' && <IncidentsTab canManage={canManage} />}
      {tab === 'reports' && canManage && <ReportsTab />}
    </DashboardLayout>
  );
}

// ============================================================
// Compliance documents
// ============================================================

function DocumentsTab({ canManage }) {
  const [documents, setDocuments] = useState(null);
  const [employees, setEmployees] = useState([]);
  const [showModal, setShowModal] = useState(false);
  const [editDoc, setEditDoc] = useState(null);
  const [showCats, setShowCats] = useState(false);
  const [filesDoc, setFilesDoc] = useState(null);
  const { showToast } = useToast();
  const confirm = useConfirm();
  const cats = useComplianceCategories('document');
  const canEdit = useActionEnabled('compliance.edit');
  const canDelete = useActionEnabled('compliance.delete');
  const canCats = useActionEnabled('complianceCategory.manage');

  async function remove(d) {
    const ok = await confirm(`Delete "${d.document_name}"? This cannot be undone.`, { title: 'Delete document', confirmLabel: 'Delete', danger: true });
    if (!ok) return;
    try { await api.delete(`/compliance-documents/${d.id}`); showToast('Document deleted.', 'success'); load(); }
    catch (err) { showToast(err.response?.data?.error || 'Failed to delete the document', 'error'); }
  }

  function load() {
    api.get('/compliance-documents').then(({ data }) => setDocuments(data)).catch(() => setDocuments([]));
  }
  useEffect(load, []);
  useEffect(() => { if (canManage) api.get('/employees').then(({ data }) => setEmployees(data)).catch(() => {}); }, [canManage]);

  return (
    <>
      <div className="card">
        <div className="card-header">
          <h2>Compliance documents</h2>
          <div style={{ display: 'flex', gap: 8 }}>
            {canManage && canCats && <button className="btn btn-secondary" style={{ width: 'auto' }} onClick={() => setShowCats(true)}>Manage categories</button>}
            {canManage && <button className="btn btn-primary" style={{ width: 'auto' }} onClick={() => setShowModal(true)}>+ New document</button>}
          </div>
        </div>
        {documents === null ? <p>Loading...</p> : documents.length === 0 ? (
          <div className="empty-state">
            <div className="empty-state-icon">📋</div>
            <h3>No compliance documents yet</h3>
            <p>Track work permits, licenses, certifications, and other statutory documents here.</p>
          </div>
        ) : (
          <table>
            <thead><tr><th>Document</th><th>Employee</th><th>Type</th><th>Issuing authority</th><th>Expiry</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {documents.map((d) => (
                <tr key={d.id}>
                  <td style={{ fontWeight: 600 }}>{d.document_name}</td>
                  <td>{d.first_name ? `${d.first_name} ${d.last_name}` : <em style={{ color: 'var(--color-text-muted)' }}>Company-wide</em>}</td>
                  <td>{cats.labelOf(d.document_type)}</td>
                  <td>{d.issuing_authority || '—'}</td>
                  <td>
                    {d.expiry_date ? new Date(d.expiry_date).toLocaleDateString() : '—'}
                    {' '}<span className={`badge ${EXPIRY_BADGE[d.expiry_state]}`}>{EXPIRY_LABEL[d.expiry_state]}</span>
                  </td>
                  <td><span className="badge badge-neutral">{d.status.replace('_', ' ')}</span></td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <button className="btn btn-secondary btn-sm" onClick={() => setFilesDoc(d)}>Files</button>
                    {canManage && canEdit && <> <button className="btn btn-secondary btn-sm" onClick={() => setEditDoc(d)}>Edit</button></>}
                    {canManage && canDelete && <> <button className="btn btn-secondary btn-sm" style={{ color: 'var(--color-danger)' }} onClick={() => remove(d)}>Delete</button></>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {showModal && (
        <DocumentModal employees={employees} types={cats.active} onClose={() => setShowModal(false)} onSaved={() => { setShowModal(false); load(); showToast('Document added.', 'success'); }} />
      )}
      {editDoc && (
        <DocumentModal doc={editDoc} employees={employees} types={cats.active} onClose={() => setEditDoc(null)} onSaved={() => { setEditDoc(null); load(); showToast('Document updated.', 'success'); }} />
      )}
      {showCats && <ComplianceCategoryManager scope="document" title="Document categories" categories={cats.all} onChanged={cats.reload} onClose={() => setShowCats(false)} />}
      {filesDoc && (
        <div className="modal-overlay" onClick={() => setFilesDoc(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>Files — {filesDoc.document_name}</h2>
            <AttachmentsPanel relatedType="compliance_document" relatedId={filesDoc.id} />
            <div className="modal-actions">
              <button className="btn btn-secondary" onClick={() => setFilesDoc(null)}>Close</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function DocumentModal({ employees, types, doc, onClose, onSaved }) {
  const isEdit = !!doc;
  const day = (v) => (v ? String(v).slice(0, 10) : '');
  const [employeeId, setEmployeeId] = useState(doc?.employee_id || '');
  const [documentType, setDocumentType] = useState(doc?.document_type || '');
  const [documentName, setDocumentName] = useState(doc?.document_name || '');
  const [issuingAuthority, setIssuingAuthority] = useState(doc?.issuing_authority || '');
  const [issueDate, setIssueDate] = useState(day(doc?.issue_date));
  const [expiryDate, setExpiryDate] = useState(day(doc?.expiry_date));
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const body = {
        employeeId: employeeId || undefined, documentType: documentType || types[0]?.code, documentName,
        issuingAuthority: issuingAuthority || undefined, issueDate: issueDate || undefined, expiryDate: expiryDate || undefined,
      };
      if (isEdit) await api.patch(`/compliance-documents/${doc.id}`, { ...body, employeeId: employeeId || null });
      else await api.post('/compliance-documents', body);
      onSaved();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to save the document');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>{isEdit ? 'Edit compliance document' : 'New compliance document'}</h2>
        {error && <div className="error-banner">{error}</div>}
        <form onSubmit={handleSubmit}>
          <div className="form-group">
            <label>Employee</label>
            <select value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
              <option value="">Company-wide (not tied to an employee)</option>
              {employees.map((e) => <option key={e.id} value={e.id}>{e.first_name} {e.last_name}</option>)}
            </select>
          </div>
          <div className="form-group">
            <label>Document type</label>
            <select value={documentType || types[0]?.code || ''} onChange={(e) => setDocumentType(e.target.value)} required>
              {isEdit && doc.document_type && !types.some((t) => t.code === doc.document_type) && <option value={doc.document_type}>{doc.document_type.replace(/_/g, ' ')} (switched off)</option>}
              {types.map((t) => <option key={t.code} value={t.code}>{t.label}</option>)}
            </select>
          </div>
          <div className="form-group"><label>Document name</label><input value={documentName} onChange={(e) => setDocumentName(e.target.value)} required autoFocus /></div>
          <div className="form-group"><label>Issuing authority</label><input value={issuingAuthority} onChange={(e) => setIssuingAuthority(e.target.value)} placeholder="Optional" /></div>
          <div style={{ display: 'flex', gap: 10 }}>
            <div className="form-group" style={{ flex: 1 }}><label>Issue date</label><input type="date" value={issueDate} onChange={(e) => setIssueDate(e.target.value)} /></div>
            <div className="form-group" style={{ flex: 1 }}><label>Expiry date</label><input type="date" value={expiryDate} onChange={(e) => setExpiryDate(e.target.value)} /></div>
          </div>
          <div className="modal-actions">
            <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn btn-primary" style={{ width: 'auto' }} disabled={submitting}>{submitting ? 'Saving...' : (isEdit ? 'Save changes' : 'Create document')}</button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ============================================================
// Policies
// ============================================================

function PoliciesTab({ canManage }) {
  const [policies, setPolicies] = useState(null);
  const [showModal, setShowModal] = useState(false);
  const [editPolicy, setEditPolicy] = useState(null);
  const [ackList, setAckList] = useState(null);
  const { showToast } = useToast();
  const confirm = useConfirm();
  const canEdit = useActionEnabled('compliance.edit');
  const canDelete = useActionEnabled('compliance.delete');

  async function removePolicy(p) {
    const note = p.acknowledgment_count > 0 ? ` It has ${p.acknowledgment_count} acknowledgment(s), so it will be archived and hidden rather than erased.` : '';
    const ok = await confirm(`Delete the policy "${p.name}"?${note}`, { title: 'Delete policy', confirmLabel: 'Delete', danger: true });
    if (!ok) return;
    try {
      const { data } = await api.delete(`/company-policies/${p.id}`);
      showToast(data.archived ? 'Policy archived.' : 'Policy deleted.', 'success');
      load();
    } catch (err) { showToast(err.response?.data?.error || 'Failed to delete the policy', 'error'); }
  }

  function load() {
    api.get('/company-policies').then(({ data }) => setPolicies(data)).catch(() => setPolicies([]));
  }
  useEffect(load, []);

  async function acknowledge(policy) {
    try {
      await api.post(`/company-policies/${policy.id}/acknowledge`, {});
      load();
      showToast('Policy acknowledged.', 'success');
    } catch (err) {
      showToast(err.response?.data?.error || 'Failed to acknowledge policy', 'error');
    }
  }

  async function viewAcknowledgments(policy) {
    const { data } = await api.get(`/company-policies/${policy.id}/acknowledgments`);
    setAckList({ policy, rows: data });
  }

  return (
    <>
      <div className="card">
        <div className="card-header">
          <h2>Company policies</h2>
          {canManage && <button className="btn btn-primary" style={{ width: 'auto' }} onClick={() => setShowModal(true)}>+ New policy</button>}
        </div>
        {policies === null ? <p>Loading...</p> : policies.length === 0 ? (
          <p style={{ color: 'var(--color-text-muted)' }}>No policies published yet.</p>
        ) : (
          <table>
            <thead><tr><th>Policy</th><th>Version</th><th>Effective</th><th>Acknowledgments</th><th></th></tr></thead>
            <tbody>
              {policies.map((p) => (
                <tr key={p.id}>
                  <td style={{ fontWeight: 600 }}>{p.name}</td>
                  <td>{p.version}</td>
                  <td>{new Date(p.effective_date).toLocaleDateString()}</td>
                  <td>{p.acknowledgment_count}</td>
                  <td>
                    {p.acknowledged_by_me ? (
                      <span className="badge badge-success">Acknowledged</span>
                    ) : (
                      <button className="btn btn-primary btn-sm" onClick={() => acknowledge(p)}>Acknowledge</button>
                    )}
                    {canManage && <button className="btn btn-secondary btn-sm" style={{ marginLeft: 6 }} onClick={() => viewAcknowledgments(p)}>Who's acknowledged?</button>}
                    {canManage && canEdit && <button className="btn btn-secondary btn-sm" style={{ marginLeft: 6 }} onClick={() => setEditPolicy(p)}>Edit</button>}
                    {canManage && canDelete && <button className="btn btn-secondary btn-sm" style={{ marginLeft: 6, color: 'var(--color-danger)' }} onClick={() => removePolicy(p)}>Delete</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {showModal && <PolicyModal onClose={() => setShowModal(false)} onSaved={() => { setShowModal(false); load(); }} />}
      {editPolicy && <PolicyModal policy={editPolicy} onClose={() => setEditPolicy(null)} onSaved={() => { setEditPolicy(null); load(); showToast('Policy updated.', 'success'); }} />}

      {ackList && (
        <div className="modal-overlay" onClick={() => setAckList(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>{ackList.policy.name} — acknowledgments</h2>
            <ul className="feed-list">
              {ackList.rows.map((r) => (
                <li key={r.employee_id}>
                  <span className="feed-list-title">{r.first_name} {r.last_name}</span>
                  <span className="feed-list-detail">
                    {r.acknowledged_at ? <span className="badge badge-success">Acknowledged {new Date(r.acknowledged_at).toLocaleDateString()}</span> : <span className="badge badge-danger">Not yet</span>}
                  </span>
                </li>
              ))}
            </ul>
            <div className="modal-actions">
              <button className="btn btn-secondary" onClick={() => setAckList(null)}>Close</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function PolicyModal({ policy, onClose, onSaved }) {
  const isEdit = !!policy;
  const [name, setName] = useState(policy?.name || '');
  const [description, setDescription] = useState(policy?.description || '');
  const [version, setVersion] = useState(policy?.version || '1.0');
  const [effectiveDate, setEffectiveDate] = useState(policy?.effective_date ? String(policy.effective_date).slice(0, 10) : '');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const body = { name, description: description || undefined, version, effectiveDate: effectiveDate || undefined };
      if (isEdit) await api.patch(`/company-policies/${policy.id}`, body);
      else await api.post('/company-policies', body);
      onSaved();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to save the policy');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>{isEdit ? 'Edit policy' : 'New policy'}</h2>
        {error && <div className="error-banner">{error}</div>}
        <form onSubmit={handleSubmit}>
          <div className="form-group"><label>Name</label><input value={name} onChange={(e) => setName(e.target.value)} required autoFocus /></div>
          <div className="form-group"><label>Description</label><input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Optional" /></div>
          <div className="form-group"><label>Version</label><input value={version} onChange={(e) => setVersion(e.target.value)} /></div>
          <div className="form-group"><label>Effective date</label><input type="date" value={effectiveDate} onChange={(e) => setEffectiveDate(e.target.value)} /></div>
          <div className="modal-actions">
            <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn btn-primary" style={{ width: 'auto' }} disabled={submitting}>{submitting ? 'Saving...' : (isEdit ? 'Save changes' : 'Publish policy')}</button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ============================================================
// Incidents & grievances
// ============================================================

function IncidentsTab({ canManage }) {
  const [incidents, setIncidents] = useState(null);
  const [employees, setEmployees] = useState([]);
  const [showModal, setShowModal] = useState(false);
  const [editIncident, setEditIncident] = useState(null);
  const [showCats, setShowCats] = useState(false);
  const { showToast } = useToast();
  const confirm = useConfirm();
  const cats = useComplianceCategories('incident');
  const canEdit = useActionEnabled('compliance.edit');
  const canDelete = useActionEnabled('compliance.delete');
  const canCats = useActionEnabled('complianceCategory.manage');

  async function removeIncident(i) {
    const ok = await confirm('Delete this incident? The full record stays in the audit trail.', { title: 'Delete incident', confirmLabel: 'Delete', danger: true });
    if (!ok) return;
    try { await api.delete(`/compliance-incidents/${i.id}`); showToast('Incident deleted.', 'success'); load(); }
    catch (err) { showToast(err.response?.data?.error || 'Failed to delete the incident', 'error'); }
  }

  function load() {
    api.get('/compliance-incidents').then(({ data }) => setIncidents(data)).catch(() => setIncidents([]));
  }
  useEffect(load, []);
  useEffect(() => { if (canManage) api.get('/employees').then(({ data }) => setEmployees(data)).catch(() => {}); }, [canManage]);

  async function updateStatus(incident, status) {
    try {
      await api.patch(`/compliance-incidents/${incident.id}`, { status });
      load();
    } catch (err) {
      showToast(err.response?.data?.error || 'Failed to update incident', 'error');
    }
  }

  return (
    <>
      <div className="card">
        <div className="card-header">
          <h2>{canManage ? 'Incidents & grievances' : 'Incidents about me'}</h2>
          <div style={{ display: 'flex', gap: 8 }}>
            {canManage && canCats && <button className="btn btn-secondary" style={{ width: 'auto' }} onClick={() => setShowCats(true)}>Manage categories</button>}
            {canManage && <button className="btn btn-primary" style={{ width: 'auto' }} onClick={() => setShowModal(true)}>+ Log incident</button>}
          </div>
        </div>
        {incidents === null ? <p>Loading...</p> : incidents.length === 0 ? (
          <p style={{ color: 'var(--color-text-muted)' }}>No incidents recorded.</p>
        ) : (
          <table>
            <thead><tr><th>Employee</th><th>Type</th><th>Severity</th><th>Description</th><th>Date</th><th>Status</th>{canManage && <th></th>}</tr></thead>
            <tbody>
              {incidents.map((i) => (
                <tr key={i.id}>
                  <td>{i.first_name ? `${i.first_name} ${i.last_name}` : '—'}</td>
                  <td>{cats.labelOf(i.incident_type)}</td>
                  <td><span className={`badge ${i.severity === 'high' ? 'badge-danger' : 'badge-neutral'}`}>{i.severity}</span></td>
                  <td style={{ maxWidth: 260 }}>{i.description}</td>
                  <td>{new Date(i.incident_date).toLocaleDateString()}</td>
                  <td><span className={`badge ${INCIDENT_STATUS_BADGE[i.status]}`}>{i.status}</span></td>
                  {canManage && (
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {canEdit && <button className="btn btn-secondary btn-sm" style={{ marginRight: 6 }} onClick={() => setEditIncident(i)}>Edit</button>}
                      {canDelete && <button className="btn btn-secondary btn-sm" style={{ marginRight: 6, color: 'var(--color-danger)' }} onClick={() => removeIncident(i)}>Delete</button>}
                      {i.status !== 'resolved' && i.status !== 'closed' && (
                        <select value={i.status} onChange={(e) => updateStatus(i, e.target.value)}>
                          <option value="open">Open</option>
                          <option value="investigating">Investigating</option>
                          <option value="resolved">Resolved</option>
                          <option value="closed">Closed</option>
                        </select>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {showModal && (
        <IncidentModal employees={employees} types={cats.active} onClose={() => setShowModal(false)} onSaved={() => { setShowModal(false); load(); showToast('Incident logged.', 'success'); }} />
      )}
      {editIncident && (
        <IncidentModal incident={editIncident} employees={employees} types={cats.active} onClose={() => setEditIncident(null)} onSaved={() => { setEditIncident(null); load(); showToast('Incident updated.', 'success'); }} />
      )}
      {showCats && <ComplianceCategoryManager scope="incident" title="Incident categories" categories={cats.all} onChanged={cats.reload} onClose={() => setShowCats(false)} />}
    </>
  );
}

function IncidentModal({ employees, types, incident, onClose, onSaved }) {
  const isEdit = !!incident;
  const [employeeId, setEmployeeId] = useState(incident?.employee_id || '');
  const [incidentType, setIncidentType] = useState(incident?.incident_type || '');
  const [severity, setSeverity] = useState(incident?.severity || 'medium');
  const [description, setDescription] = useState(incident?.description || '');
  const [incidentDate, setIncidentDate] = useState(incident?.incident_date ? String(incident.incident_date).slice(0, 10) : '');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const body = { employeeId: employeeId || undefined, incidentType: incidentType || types[0]?.code, severity, description, incidentDate: incidentDate || undefined };
      if (isEdit) await api.patch(`/compliance-incidents/${incident.id}`, { ...body, employeeId: employeeId || null });
      else await api.post('/compliance-incidents', body);
      onSaved();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to save the incident');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>{isEdit ? 'Edit incident' : 'Log incident'}</h2>
        {error && <div className="error-banner">{error}</div>}
        <form onSubmit={handleSubmit}>
          <div className="form-group">
            <label>Employee</label>
            <select value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
              <option value="">General / not employee-specific</option>
              {employees.map((e) => <option key={e.id} value={e.id}>{e.first_name} {e.last_name}</option>)}
            </select>
          </div>
          <div className="form-group">
            <label>Type</label>
            <select value={incidentType || types[0]?.code || ''} onChange={(e) => setIncidentType(e.target.value)}>
              {isEdit && incident.incident_type && !types.some((t) => t.code === incident.incident_type) && <option value={incident.incident_type}>{incident.incident_type.replace(/_/g, ' ')} (switched off)</option>}
              {types.map((t) => <option key={t.code} value={t.code}>{t.label}</option>)}
            </select>
          </div>
          <div className="form-group">
            <label>Severity</label>
            <select value={severity} onChange={(e) => setSeverity(e.target.value)}>
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
            </select>
          </div>
          <div className="form-group"><label>Description</label><input value={description} onChange={(e) => setDescription(e.target.value)} required autoFocus /></div>
          <div className="form-group"><label>Incident date</label><input type="date" value={incidentDate} onChange={(e) => setIncidentDate(e.target.value)} /></div>
          <div className="modal-actions">
            <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn btn-primary" style={{ width: 'auto' }} disabled={submitting || !description}>{submitting ? 'Saving...' : (isEdit ? 'Save changes' : 'Log incident')}</button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ============================================================
// Reports
// ============================================================

function ReportsTab() {
  const [summary, setSummary] = useState(null);

  useEffect(() => { api.get('/hr-reports/compliance-summary').then(({ data }) => setSummary(data)).catch(() => setSummary({ documentsByExpiryState: [], incidentsByStatus: [] })); }, []);

  const docChart = (summary?.documentsByExpiryState || []).map((d) => ({ name: EXPIRY_LABEL[d.expiry_state] || d.expiry_state, value: d.count }));
  const incidentChart = (summary?.incidentsByStatus || []).map((i) => ({ name: i.status, count: i.count }));

  return (
    <div className="chart-grid">
      <PieChartWidget title="Compliance documents by expiry state" loading={summary === null} data={docChart} />
      <BarChartWidget title="Incidents by status" loading={summary === null} data={incidentChart} bars={[{ key: 'count', label: 'Incidents' }]} colorByCategory />
    </div>
  );
}
