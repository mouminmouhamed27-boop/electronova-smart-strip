const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const config = require('../config');
const storage = require('./storageService');

const AUTH_CODE_TTL_MS = 5 * 60 * 1000;
const TOKEN_AUDIENCE = 'electronova_assistant';
const ALLOWED_REDIRECT_HOSTS = new Set([
  'oauth-redirect.googleusercontent.com',
  'oauth-redirect-sandbox.googleusercontent.com',
  'pitangui.amazon.com',
  'layla.amazon.com',
  'alexa.amazon.co.jp',
  'skills-store.amazon.com'
]);

/**
 * Lightweight OAuth 2.0 Service for direct Google Home & Amazon Alexa Account Linking.
 * Uses stateless JWT access/refresh tokens so linked Google/Alexa sessions survive server restarts.
 */
class AssistantOAuthService {
  constructor() {
    this.authCodes = new Map();
  }

  _pruneExpiredCodes() {
    const now = Date.now();
    for (const [code, entry] of this.authCodes.entries()) {
      if (entry.expiresAt <= now) {
        this.authCodes.delete(code);
      }
    }
  }

  isConfigured() {
    return Boolean(
      (config.assistants?.oauthClientId || '').trim() &&
      (config.assistants?.oauthClientSecret || '').trim()
    );
  }

  isAllowedRedirectUri(rawUri) {
    if (!rawUri || typeof rawUri !== 'string') return false;
    try {
      const parsed = new URL(rawUri.trim());
      if (parsed.protocol !== 'https:') return false;
      return ALLOWED_REDIRECT_HOSTS.has(parsed.hostname.toLowerCase());
    } catch (_) {
      return false;
    }
  }

  validateClientCredentials(clientId, clientSecret, { requireSecret = false } = {}) {
    const expectedId = (config.assistants?.oauthClientId || '').trim();
    const expectedSecret = (config.assistants?.oauthClientSecret || '').trim();

    if (!expectedId || !expectedSecret) {
      return false;
    }
    if (!clientId || clientId !== expectedId) {
      return false;
    }
    if (requireSecret && (!clientSecret || clientSecret !== expectedSecret)) {
      return false;
    }
    return true;
  }

  extractClientCredentials(req) {
    const auth = req.headers.authorization || '';
    if (auth.startsWith('Basic ')) {
      try {
        const decoded = Buffer.from(auth.slice(6).trim(), 'base64').toString('utf8');
        const idx = decoded.indexOf(':');
        if (idx !== -1) {
          return {
            clientId: decodeURIComponent(decoded.slice(0, idx)),
            clientSecret: decodeURIComponent(decoded.slice(idx + 1))
          };
        }
      } catch (_) {}
    }
    return {
      clientId: String(req.body?.client_id || req.query?.client_id || '').trim(),
      clientSecret: String(req.body?.client_secret || '').trim()
    };
  }

  async authenticateUser(email, password) {
    if (typeof email !== 'string' || typeof password !== 'string') return null;
    const user = storage.findUserByEmail(email);
    if (!user || !user.passwordHash) return null;
    const match = await bcrypt.compare(password, user.passwordHash);
    if (!match) return null;
    return {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role
    };
  }

  createAuthorizationCode({ userId, clientId, redirectUri }) {
    this._pruneExpiredCodes();
    const code = crypto.randomBytes(24).toString('hex');
    this.authCodes.set(code, {
      userId,
      clientId: String(clientId || ''),
      redirectUri: String(redirectUri || ''),
      expiresAt: Date.now() + AUTH_CODE_TTL_MS
    });
    return code;
  }

  issueTokensForUser(userId) {
    const user = storage.findUserById(userId);
    if (!user) return null;

    const accessToken = jwt.sign(
      { id: user.id, email: user.email, role: user.role, typ: 'access', aud: TOKEN_AUDIENCE },
      config.jwtSecret,
      { expiresIn: '30d' }
    );
    const refreshToken = jwt.sign(
      { id: user.id, typ: 'refresh', aud: TOKEN_AUDIENCE },
      config.jwtSecret,
      { expiresIn: '180d' }
    );

    return {
      token_type: 'Bearer',
      access_token: accessToken,
      refresh_token: refreshToken,
      expires_in: 30 * 24 * 3600
    };
  }

  exchangeAuthorizationCode({ code, clientId, redirectUri }) {
    this._pruneExpiredCodes();
    const entry = this.authCodes.get(code);
    if (!entry) return { error: 'invalid_grant', message: 'Authorization code expired or invalid.' };
    if (entry.expiresAt <= Date.now()) {
      this.authCodes.delete(code);
      return { error: 'invalid_grant', message: 'Authorization code expired.' };
    }
    if (entry.clientId && clientId && entry.clientId !== clientId) {
      return { error: 'invalid_client', message: 'Client ID mismatch.' };
    }
    if (entry.redirectUri && redirectUri && entry.redirectUri !== redirectUri) {
      return { error: 'invalid_grant', message: 'Redirect URI mismatch.' };
    }

    this.authCodes.delete(code);
    const tokens = this.issueTokensForUser(entry.userId);
    if (!tokens) return { error: 'invalid_grant', message: 'Linked user no longer exists.' };
    return { tokens };
  }

  refreshAccessToken(refreshToken) {
    try {
      const decoded = jwt.verify(refreshToken, config.jwtSecret);
      if (decoded.aud !== TOKEN_AUDIENCE || decoded.typ !== 'refresh') {
        return { error: 'invalid_grant', message: 'Invalid refresh token.' };
      }
      const tokens = this.issueTokensForUser(decoded.id);
      if (!tokens) return { error: 'invalid_grant', message: 'Linked user no longer exists.' };
      return { tokens };
    } catch (_) {
      return { error: 'invalid_grant', message: 'Refresh token expired or invalid.' };
    }
  }

  verifyAccessToken(token) {
    if (!token || typeof token !== 'string') return null;
    try {
      const decoded = jwt.verify(token, config.jwtSecret);
      // Accept both assistant OAuth access tokens and standard app JWTs
      if (decoded.aud && decoded.aud !== TOKEN_AUDIENCE) return null;
      if (decoded.typ && decoded.typ !== 'access') return null;
      const user = storage.findUserById(decoded.id);
      if (!user) return null;
      return {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role
      };
    } catch (_) {
      return null;
    }
  }
}

module.exports = new AssistantOAuthService();
