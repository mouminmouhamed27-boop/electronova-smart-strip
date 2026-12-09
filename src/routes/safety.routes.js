const express = require('express');
const router = express.Router();
const safetyController = require('../controllers/safetyController');
const authMiddleware = require('../middlewares/auth.middleware');
const { requireOwner } = authMiddleware;

router.get('/status', authMiddleware, safetyController.getSafetyStatus);
router.post('/unlock', authMiddleware, requireOwner, safetyController.unlockSafety);
router.post('/acknowledge', authMiddleware, safetyController.acknowledgeTrip);
router.post('/sequential-restore', authMiddleware, safetyController.sequentialRestore);

module.exports = router;
