const express = require('express');
const router = express.Router();
const telemetryController = require('../controllers/telemetryController');
const authMiddleware = require('../middlewares/auth.middleware');
const { requireOwner } = authMiddleware;

router.get('/live', telemetryController.getLive);
router.get('/history', telemetryController.getHistory);
router.get('/assistants', telemetryController.getAssistantsStatus);
router.get('/firmware', telemetryController.getFirmwareInfo);
router.get('/logs', authMiddleware, telemetryController.getLogs);
router.delete('/logs', authMiddleware, telemetryController.clearLogs);
router.post('/energy/reset', authMiddleware, requireOwner, telemetryController.resetEnergy);
router.post('/tariff', authMiddleware, telemetryController.updateTariff);
router.post('/sync', authMiddleware, telemetryController.requestSync);
router.post('/device', authMiddleware, requireOwner, telemetryController.switchDevice);
router.post('/ota', authMiddleware, requireOwner, telemetryController.triggerOtaUpdate);

module.exports = router;
