const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { OAuth2Client } = require('google-auth-library');
const config = require('../config');
const storage = require('../services/storageService');
const { isValidEmail } = require('../utils/validators');
const { isAdminUser, isAdminEmail } = require('../middlewares/auth.middleware');

const defaultGoogleClient = new OAuth2Client();
let customGoogleVerifier = null;

exports._setGoogleVerifier = (fn) => {
  customGoogleVerifier = typeof fn === 'function' ? fn : null;
};

exports._resetGoogleVerifier = () => {
  customGoogleVerifier = null;
};

function getGoogleWebClientId() {
  const configured = (config.googleAuth?.webClientId || '').trim();
  return configured || null;
}

function getAllowedGoogleClientIds() {
  const list = Array.isArray(config.googleAuth?.clientIds) ? config.googleAuth.clientIds : [];
  const webId = getGoogleWebClientId();
  const merged = new Set(list.map((id) => String(id || '').trim()).filter(Boolean));
  if (webId) merged.add(webId);
  return Array.from(merged);
}

function issueAuthResponse(res, user, statusCode = 200, message = 'Authentication successful') {
  const adminFlag = isAdminUser(user);
  const token = jwt.sign(
    { id: user.id, email: user.email, role: user.role, isAdmin: adminFlag },
    config.jwtSecret,
    { expiresIn: config.jwtExpiresIn }
  );

  return res.status(statusCode).json({
    success: true,
    message,
    token,
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      isAdmin: adminFlag,
      ...(user.authProvider ? { authProvider: user.authProvider } : {}),
      ...(user.avatar ? { avatar: user.avatar, picture: user.avatar } : {})
    }
  });
}

exports.getAuthConfig = (_req, res) => {
  const googleWebClientId = getGoogleWebClientId();
  return res.json({
    googleEnabled: Boolean(googleWebClientId),
    googleWebClientId,
    allowRegistration: Boolean(config.allowRegistration)
  });
};

exports.login = async (req, res, next) => {
  try {
    const { email, password } = req.body || {};

    if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password) {
      return res.status(400).json({
        success: false,
        message: 'Please provide both email and password.'
      });
    }

    const user = storage.findUserByEmail(email);
    if (!user || !user.passwordHash) {
      return res.status(401).json({
        success: false,
        message: 'Invalid email or password.'
      });
    }

    const isMatch = await bcrypt.compare(password, user.passwordHash);
    if (!isMatch) {
      return res.status(401).json({
        success: false,
        message: 'Invalid email or password.'
      });
    }

    const updatedUser = storage.touchUserActivity(user.id, { login: true }) || user;
    return issueAuthResponse(res, updatedUser, 200, 'Authentication successful');
  } catch (err) {
    next(err);
  }
};

exports.googleLogin = async (req, res, next) => {
  try {
    const allowedClientIds = getAllowedGoogleClientIds();
    if (allowedClientIds.length === 0) {
      return res.status(503).json({
        success: false,
        message: 'Google Sign-In is not configured on this server.'
      });
    }

    const { idToken } = req.body || {};
    if (typeof idToken !== 'string' || !idToken.trim()) {
      return res.status(400).json({
        success: false,
        message: 'A valid Google idToken is required.'
      });
    }

    let payload;
    try {
      if (customGoogleVerifier) {
        payload = await customGoogleVerifier({ idToken: idToken.trim(), audience: allowedClientIds });
      } else {
        const ticket = await defaultGoogleClient.verifyIdToken({
          idToken: idToken.trim(),
          audience: allowedClientIds
        });
        payload = ticket.getPayload();
      }
    } catch (_) {
      return res.status(401).json({
        success: false,
        message: 'Invalid or expired Google ID token.'
      });
    }

    if (!payload || payload.email_verified !== true || !isValidEmail(payload.email)) {
      return res.status(401).json({
        success: false,
        message: 'Google account email must be verified.'
      });
    }

    const cleanEmail = String(payload.email).trim().toLowerCase();
    const displayName = String(payload.name || cleanEmail.split('@')[0] || 'ElectroNova User').trim().slice(0, 80);
    const avatar = typeof payload.picture === 'string' && payload.picture.trim()
      ? payload.picture.trim().slice(0, 500)
      : null;

    const isConfiguredAdmin = isAdminEmail(cleanEmail);
    const nowIso = new Date().toISOString();

    let user = storage.findUserByEmail(cleanEmail);

    if (user) {
      const patch = {
        lastLoginAt: nowIso,
        lastActiveAt: nowIso
      };
      if (displayName && (!user.name || user.name === 'Project Owner')) {
        patch.name = displayName;
      }
      if (avatar && user.avatar !== avatar) {
        patch.avatar = avatar;
      }
      if (!user.authProvider) {
        patch.authProvider = 'google';
      }
      if (isConfiguredAdmin && user.role !== 'owner') {
        patch.role = 'owner';
      }
      user = storage.updateUser(user.id, patch) || user;
      return issueAuthResponse(res, user, 200, 'Authentication successful');
    }

    if (isConfiguredAdmin) {
      const existingAdminId = storage.findUserById('admin_1');
      user = storage.createUser({
        id: existingAdminId ? `admin_${Date.now()}` : 'admin_1',
        name: displayName || 'Project Owner',
        email: cleanEmail,
        passwordHash: null,
        role: 'owner',
        avatar,
        authProvider: 'google',
        createdAt: nowIso,
        lastLoginAt: nowIso,
        lastActiveAt: nowIso
      });
      return issueAuthResponse(res, user, 200, 'Authentication successful');
    }

    if (!config.allowRegistration) {
      return res.status(403).json({
        success: false,
        message: 'User registration is disabled.'
      });
    }

    user = storage.createUser({
      id: `usr_${Date.now()}`,
      name: displayName,
      email: cleanEmail,
      passwordHash: null,
      role: 'member',
      avatar,
      authProvider: 'google',
      createdAt: nowIso,
      lastLoginAt: nowIso,
      lastActiveAt: nowIso
    });

    return issueAuthResponse(res, user, 200, 'Authentication successful');
  } catch (err) {
    next(err);
  }
};

exports.register = async (req, res, next) => {
  try {
    if (!config.allowRegistration) {
      return res.status(403).json({
        success: false,
        message: 'User registration is disabled.'
      });
    }

    const { name, email, password } = req.body || {};

    if (typeof name !== 'string' || !name.trim() || !isValidEmail(email) || typeof password !== 'string') {
      return res.status(400).json({
        success: false,
        message: 'Valid name, email, and password (at least 6 characters) are required.'
      });
    }

    if (password.length < 6) {
      return res.status(400).json({
        success: false,
        message: 'Password must be at least 6 characters long.'
      });
    }

    const cleanName = name.trim();
    const cleanEmail = email.trim().toLowerCase();

    const existing = storage.findUserByEmail(cleanEmail);
    if (existing) {
      return res.status(409).json({
        success: false,
        message: 'User with this email already exists.'
      });
    }

    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(password, salt);
    const nowIso = new Date().toISOString();
    const assignedRole = isAdminEmail(cleanEmail) ? 'owner' : 'member';

    const newUser = storage.createUser({
      id: `usr_${Date.now()}`,
      name: cleanName,
      email: cleanEmail,
      passwordHash,
      role: assignedRole,
      authProvider: 'email',
      createdAt: nowIso,
      lastLoginAt: nowIso,
      lastActiveAt: nowIso
    });

    return issueAuthResponse(res, newUser, 201, 'Account created successfully');
  } catch (err) {
    next(err);
  }
};

exports.me = (req, res) => {
  return res.json({
    success: true,
    user: req.user
  });
};
