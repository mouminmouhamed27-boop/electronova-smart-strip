const jwt = require('jsonwebtoken');
const config = require('../config');
const storage = require('../services/storageService');

function getAdminEmailSet() {
  const set = new Set();
  const add = (val) => {
    if (typeof val !== 'string') return;
    const clean = val.trim().toLowerCase();
    if (clean) set.add(clean);
  };
  add(config.admin?.email);
  if (Array.isArray(config.admin?.emails)) {
    config.admin.emails.forEach(add);
  }
  add(process.env.ADMIN_EMAIL);
  String(process.env.ADMIN_EMAILS || '')
    .split(',')
    .forEach(add);
  return set;
}

function isAdminEmail(email) {
  if (typeof email !== 'string') return false;
  const clean = email.trim().toLowerCase();
  if (!clean) return false;
  return getAdminEmailSet().has(clean);
}

function isAdminUser(user) {
  if (!user || typeof user !== 'object') return false;
  const role = String(user.role || '').trim().toLowerCase();
  if (role === 'owner' || role === 'admin') return true;
  if (user.isAdmin === true) return true;
  return isAdminEmail(user.email);
}

function authMiddleware(req, res, next) {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({
      success: false,
      message: 'Access denied. Missing or invalid Authorization Bearer token.'
    });
  }

  const token = authHeader.split(' ')[1];

  try {
    const decoded = jwt.verify(token, config.jwtSecret);
    const user = storage.findUserById(decoded.id);

    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'Invalid session. User no longer exists.'
      });
    }

    storage.touchUserActivity(user.id);

    const adminFlag = isAdminUser(user);
    req.user = {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      isAdmin: adminFlag,
      ...(user.authProvider ? { authProvider: user.authProvider } : {}),
      ...(user.avatar ? { avatar: user.avatar, picture: user.avatar } : {})
    };

    next();
  } catch (err) {
    return res.status(401).json({
      success: false,
      message: 'Token expired or invalid signature.',
      error: err.message
    });
  }
}

function requireOwner(req, res, next) {
  if (!req.user || (req.user.role !== 'owner' && !isAdminUser(req.user))) {
    return res.status(403).json({
      success: false,
      message: 'Forbidden. Owner privileges required.'
    });
  }
  return next();
}

function requireAdmin(req, res, next) {
  if (!req.user || !isAdminUser(req.user)) {
    return res.status(403).json({
      success: false,
      message: 'Forbidden. Admin privileges required.'
    });
  }
  return next();
}

function verifyWsJwt(req) {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const queryToken = (url.searchParams.get('token') || '').trim();
    const authHeader = req.headers.authorization || '';
    const headerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const token = headerToken || queryToken;
    if (!token) return null;
    const decoded = jwt.verify(token, config.jwtSecret);
    const user = storage.findUserById(decoded.id);
    if (!user) return null;
    storage.touchUserActivity(user.id);
    return {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      isAdmin: isAdminUser(user)
    };
  } catch (_) {
    return null;
  }
}

authMiddleware.requireOwner = requireOwner;
authMiddleware.requireAdmin = requireAdmin;
authMiddleware.isAdminUser = isAdminUser;
authMiddleware.isAdminEmail = isAdminEmail;
authMiddleware.verifyWsJwt = verifyWsJwt;
module.exports = authMiddleware;
