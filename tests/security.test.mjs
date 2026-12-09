import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { createRequire } from 'node:module';

const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'electronova-sec-test-'));

process.env.KEEPALIVE_ENABLED = 'false';
process.env.SMARTNEST_ENABLED = 'false';
process.env.NODE_ENV = 'test';
process.env.DATA_DIR = tmpDataDir;
process.env.ADMIN_EMAIL = 'owner@electronova.test';
process.env.ADMIN_PASSWORD = 'SuperSecretOwnerPass123!';
delete process.env.ALLOW_REGISTRATION;
delete process.env.REQUIRE_TELEMETRY_WS_AUTH;
delete process.env.OTA_ALLOWED_HOSTS;
delete process.env.ENABLE_ALEXA_WEBHOOK;
delete process.env.ASSISTANT_OAUTH_CLIENT_ID;
delete process.env.ASSISTANT_OAUTH_CLIENT_SECRET;
delete process.env.ALEXA_SKILL_ID;

const require = createRequire(import.meta.url);
const config = require('../src/config');
const app = require('../src/app');
const storage = require('../src/services/storageService');
const mqttService = require('../src/services/mqttService');
const deviceGateway = require('../src/services/deviceGateway');
const authMiddleware = require('../src/middlewares/auth.middleware');
const assistantOAuth = require('../src/services/assistantOAuthService');

function jsonReq(baseUrl, reqPath, method = 'GET', body = null, token = null, extraHeaders = {}) {
  const headers = { 'Content-Type': 'application/json', ...extraHeaders };
  if (token) headers.Authorization = `Bearer ${token}`;
  return fetch(`${baseUrl}${reqPath}`, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined
  }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));
}

function wsConnectExpectReject(url, options = {}) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, options);
    ws.on('unexpected-response', (_req, res) => {
      const code = res.statusCode;
      res.resume();
      try { ws.terminate(); } catch (_) {}
      resolve(code);
    });
    ws.on('open', () => {
      try { ws.terminate(); } catch (_) {}
      reject(new Error('Expected WebSocket upgrade to be rejected, but it opened'));
    });
    ws.on('error', (err) => {
      if (!ws._rejected) reject(err);
    });
  });
}

function waitForMsg(ws, predicate, timeoutMs = 2500) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => {
      ws.off('message', onMsg);
      reject(new Error('Timed out waiting for WebSocket message'));
    }, timeoutMs);
    function onMsg(raw) {
      try {
        const msg = JSON.parse(raw.toString());
        if (predicate(msg)) {
          clearTimeout(t);
          ws.off('message', onMsg);
          resolve(msg);
        }
      } catch (_) {}
    }
    ws.on('message', onMsg);
  });
}

test('1. Storage & Admin Seed: DATA_DIR, no default 123456 seed, min 10-char password, legacy hash purge', async () => {
  assert.equal(storage.dataDir, path.resolve(tmpDataDir));
  assert.ok(fs.existsSync(path.join(tmpDataDir, 'store.json')));

  // Subprocess 1: No ADMIN_EMAIL/ADMIN_PASSWORD -> 0 users seeded
  const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'electronova-empty-'));
  try {
    const out = execFileSync(
      process.execPath,
      ['-e', "const s = require('./src/services/storageService'); console.log(JSON.stringify({ users: s.data.users, file: s.dataFile }));"],
      {
        cwd: process.cwd(),
        env: {
          ...process.env,
          DATA_DIR: emptyDir,
          ADMIN_EMAIL: '',
          ADMIN_PASSWORD: ''
        },
        encoding: 'utf8'
      }
    ).trim();
    const res = JSON.parse(out.split('\n').pop());
    assert.equal(res.users.length, 0);
    assert.equal(path.dirname(res.file), path.resolve(emptyDir));
  } finally {
    fs.rmSync(emptyDir, { recursive: true, force: true });
  }

  // Subprocess 2: Short password (< 10 chars) -> owner NOT seeded
  const shortDir = fs.mkdtempSync(path.join(os.tmpdir(), 'electronova-short-'));
  try {
    const out = execFileSync(
      process.execPath,
      ['-e', "const s = require('./src/services/storageService'); console.log(JSON.stringify(s.data.users));"],
      {
        cwd: process.cwd(),
        env: {
          ...process.env,
          DATA_DIR: shortDir,
          ADMIN_EMAIL: 'short@electronova.test',
          ADMIN_PASSWORD: 'short9chr'
        },
        encoding: 'utf8'
      }
    ).trim();
    const users = JSON.parse(out.split('\n').pop());
    assert.equal(users.length, 0);
  } finally {
    fs.rmSync(shortDir, { recursive: true, force: true });
  }

  // Subprocess 3: Legacy store.json containing 123456 hash is purged and replaced by ADMIN_EMAIL/ADMIN_PASSWORD
  const legacyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'electronova-legacy-'));
  try {
    fs.writeFileSync(
      path.join(legacyDir, 'store.json'),
      JSON.stringify({
        users: [
          {
            id: 'admin_1',
            name: 'Legacy Admin',
            email: 'admin@electronova.local',
            passwordHash: '$2a$10$kmPmay90Zr7CC2vxBlMGL.bqriw3X1Zm0XFUiqsZFBwJe9kWgzmwu',
            role: 'owner'
          }
        ],
        device: { id: 'EN_SIM1', outlets: [], safety: {}, schedules: [] },
        telemetryHistory: [],
        eventLogs: []
      }),
      'utf8'
    );
    const out = execFileSync(
      process.execPath,
      ['-e', "const s = require('./src/services/storageService'); console.log(JSON.stringify(s.data.users));"],
      {
        cwd: process.cwd(),
        env: {
          ...process.env,
          DATA_DIR: legacyDir,
          ADMIN_EMAIL: 'newowner@electronova.test',
          ADMIN_PASSWORD: 'BrandNewStrongPassword99!'
        },
        encoding: 'utf8'
      }
    ).trim();
    const users = JSON.parse(out.split('\n').pop());
    assert.equal(users.length, 1);
    assert.equal(users[0].email, 'newowner@electronova.test');
    assert.equal(users[0].role, 'owner');
    assert.notEqual(users[0].passwordHash, '$2a$10$kmPmay90Zr7CC2vxBlMGL.bqriw3X1Zm0XFUiqsZFBwJe9kWgzmwu');
    assert.equal(bcrypt.compareSync('123456', users[0].passwordHash), false);
    assert.equal(bcrypt.compareSync('BrandNewStrongPassword99!', users[0].passwordHash), true);
  } finally {
    fs.rmSync(legacyDir, { recursive: true, force: true });
  }
});

test('2-8. Security Hardening E2E: Registration, Owner-Only, OTA, Device GW, Alexa, OAuth, /ws/telemetry', async (t) => {
  const ownerUser = storage.findUserByEmail('owner@electronova.test');
  assert.ok(ownerUser, 'Owner should be seeded from ADMIN_EMAIL/ADMIN_PASSWORD');
  const ownerToken = jwt.sign({ id: ownerUser.id, email: ownerUser.email, role: 'owner' }, config.jwtSecret);

  const memberUser = storage.createUser({
    id: 'usr_member_test',
    name: 'Regular Member',
    email: 'member@electronova.test',
    passwordHash: bcrypt.hashSync('MemberPass123!', 10),
    role: 'member',
    createdAt: new Date().toISOString()
  });
  const memberToken = jwt.sign({ id: memberUser.id, email: memberUser.email, role: 'member' }, config.jwtSecret);

  const server = http.createServer(app);
  const telemetryWss = new WebSocketServer({ noServer: true });
  telemetryWss.on('connection', (ws) => {
    ws.send(JSON.stringify({ type: 'init', data: storage.getDeviceState() }));
  });

  deviceGateway.init({
    onConnectDevice: (_deviceId, ws) => {
      storage.setDeviceOnline('ws');
      ws.send(JSON.stringify({ type: 'sync' }));
    },
    onDisconnectDevice: () => storage.setDeviceOffline(),
    onTelemetry: (_deviceId, payload, mode) => mqttService.handleDeviceTelemetry(payload, { retained: false, connectionMode: mode || 'ws' }),
    onDeviceEvent: () => {}
  });

  server.on('upgrade', (req, socket, head) => {
    const pathname = new URL(req.url, `http://${req.headers.host || 'localhost'}`).pathname;
    if (pathname === '/ws/telemetry') {
      const user = authMiddleware.verifyWsJwt(req);
      if (config.requireTelemetryWsAuth && !user) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }
      req.user = user || null;
      return telemetryWss.handleUpgrade(req, socket, head, (ws) => telemetryWss.emit('connection', ws, req));
    }
    if (pathname === '/ws/device') {
      return deviceGateway.handleUpgrade(req, socket, head);
    }
    socket.destroy();
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;
  const wsBase = `ws://127.0.0.1:${port}`;

  t.after(async () => {
    config.requireTelemetryWsAuth = false;
    deviceGateway.stop();
    telemetryWss.close();
    storage.setDeviceOffline();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpDataDir, { recursive: true, force: true });
  });

  // ── Fix 2: Registration disabled by default (403) ──
  assert.equal(config.allowRegistration, false);
  const regDisabled = await jsonReq(baseUrl, '/api/auth/register', 'POST', {
    name: 'Attacker',
    email: 'attacker@example.com',
    password: 'Password123!'
  });
  assert.equal(regDisabled.status, 403);

  config.allowRegistration = true;
  const regEnabled = await jsonReq(baseUrl, '/api/auth/register', 'POST', {
    name: 'Allowed Member',
    email: 'allowed@example.com',
    password: 'Password123!'
  });
  assert.equal(regEnabled.status, 201);
  config.allowRegistration = false;

  // Connect ESP32 with valid token so device-dependent routes can be tested
  config.deviceGateway.authToken = 'sec_dev_tok_999';
  config.deviceGateway.requireAuthToken = true;
  const espWs = new WebSocket(`${wsBase}/ws/device?deviceId=EN_SIM1&token=sec_dev_tok_999`);
  const syncP = waitForMsg(espWs, (m) => m.type === 'sync');
  await new Promise((resolve) => espWs.on('open', resolve));
  await syncP;
  espWs.send(JSON.stringify({ type: 'telemetry', temp: 28, volts: 220, amps: 0.5, outlets: [false, false, false, false], alert: 'OK' }));
  await new Promise((r) => setTimeout(r, 60));

  // ── Fix 3: Owner-only middleware rejects member (403) on sensitive routes & voice cannot bypass ──
  const memberOta = await jsonReq(baseUrl, '/api/telemetry/ota', 'POST', { url: 'https://fw.example.com/app.bin' }, memberToken);
  assert.equal(memberOta.status, 403);
  const memberDevice = await jsonReq(baseUrl, '/api/telemetry/device', 'POST', { deviceId: 'EN_HIJACK' }, memberToken);
  assert.equal(memberDevice.status, 403);
  const memberReset = await jsonReq(baseUrl, '/api/telemetry/energy/reset', 'POST', {}, memberToken);
  assert.equal(memberReset.status, 403);
  const memberUnlock = await jsonReq(baseUrl, '/api/safety/unlock', 'POST', {}, memberToken);
  assert.equal(memberUnlock.status, 403);

  // Voice live-action cannot invoke owner-only tools
  for (const forbiddenTool of ['unlock', 'ota', 'switch_device', 'reset_energy']) {
    const voiceTry = await jsonReq(baseUrl, '/api/voice/live-action', 'POST', { name: forbiddenTool, args: {} }, memberToken);
    assert.equal(voiceTry.status, 400);
  }

  // Owner succeeds on owner-only routes
  const ownerReset = await jsonReq(baseUrl, '/api/telemetry/energy/reset', 'POST', {}, ownerToken);
  assert.equal(ownerReset.status, 200);
  const ownerUnlock = await jsonReq(baseUrl, '/api/safety/unlock', 'POST', {}, ownerToken);
  assert.equal(ownerUnlock.status, 200);
  const ownerSwitch = await jsonReq(baseUrl, '/api/telemetry/device', 'POST', { deviceId: 'EN_SIM1' }, ownerToken);
  assert.equal(ownerSwitch.status, 200);
  storage.setDeviceOnline('ws');

  // ── Fix 4: OTA URL allowlist (empty = disabled, https only, exact hostname match) ──
  config.deviceGateway.otaAllowedHosts = [];
  const otaDisabled = await jsonReq(baseUrl, '/api/telemetry/ota', 'POST', { url: 'https://releases.electronova.io/fw.bin' }, ownerToken);
  assert.equal(otaDisabled.status, 403);

  config.deviceGateway.otaAllowedHosts = ['releases.electronova.io'];
  const otaHttp = await jsonReq(baseUrl, '/api/telemetry/ota', 'POST', { url: 'http://releases.electronova.io/fw.bin' }, ownerToken);
  assert.equal(otaHttp.status, 400);
  const otaEvilHost = await jsonReq(baseUrl, '/api/telemetry/ota', 'POST', { url: 'https://evil.com/fw.bin' }, ownerToken);
  assert.equal(otaEvilHost.status, 400);
  const otaSubstringSpoof = await jsonReq(baseUrl, '/api/telemetry/ota', 'POST', { url: 'https://releases.electronova.io.evil.com/fw.bin' }, ownerToken);
  assert.equal(otaSubstringSpoof.status, 400);
  const otaPrefixSpoof = await jsonReq(baseUrl, '/api/telemetry/ota', 'POST', { url: 'https://fake-releases.electronova.io/fw.bin' }, ownerToken);
  assert.equal(otaPrefixSpoof.status, 400);

  const otaCmdP = waitForMsg(espWs, (m) => m.type === 'ota');
  const otaValid = await jsonReq(baseUrl, '/api/telemetry/ota', 'POST', { url: 'https://releases.electronova.io/fw.bin', version: '4.3.0' }, ownerToken);
  assert.equal(otaValid.status, 200);
  const otaCmd = await otaCmdP;
  assert.equal(otaCmd.url, 'https://releases.electronova.io/fw.bin');

  // ── Fix 5: Device gateway requires DEVICE_AUTH_TOKEN by default in production (fail-closed) ──
  const prodRequireFlag = execFileSync(
    process.execPath,
    ['-e', "console.log(JSON.stringify(require('./src/config').deviceGateway.requireAuthToken))"],
    {
      cwd: process.cwd(),
      env: { ...process.env, NODE_ENV: 'production', REQUIRE_DEVICE_AUTH: '', DEVICE_AUTH_TOKEN: '' },
      encoding: 'utf8'
    }
  ).trim().split('\n').pop();
  assert.equal(prodRequireFlag, 'true');

  // Wrong token -> 401
  const badDevCode = await wsConnectExpectReject(`${wsBase}/ws/device?deviceId=EN_SIM1&token=wrong`);
  assert.equal(badDevCode, 401);

  // Empty token with requireAuthToken=true -> fail-closed 503
  config.deviceGateway.authToken = '';
  config.deviceGateway.requireAuthToken = true;
  const failClosedCode = await wsConnectExpectReject(`${wsBase}/ws/device?deviceId=EN_SIM1`);
  assert.equal(failClosedCode, 503);
  config.deviceGateway.authToken = 'sec_dev_tok_999';

  // ── Fix 6: POST /api/assistants/alexa disabled by default; when enabled, enforces auth ──
  assert.equal(config.assistants.enableAlexaWebhook, false);
  const alexaOff = await jsonReq(baseUrl, '/api/assistants/alexa', 'POST', {
    directive: {
      header: { namespace: 'Alexa.Discovery', name: 'Discover', payloadVersion: '3', messageId: 'm0' },
      payload: {}
    }
  });
  assert.equal(alexaOff.status, 503);

  config.assistants.enableAlexaWebhook = true;

  // Smart Home directive without token -> 401
  const alexaNoTok = await jsonReq(baseUrl, '/api/assistants/alexa', 'POST', {
    directive: {
      header: { namespace: 'Alexa.PowerController', name: 'TurnOn', payloadVersion: '3', messageId: 'm1' },
      endpoint: { endpointId: 'electronova-outlet-1' },
      payload: {}
    }
  });
  assert.equal(alexaNoTok.status, 401);

  // Smart Home directive with invalid token -> 401
  const alexaBadTok = await jsonReq(baseUrl, '/api/assistants/alexa', 'POST', {
    directive: {
      header: { namespace: 'Alexa.PowerController', name: 'TurnOn', payloadVersion: '3', messageId: 'm2' },
      endpoint: { endpointId: 'electronova-outlet-1', scope: { type: 'BearerToken', token: 'invalid.jwt.tok' } },
      payload: {}
    }
  });
  assert.equal(alexaBadTok.status, 401);

  // Smart Home directive with valid OAuth token -> 200
  const issuedTokens = assistantOAuth.issueTokensForUser(ownerUser.id);
  const alexaValidTok = await jsonReq(baseUrl, '/api/assistants/alexa', 'POST', {
    directive: {
      header: { namespace: 'Alexa.Discovery', name: 'Discover', payloadVersion: '3', messageId: 'm3' },
      payload: { scope: { type: 'BearerToken', token: issuedTokens.access_token } }
    }
  });
  assert.equal(alexaValidTok.status, 200);
  assert.equal(alexaValidTok.body.event.header.name, 'Discover.Response');

  // Custom Skill without ALEXA_SKILL_ID configured -> 503
  config.assistants.alexaSkillId = '';
  const customNoSkill = await jsonReq(baseUrl, '/api/assistants/alexa', 'POST', {
    version: '1.0',
    session: { application: { applicationId: 'amzn1.ask.skill.any' } },
    request: { type: 'LaunchRequest' }
  });
  assert.equal(customNoSkill.status, 503);

  // Custom Skill with wrong Skill ID -> 403
  config.assistants.alexaSkillId = 'amzn1.ask.skill.real-id';
  const customWrongSkill = await jsonReq(baseUrl, '/api/assistants/alexa', 'POST', {
    version: '1.0',
    session: { application: { applicationId: 'amzn1.ask.skill.fake-id' } },
    request: { type: 'LaunchRequest' }
  });
  assert.equal(customWrongSkill.status, 403);

  // Custom Skill with right Skill ID but missing signature headers -> 401
  const customNoSig = await jsonReq(baseUrl, '/api/assistants/alexa', 'POST', {
    version: '1.0',
    session: { application: { applicationId: 'amzn1.ask.skill.real-id' } },
    request: { type: 'LaunchRequest' }
  });
  assert.equal(customNoSig.status, 401);

  // Authenticated /api/assistants/simulate still works (and unauthenticated is 401)
  const simUnauth = await jsonReq(baseUrl, '/api/assistants/simulate', 'POST', { platform: 'alexa' });
  assert.equal(simUnauth.status, 401);
  const simAuth = await jsonReq(baseUrl, '/api/assistants/simulate', 'POST', { platform: 'alexa' }, ownerToken);
  assert.equal(simAuth.status, 200);
  assert.equal(simAuth.body.success, true);

  // ── Fix 7: OAuth requires client ID + secret, and exact HTTPS Google/Alexa redirect_uri host ──
  config.assistants.oauthClientId = '';
  config.assistants.oauthClientSecret = '';
  const oauthDisabledGet = await fetch(`${baseUrl}/oauth/authorize?client_id=x&redirect_uri=https://pitangui.amazon.com/api/skill/link/123&response_type=code`);
  assert.equal(oauthDisabledGet.status, 503);
  const oauthDisabledToken = await jsonReq(baseUrl, '/oauth/token', 'POST', { grant_type: 'authorization_code', code: 'abc' });
  assert.equal(oauthDisabledToken.status, 503);

  config.assistants.oauthClientId = 'oauth_cid';
  config.assistants.oauthClientSecret = 'oauth_csec';

  // Reject non-HTTPS, unknown host, and substring-spoofed host
  for (const badRedirect of [
    'http://pitangui.amazon.com/api/skill/link/123',
    'https://evil.com/cb',
    'https://pitangui.amazon.com.evil.com/cb',
    'https://fake-oauth-redirect.googleusercontent.com/cb'
  ]) {
    const r = await fetch(`${baseUrl}/oauth/authorize?client_id=oauth_cid&redirect_uri=${encodeURIComponent(badRedirect)}&response_type=code`);
    assert.equal(r.status, 400, `Expected 400 for redirect_uri=${badRedirect}, got ${r.status}`);
  }

  // Accept exact known Google/Alexa redirect host
  const goodOauth = await fetch(`${baseUrl}/oauth/authorize?client_id=oauth_cid&redirect_uri=${encodeURIComponent('https://pitangui.amazon.com/api/skill/link/M123')}&response_type=code`);
  assert.equal(goodOauth.status, 200);

  // ── Fix 8: /ws/telemetry keeps guest/mobile open when REQUIRE_TELEMETRY_WS_AUTH=false, enforces JWT when true ──
  assert.equal(config.requireTelemetryWsAuth, false);
  const wsGuest = new WebSocket(`${wsBase}/ws/telemetry`);
  const initGuest = await waitForMsg(wsGuest, (m) => m.type === 'init');
  assert.equal(initGuest.type, 'init');
  wsGuest.close();

  config.requireTelemetryWsAuth = true;
  const wsNoAuth = await wsConnectExpectReject(`${wsBase}/ws/telemetry`);
  assert.equal(wsNoAuth, 401);
  const wsBadAuth = await wsConnectExpectReject(`${wsBase}/ws/telemetry?token=not.a.valid.jwt`);
  assert.equal(wsBadAuth, 401);

  // Valid JWT via query param
  const wsQuery = new WebSocket(`${wsBase}/ws/telemetry?token=${encodeURIComponent(ownerToken)}`);
  const initQ = await waitForMsg(wsQuery, (m) => m.type === 'init');
  assert.equal(initQ.type, 'init');
  wsQuery.close();

  // Valid JWT via Authorization header
  const wsHeader = new WebSocket(`${wsBase}/ws/telemetry`, {
    headers: { Authorization: `Bearer ${memberToken}` }
  });
  const initH = await waitForMsg(wsHeader, (m) => m.type === 'init');
  assert.equal(initH.type, 'init');
  wsHeader.close();
  config.requireTelemetryWsAuth = false;

  espWs.close();
});
