import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import test from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { createRequire } from 'node:module';

process.env.KEEPALIVE_ENABLED = 'false';
process.env.SMARTNEST_ENABLED = 'false';
process.env.NODE_ENV = 'test';
process.env.ADMIN_EMAIL = 'owner@electronova.test';
process.env.ADMIN_PASSWORD = 'TestOwnerPassword123!';
process.env.ALLOW_REGISTRATION = 'false';

const require = createRequire(import.meta.url);
const STORE_PATH = path.resolve(process.cwd(), 'data/store.json');
const initialStoreExists = fs.existsSync(STORE_PATH);
const initialStoreContent = initialStoreExists ? fs.readFileSync(STORE_PATH, 'utf8') : null;

const config = require('../src/config');
const app = require('../src/app');
const storage = require('../src/services/storageService');
const authController = require('../src/controllers/authController');

function jsonReq(baseUrl, urlPath, method = 'GET', body = null, token = null) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  return fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined
  }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));
}

test('Google Auth (/api/auth/config & /api/auth/google) + StorageService JSON fallback & MongoDB fail-fast', async (t) => {
  const origAllowReg = config.allowRegistration;
  const origWebClientId = config.googleAuth.webClientId;
  const origClientIds = [...config.googleAuth.clientIds];
  const origMongoUri = process.env.MONGODB_URI;

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  t.after(async () => {
    authController._resetGoogleVerifier();
    config.allowRegistration = origAllowReg;
    config.googleAuth.webClientId = origWebClientId;
    config.googleAuth.clientIds = origClientIds;
    if (origMongoUri === undefined) delete process.env.MONGODB_URI;
    else process.env.MONGODB_URI = origMongoUri;

    if (initialStoreExists && initialStoreContent !== null) {
      fs.writeFileSync(STORE_PATH, initialStoreContent, 'utf8');
    } else if (fs.existsSync(STORE_PATH)) {
      fs.unlinkSync(STORE_PATH);
    }
    await new Promise((resolve) => server.close(resolve));
  });

  // 1. storageService.init() in JSON fallback mode (no MONGODB_URI)
  delete process.env.MONGODB_URI;
  const initRes = await storage.init();
  assert.equal(initRes.mode, 'json');
  assert.equal(storage.mode, 'json');
  assert.equal(storage.initialized, true);

  // 2. GET /api/auth/config when unconfigured
  config.googleAuth.webClientId = null;
  config.googleAuth.clientIds = [];
  config.allowRegistration = false;

  const cfgOff = await jsonReq(baseUrl, '/api/auth/config');
  assert.equal(cfgOff.status, 200);
  assert.deepEqual(cfgOff.body, {
    googleEnabled: false,
    googleWebClientId: null,
    allowRegistration: false
  });

  // 3. POST /api/auth/google returns 503 when unconfigured
  const unconfiguredRes = await jsonReq(baseUrl, '/api/auth/google', 'POST', { idToken: 'any.token' });
  assert.equal(unconfiguredRes.status, 503);

  // 4. Mobile-only GOOGLE_CLIENT_IDS keeps web googleEnabled=false
  config.googleAuth.clientIds = ['mobile-client-id.apps.googleusercontent.com'];
  config.googleAuth.webClientId = null;
  const cfgMobileOnly = await jsonReq(baseUrl, '/api/auth/config');
  assert.equal(cfgMobileOnly.status, 200);
  assert.equal(cfgMobileOnly.body.googleEnabled, false);
  assert.equal(cfgMobileOnly.body.googleWebClientId, null);

  // 5. Setting GOOGLE_WEB_CLIENT_ID enables web googleEnabled=true and auto-includes it in audience
  config.googleAuth.webClientId = 'web-client-id.apps.googleusercontent.com';
  const cfgOn = await jsonReq(baseUrl, '/api/auth/config');
  assert.equal(cfgOn.status, 200);
  assert.equal(cfgOn.body.googleEnabled, true);
  assert.equal(cfgOn.body.googleWebClientId, 'web-client-id.apps.googleusercontent.com');

  let capturedAudience = null;
  authController._setGoogleVerifier(async ({ idToken, audience }) => {
    capturedAudience = audience;
    if (idToken === 'invalid_token') {
      throw new Error('Wrong number of segments in token');
    }
    if (idToken === 'unverified_email_token') {
      return { email: 'owner@electronova.test', email_verified: false, name: 'Unverified' };
    }
    if (idToken === 'stranger_token') {
      return { email: 'stranger@example.com', email_verified: true, name: 'Stranger User' };
    }
    if (idToken === 'owner_token') {
      return {
        email: 'owner@electronova.test',
        email_verified: true,
        name: 'ElectroNova Owner',
        picture: 'https://example.com/avatar.png'
      };
    }
    throw new Error('Unknown token');
  });

  // 6. Invalid Google token -> 401
  const badTok = await jsonReq(baseUrl, '/api/auth/google', 'POST', { idToken: 'invalid_token' });
  assert.equal(badTok.status, 401);
  assert.ok(Array.isArray(capturedAudience));
  assert.ok(capturedAudience.includes('web-client-id.apps.googleusercontent.com'));
  assert.ok(capturedAudience.includes('mobile-client-id.apps.googleusercontent.com'));

  // 7. Unverified email -> 401
  const unverifiedTok = await jsonReq(baseUrl, '/api/auth/google', 'POST', { idToken: 'unverified_email_token' });
  assert.equal(unverifiedTok.status, 401);

  // 8. Unknown email when ALLOW_REGISTRATION=false -> 403
  config.allowRegistration = false;
  const blockedStranger = await jsonReq(baseUrl, '/api/auth/google', 'POST', { idToken: 'stranger_token' });
  assert.equal(blockedStranger.status, 403);

  // 9. Verified ADMIN_EMAIL -> 200 + valid owner JWT matching /api/auth/login payload structure
  const ownerRes = await jsonReq(baseUrl, '/api/auth/google', 'POST', { idToken: 'owner_token' });
  assert.equal(ownerRes.status, 200);
  assert.equal(ownerRes.body.success, true);
  assert.ok(typeof ownerRes.body.token === 'string' && ownerRes.body.token.length > 20);
  assert.equal(ownerRes.body.user.email, 'owner@electronova.test');
  assert.equal(ownerRes.body.user.role, 'owner');

  const decoded = jwt.verify(ownerRes.body.token, config.jwtSecret);
  assert.equal(decoded.email, 'owner@electronova.test');
  assert.equal(decoded.role, 'owner');

  // Verify the issued JWT works on /api/auth/me
  const meRes = await jsonReq(baseUrl, '/api/auth/me', 'GET', null, ownerRes.body.token);
  assert.equal(meRes.status, 200);
  assert.equal(meRes.body.user.role, 'owner');

  // 10. Unknown email when ALLOW_REGISTRATION=true -> 200 + member role
  config.allowRegistration = true;
  const allowedStranger = await jsonReq(baseUrl, '/api/auth/google', 'POST', { idToken: 'stranger_token' });
  assert.equal(allowedStranger.status, 200);
  assert.equal(allowedStranger.body.user.email, 'stranger@example.com');
  assert.equal(allowedStranger.body.user.role, 'member');

  // 11. storageService fail-fast when MONGODB_URI is set to an invalid URI (no silent fallback)
  process.env.MONGODB_URI = 'mongodb://127.0.0.1:1/?serverSelectionTimeoutMS=200&connectTimeoutMS=200';
  storage.initialized = false;
  await assert.rejects(
    () => storage.init(),
    /FATAL: Failed to connect to MongoDB/
  );
  delete process.env.MONGODB_URI;
  const recovered = await storage.init();
  assert.equal(recovered.mode, 'json');
});
