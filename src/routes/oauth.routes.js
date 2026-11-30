const express = require('express');
const router = express.Router();
const assistantController = require('../controllers/assistantController');

router.get('/authorize', assistantController.renderAuthorizePage);
router.post('/authorize', assistantController.handleAuthorizeSubmit);
router.post('/token', assistantController.handleTokenExchange);

module.exports = router;
