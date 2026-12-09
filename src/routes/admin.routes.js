const express = require('express');
const router = express.Router();
const adminController = require('../controllers/adminController');
const authMiddleware = require('../middlewares/auth.middleware');

router.get('/users', authMiddleware, authMiddleware.requireAdmin, adminController.listUsers);

module.exports = router;
