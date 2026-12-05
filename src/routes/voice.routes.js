const express = require('express');
const rateLimit = require('express-rate-limit');
const router = express.Router();
const voiceController = require('../controllers/voiceController');
const authMiddleware = require('../middlewares/auth.middleware');

// Per-user rate limit on all /api/voice/* endpoints (protects Gemini quota & backend)
const voiceRateLimitWindowMs = Math.max(1000, parseInt(process.env.VOICE_RATE_LIMIT_WINDOW_MS || '60000', 10) || 60000);
const voiceRateLimitMax = Math.max(1, parseInt(process.env.VOICE_RATE_LIMIT_MAX || '20', 10) || 20);

const voiceUserLimiter = rateLimit({
  windowMs: voiceRateLimitWindowMs,
  max: voiceRateLimitMax,
  skipFailedRequests: false,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => (req.user?.id ? `user:${req.user.id}` : `ip:${req.ip}`),
  message: {
    ok: false,
    success: false,
    reply: 'الطلبات كتير شوية، استنى لحظة وجرب تاني',
    message: 'الطلبات كتير شوية، استنى لحظة وجرب تاني',
    source: 'rate_limit'
  }
});

// Voice AI & Fast Fallback status (safe metadata only)
router.get('/status', voiceUserLimiter, voiceController.getVoiceStatus);

// Diagnostic connectivity test for GEMINI_API_KEY + TTS (does not touch hardware relays)
router.post('/test', authMiddleware, voiceUserLimiter, voiceController.testGeminiVoice);

// Classic / Mobile Push-to-Talk command API (accepts { text, lang, source } or { transcript, language })
router.post('/command', authMiddleware, voiceUserLimiter, voiceController.processVoiceCommand);

// Full conversational voice endpoint (audio/text in -> multi-turn Interactions API -> spoken WAV audio or browser TTS fallback)
router.post('/converse', authMiddleware, voiceUserLimiter, voiceController.converseVoice);

// Text-to-Speech via Gemini Interactions API TTS (falls back cleanly when key missing/slow)
router.post('/tts', authMiddleware, voiceUserLimiter, voiceController.synthesizeSpeech);

// Ephemeral token provisioning for optional real-time Gemini Live API WebSocket sessions
router.post('/live-token', authMiddleware, voiceUserLimiter, voiceController.createLiveToken);

// Execute tool calls triggered inside Gemini Live API sessions against hardware/storage safety engine
router.post('/live-action', authMiddleware, voiceUserLimiter, voiceController.executeLiveAction);

module.exports = router;
