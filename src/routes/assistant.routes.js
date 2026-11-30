const express = require('express');
const router = express.Router();
const assistantController = require('../controllers/assistantController');
const authMiddleware = require('../middlewares/auth.middleware');

// Direct Assistants status & copyable webhook/OAuth URLs
router.get('/status', assistantController.getAssistantsStatus);

// Direct Google Home Cloud-to-Cloud Smart Home Fulfillment (SYNC / QUERY / EXECUTE / DISCONNECT)
router.post('/google', assistantController.handleGoogleWebhook);

// Direct Amazon Alexa Webhook (supports both Smart Home v3 Directives & Custom Skill HTTPS)
router.post('/alexa', assistantController.handleAlexaWebhook);

// Safe authenticated simulator to verify Google/Alexa payloads from Web UI
router.post('/simulate', authMiddleware, assistantController.simulateAssistantCall);

module.exports = router;
