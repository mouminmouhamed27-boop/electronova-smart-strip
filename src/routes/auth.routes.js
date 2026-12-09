const express = require('express');
const router = express.Router();
const authController = require('../controllers/authController');
const authMiddleware = require('../middlewares/auth.middleware');

router.get('/config', authController.getAuthConfig);
router.post('/login', authController.login);
router.post('/google', authController.googleLogin);
router.post('/register', authController.register);
router.get('/me', authMiddleware, authController.me);

module.exports = router;
