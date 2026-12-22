const express = require('express');
const router = express.Router();
const compliance = require('../controllers/complianceController');
const { authenticate } = require('../middleware/auth');
const { requirePermission } = require('../middleware/rbac');
const { requireActionEnabled } = require('../services/actionControls');

router.use(authenticate);

router.get('/compliance-documents', compliance.listComplianceDocuments);
router.post('/compliance-documents', requirePermission('hr.compliance.manage'), compliance.createComplianceDocument);
router.patch('/compliance-documents/:id', requirePermission('hr.compliance.manage'), requireActionEnabled('compliance.edit'), compliance.updateComplianceDocument);
router.delete('/compliance-documents/:id', requirePermission('hr.compliance.manage'), requireActionEnabled('compliance.delete'), compliance.deleteComplianceDocument);

router.get('/company-policies', compliance.listPolicies);
router.post('/company-policies', requirePermission('hr.compliance.manage'), compliance.createPolicy);
router.patch('/company-policies/:id', requirePermission('hr.compliance.manage'), requireActionEnabled('compliance.edit'), compliance.updatePolicy);
router.delete('/company-policies/:id', requirePermission('hr.compliance.manage'), requireActionEnabled('compliance.delete'), compliance.deletePolicy);
router.post('/company-policies/:id/acknowledge', compliance.acknowledgePolicy);
router.get('/company-policies/:id/acknowledgments', requirePermission('hr.compliance.manage'), compliance.listAcknowledgments);

router.get('/compliance-incidents', compliance.listIncidents);
router.post('/compliance-incidents', requirePermission('hr.compliance.manage'), compliance.createIncident);
router.patch('/compliance-incidents/:id', requirePermission('hr.compliance.manage'), requireActionEnabled('compliance.edit'), compliance.updateIncident);
router.delete('/compliance-incidents/:id', requirePermission('hr.compliance.manage'), requireActionEnabled('compliance.delete'), compliance.deleteIncident);

router.get('/hr-reports/compliance-summary', requirePermission('hr.compliance.manage'), compliance.getComplianceSummary);

router.use(require('./complianceCategoryRoutes'));

module.exports = router;
