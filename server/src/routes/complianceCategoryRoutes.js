const express = require('express');
const router = express.Router();
const asyncHandler = require('../utils/asyncHandler');
const { recordAudit } = require('../middleware/auditLog');
const { requirePermission } = require('../middleware/rbac');
const { requireActionEnabled } = require('../services/actionControls');
const categories = require('../services/complianceCategories');

// Mounted inside complianceRoutes.js, which has already authenticated the request.
const manage = [requirePermission('hr.compliance.manage', 'system.compliance.manage'), requireActionEnabled('complianceCategory.manage')];

router.get('/compliance-categories', asyncHandler(async (req, res) => {
  res.json(await categories.list(req.user.companyId, req.query.scope));
}));

router.post('/compliance-categories', ...manage, asyncHandler(async (req, res) => {
  const row = await categories.create(req.user.companyId, req.body.scope, req.body.label);
  await recordAudit({ companyId: req.user.companyId, userId: req.user.id, action: 'CREATE', entityType: 'compliance_category', entityId: row.id, newValues: req.body, ip: req.ip });
  res.status(201).json(row);
}));

router.patch('/compliance-categories/:id', ...manage, asyncHandler(async (req, res) => {
  const row = await categories.update(req.user.companyId, req.params.id, req.body);
  await recordAudit({ companyId: req.user.companyId, userId: req.user.id, action: 'UPDATE', entityType: 'compliance_category', entityId: req.params.id, newValues: req.body, ip: req.ip });
  res.json(row);
}));

router.delete('/compliance-categories/:id', ...manage, asyncHandler(async (req, res) => {
  await categories.remove(req.user.companyId, req.params.id);
  await recordAudit({ companyId: req.user.companyId, userId: req.user.id, action: 'DELETE', entityType: 'compliance_category', entityId: req.params.id, ip: req.ip });
  res.status(204).end();
}));

module.exports = router;
