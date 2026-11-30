const express = require('express');
const router = express.Router();
const voiceController = require('../controllers/voiceController');
const authMiddleware = require('../middlewares/auth.middleware');

// Voice AI & Fast Fallback status (safe metadata only)
router.get('/status', voiceController.getVoiceStatus);

// Diagnostic connectivity test for GEMINI_API_KEY + TTS (does not touch hardware relays)
router.post('/test', authMiddleware, voiceController.testGeminiVoice);

// Classic command API (Accepts transcript or audio in Arabic/English; fast-path + instant fallback)
router.post('/command', authMiddleware, voiceController.processVoiceCommand);

// Full conversational voice endpoint (audio/text in -> multi-turn Interactions API -> spoken WAV audio or browser TTS fallback)
router.post('/converse', authMiddleware, voiceController.converseVoice);

// Text-to-Speech via Gemini Interactions API TTS (falls back cleanly when key missing/slow)
router.post('/tts', authMiddleware, voiceController.synthesizeSpeech);

// Ephemeral token provisioning for optional real-time Gemini Live API WebSocket sessions
router.post('/live-token', authMiddleware, voiceController.createLiveToken);

// Execute tool calls triggered inside Gemini Live API sessions against hardware/storage safety engine
router.post('/live-action', authMiddleware, voiceController.executeLiveAction);

module.exports = router;
