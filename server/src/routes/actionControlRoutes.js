const express = require('express');
const router = express.Router();
const asyncHandler = require('../utils/asyncHandler');
const { recordAudit } = require('../middleware/auditLog');
const { authenticate } = require('../middleware/auth');
const { requirePermission } = require('../middleware/rbac');
const { ACTIONS, loadMap, setActions } = require('../services/actionControls');

router.use(authenticate);

// Any signed-in user may read which actions are on (the app hides buttons from it).
router.get('/action-controls', asyncHandler(async (req, res) => {
  res.json({ actions: ACTIONS, enabled: await loadMap(req.user.companyId) });
}));

// Only users who manage access control may change them.
router.put('/action-controls', requirePermission('system.access_control.manage'), asyncHandler(async (req, res) => {
  const changes = req.body && typeof req.body.enabled === 'object' ? req.body.enabled : {};
  const clean = {};
  for (const [k, v] of Object.entries(changes)) if (typeof v === 'boolean') clean[k] = v;
  await setActions(req.user.companyId, clean);
  await recordAudit({ companyId: req.user.companyId, userId: req.user.id, action: 'UPDATE', entityType: 'action_controls', entityId: req.user.companyId, newValues: clean, ip: req.ip });
  res.json({ actions: ACTIONS, enabled: await loadMap(req.user.companyId) });
}));

module.exports = router;
