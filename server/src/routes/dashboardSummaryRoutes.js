const express = require('express');
const router = express.Router();
const dashboardSummary = require('../controllers/dashboardSummaryController');
const dashboardExecutive = require('../controllers/dashboardExecutiveController');
const { authenticate } = require('../middleware/auth');

router.use(authenticate);

// Sections inside are filtered by the caller's permissions, so no single permission is required here.
router.get('/dashboard/summary', dashboardSummary.summary);
router.get('/dashboard/executive', dashboardExecutive.executive);

// Edit & delete on/off switches (kept here so no extra mount is needed in server.js).
router.use(require('./actionControlRoutes'));

module.exports = router;
