import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

process.env.KEEPALIVE_ENABLED = 'false';
process.env.SMARTNEST_ENABLED = 'false';
process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = '';
process.env.ADMIN_EMAIL = 'owner@electronova.test';
process.env.ADMIN_PASSWORD = 'TestOwnerPassword123!';
process.env.ADMIN_EMAILS = 'super.admin@electronova.test,extra.admin@electronova.test';
process.env.ALLOW_REGISTRATION = 'true';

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

test('Admin Users API (/api/admin/users) authorization, isAdmin flags, and sanitized output', async (t) => {
  const origAllowReg = config.allowRegistration;
  const origWebClientId = config.googleAuth.webClientId;
  const origClientIds = [...config.googleAuth.clientIds];

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  t.after(async () => {
    authController._resetGoogleVerifier();
    config.allowRegistration = origAllowReg;
    config.googleAuth.webClientId = origWebClientId;
    config.googleAuth.clientIds = origClientIds;

    if (initialStoreExists && initialStoreContent !== null) {
      fs.writeFileSync(STORE_PATH, initialStoreContent, 'utf8');
    } else if (fs.existsSync(STORE_PATH)) {
      fs.unlinkSync(STORE_PATH);
    }
    await new Promise((resolve) => server.close(resolve));
  });

  await storage.init();

  // 1. Unauthenticated request -> 401
  const unauthRes = await jsonReq(baseUrl, '/api/admin/users');
  assert.equal(unauthRes.status, 401);

  // 2. Register a regular member user -> isAdmin: false, /api/admin/users -> 403
  config.allowRegistration = true;
  const regRes = await jsonReq(baseUrl, '/api/auth/register', 'POST', {
    name: 'Regular Member',
    email: 'member.test@example.com',
    password: 'MemberPassword123'
  });
  assert.equal(regRes.status, 201);
  assert.equal(regRes.body.user.isAdmin, false);

  const memberMe = await jsonReq(baseUrl, '/api/auth/me', 'GET', null, regRes.body.token);
  assert.equal(memberMe.status, 200);
  assert.equal(memberMe.body.user.isAdmin, false);

  const memberForbidden = await jsonReq(baseUrl, '/api/admin/users', 'GET', null, regRes.body.token);
  assert.equal(memberForbidden.status, 403);

  // 3. Env-configured Admin (ADMIN_EMAILS) via Google Sign-In even when ALLOW_REGISTRATION=false
  config.allowRegistration = false;
  config.googleAuth.webClientId = 'test-web-client.apps.googleusercontent.com';
  config.googleAuth.clientIds = ['test-web-client.apps.googleusercontent.com'];
  authController._setGoogleVerifier(async ({ idToken }) => {
    if (idToken === 'super_admin_google_token') {
      return {
        email: 'super.admin@electronova.test',
        email_verified: true,
        name: 'Primary Admin',
        picture: 'https://example.com/admin.png'
      };
    }
    if (idToken === 'extra_admin_google_token') {
      return {
        email: 'extra.admin@electronova.test',
        email_verified: true,
        name: 'Extra Admin'
      };
    }
    throw new Error('Bad token');
  });

  const superAdminLogin = await jsonReq(baseUrl, '/api/auth/google', 'POST', {
    idToken: 'super_admin_google_token'
  });
  assert.equal(superAdminLogin.status, 200);
  assert.equal(superAdminLogin.body.user.email, 'super.admin@electronova.test');
  assert.equal(superAdminLogin.body.user.isAdmin, true);
  assert.equal(superAdminLogin.body.user.role, 'owner');

  const superAdminMe = await jsonReq(baseUrl, '/api/auth/me', 'GET', null, superAdminLogin.body.token);
  assert.equal(superAdminMe.status, 200);
  assert.equal(superAdminMe.body.user.isAdmin, true);

  // 4. Extra admin from ADMIN_EMAILS also gets isAdmin: true and access
  const extraAdminLogin = await jsonReq(baseUrl, '/api/auth/google', 'POST', {
    idToken: 'extra_admin_google_token'
  });
  assert.equal(extraAdminLogin.status, 200);
  assert.equal(extraAdminLogin.body.user.isAdmin, true);

  // 5. GET /api/admin/users as Env Admin -> 200 with summary, users, and NO passwordHash
  const adminUsersRes = await jsonReq(baseUrl, '/api/admin/users', 'GET', null, superAdminLogin.body.token);
  assert.equal(adminUsersRes.status, 200);
  assert.equal(adminUsersRes.body.success, true);
  assert.ok(adminUsersRes.body.summary.totalUsers >= 3);
  assert.ok(adminUsersRes.body.summary.googleUsers >= 2);
  assert.ok(adminUsersRes.body.summary.activeRecently >= 3);
  assert.ok(Array.isArray(adminUsersRes.body.users));

  const superAdminRow = adminUsersRes.body.users.find((u) => u.email === 'super.admin@electronova.test');
  assert.ok(superAdminRow);
  assert.equal(superAdminRow.isAdmin, true);
  assert.equal(superAdminRow.authProvider, 'google');
  assert.equal(superAdminRow.avatar, 'https://example.com/admin.png');

  const memberRow = adminUsersRes.body.users.find((u) => u.email === 'member.test@example.com');
  assert.ok(memberRow);
  assert.equal(memberRow.isAdmin, false);
  assert.equal(memberRow.authProvider, 'email');

  for (const u of adminUsersRes.body.users) {
    assert.equal(u.passwordHash, undefined, 'passwordHash must never be exposed');
  }
});
