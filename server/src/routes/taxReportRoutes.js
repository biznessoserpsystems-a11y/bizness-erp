const express = require('express');
const router = express.Router();
const taxReportController = require('../controllers/taxReportController');
const { authenticate } = require('../middleware/auth');
const { requirePermission } = require('../middleware/rbac');
const { requireActionEnabled } = require('../services/actionControls');

router.use(authenticate);

router.get('/tax-reports/vat-summary', requirePermission('accounting.tax_reports.view'), taxReportController.vatSummary);
router.get('/tax-reports/paye-summary', requirePermission('accounting.tax_reports.view'), taxReportController.payeSummary);

// WHT credit certificates (TCC credits collected). Anyone who can see the tax reports can read them;
// recording them needs the journal permission, since they change the tax payable.
router.get('/tax-reports/wht-certificates', requirePermission('accounting.tax_reports.view'), taxReportController.listWhtCertificates);
router.post('/tax-reports/wht-certificates', requirePermission('accounting.journal.manage'), taxReportController.createWhtCertificate);
router.patch('/tax-reports/wht-certificates/:id', requirePermission('accounting.journal.manage'), requireActionEnabled('taxCredit.edit'), taxReportController.updateWhtCertificate);
router.delete('/tax-reports/wht-certificates/:id', requirePermission('accounting.journal.manage'), requireActionEnabled('taxCredit.delete'), taxReportController.deleteWhtCertificate);

module.exports = router;
