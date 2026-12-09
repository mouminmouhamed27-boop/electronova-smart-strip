const express = require('express');
const router = express.Router();

const authRoutes = require('./auth.routes');
const adminRoutes = require('./admin.routes');
const outletRoutes = require('./outlet.routes');
const telemetryRoutes = require('./telemetry.routes');
const scheduleRoutes = require('./schedule.routes');
const voiceRoutes = require('./voice.routes');
const safetyRoutes = require('./safety.routes');
const analyticsRoutes = require('./analytics.routes');
const assistantRoutes = require('./assistant.routes');
const authMiddleware = require('../middlewares/auth.middleware');
const telemetryController = require('../controllers/telemetryController');

router.use('/auth', authRoutes);
router.use('/admin', adminRoutes);
router.use('/outlets', outletRoutes);
router.use('/telemetry', telemetryRoutes);
router.use('/schedules', scheduleRoutes);
router.use('/voice', voiceRoutes);
router.use('/safety', safetyRoutes);
router.use('/analytics', analyticsRoutes);
router.use('/assistants', assistantRoutes);
router.patch('/device', authMiddleware, telemetryController.updateDeviceMeta);
router.delete('/logs', authMiddleware, telemetryController.clearLogs);

// Health check & API Overview
router.get('/', (req, res) => {
  res.json({
    status: 'online',
    system: 'ElectroNova Smart Power Strip API v1.0',
    documentation: '/api-docs',
    university: 'Al-Azhar University, Faculty of Engineering',
    modules: {
      auth: ['GET /api/auth/config', 'POST /api/auth/login', 'POST /api/auth/google', 'POST /api/auth/register', 'GET /api/auth/me'],
      admin: ['GET /api/admin/users (Admin/Owner only)'],
      outlets: ['GET /api/outlets', 'POST /api/outlets/:id', 'POST /api/outlets/all', 'POST /api/outlets/:id/timer'],
      voice: [
        'GET /api/voice/status',
        'POST /api/voice/test',
        'POST /api/voice/command (Fast-path + Gemini fallback)',
        'POST /api/voice/converse (Conversational voice audio/text + TTS)',
        'POST /api/voice/tts',
        'POST /api/voice/live-token',
        'POST /api/voice/live-action'
      ],
      assistants: [
        'GET /api/assistants/status',
        'POST /api/assistants/google (Direct Google Smart Home Fulfillment)',
        'POST /api/assistants/alexa (Direct Alexa Smart Home v3 + Custom Skill HTTPS)',
        'GET/POST /oauth/authorize & POST /oauth/token'
      ],
      safety: ['GET /api/safety/status', 'POST /api/safety/unlock', 'POST /api/safety/sequential-restore'],
      analytics: ['GET /api/analytics/energy'],
      telemetry: [
        'GET /api/telemetry/live',
        'GET /api/telemetry/history',
        'GET /api/telemetry/logs',
        'POST /api/telemetry/energy/reset',
        'POST /api/telemetry/sync',
        'POST /api/telemetry/device'
      ],
      schedules: ['GET /api/schedules', 'POST /api/schedules/:id']
    }
  });
});

module.exports = router;
