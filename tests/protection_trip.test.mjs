import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import jwt from 'jsonwebtoken';
import { createRequire } from 'node:module';

process.env.KEEPALIVE_ENABLED = 'false';
process.env.SMARTNEST_ENABLED = 'false';
process.env.NODE_ENV = 'test';
process.env.ADMIN_EMAIL = 'owner@electronova.test';
process.env.ADMIN_PASSWORD = 'TestOwnerPassword123!';

const require = createRequire(import.meta.url);
const STORE_PATH = path.resolve(process.cwd(), 'data/store.json');
const initialStoreExists = fs.existsSync(STORE_PATH);
const initialStoreContent = initialStoreExists ? fs.readFileSync(STORE_PATH, 'utf8') : null;

const config = require('../src/config');
const app = require('../src/app');
const mqttService = require('../src/services/mqttService');
const deviceGateway = require('../src/services/deviceGateway');
const storage = require('../src/services/storageService');

function jsonReq(baseUrl, reqPath, method = 'GET', body = null, token = null) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  return fetch(`${baseUrl}${reqPath}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined
  }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));
}

function waitForMsg(ws, predicate, timeoutMs = 3000) {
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

test('Protection Trip Pipeline: Level 1 (>7A), Level 2 (>12.8A Shedding), Level 3 (>16A All), Persistence & Ack', async (t) => {
  config.deviceGateway.authToken = 'test_prot_tok';
  const adminToken = jwt.sign({ id: 'admin_1', email: 'owner@electronova.test', role: 'owner' }, config.jwtSecret);

  const server = http.createServer(app);
  const telemetryWss = new WebSocketServer({ noServer: true });

  telemetryWss.on('connection', (ws) => {
    ws.send(JSON.stringify({
      type: 'init',
      data: {
        ...storage.getDeviceState(),
        connectionMode: mqttService.getConnectionMode(),
        recentSafetyLogs: storage.getPublicSafetyEvents(25)
      }
    }));
  });

  const onTelemetry = (devState) => {
    const payload = JSON.stringify({
      type: 'telemetry_update',
      data: {
        ...devState,
        connectionMode: mqttService.getConnectionMode(),
        recentSafetyLogs: storage.getPublicSafetyEvents(25)
      }
    });
    for (const c of telemetryWss.clients) {
      if (c.readyState === 1) c.send(payload);
    }
  };
  const onTrip = (trip) => {
    const payload = JSON.stringify({
      type: 'protection_trip',
      data: trip,
      deviceState: {
        ...storage.getDeviceState(),
        connectionMode: mqttService.getConnectionMode(),
        recentSafetyLogs: storage.getPublicSafetyEvents(25)
      }
    });
    for (const c of telemetryWss.clients) {
      if (c.readyState === 1) c.send(payload);
    }
  };

  mqttService.on('telemetry', onTelemetry);
  mqttService.on('protection_trip', onTrip);

  deviceGateway.init({
    onConnectDevice: () => {
      storage.setDeviceOnline('ws');
      mqttService.emit('telemetry', storage.getDeviceState());
    },
    onDisconnectDevice: () => {
      storage.setDeviceOffline();
      mqttService.emit('telemetry', storage.getDeviceState());
    },
    onTelemetry: (_devId, payload, mode) => {
      mqttService.handleDeviceTelemetry(payload, { retained: false, connectionMode: mode || 'ws' });
    },
    onDeviceEvent: (devId, msg) => {
      mqttService.handleDeviceEvent(devId, msg);
    }
  });

  server.on('upgrade', (req, socket, head) => {
    const p = new URL(req.url, 'http://localhost').pathname;
    if (p === '/ws/device') return deviceGateway.handleUpgrade(req, socket, head);
    if (p === '/ws/telemetry') {
      return telemetryWss.handleUpgrade(req, socket, head, (ws) => telemetryWss.emit('connection', ws, req));
    }
    socket.destroy();
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;
  const wsBase = `ws://127.0.0.1:${port}`;

  t.after(async () => {
    mqttService.off('telemetry', onTelemetry);
    mqttService.off('protection_trip', onTrip);
    deviceGateway.stop();
    telemetryWss.close();
    storage.setDeviceOffline();
    if (initialStoreExists && initialStoreContent !== null) {
      fs.writeFileSync(STORE_PATH, initialStoreContent, 'utf8');
    } else if (!initialStoreExists && fs.existsSync(STORE_PATH)) {
      fs.unlinkSync(STORE_PATH);
    }
    await new Promise((resolve) => server.close(resolve));
  });

  const espWs = new WebSocket(`${wsBase}/ws/device?deviceId=EN_SIM1&token=test_prot_tok`);
  await new Promise((resolve) => espWs.on('open', resolve));

  // Connect WebSocket viewer BEFORE trip
  const appWs1 = new WebSocket(`${wsBase}/ws/telemetry`);
  await waitForMsg(appWs1, (m) => m.type === 'init');

  // ── 1. Level 1 (>7A) protection_trip event from ESP32 -> banner, outlet card latched, logs, refresh persistence ──
  const tripPromise = waitForMsg(appWs1, (m) => m.type === 'protection_trip' && m.data?.level === 'outlet_overcurrent' && m.data?.outletId === 2);
  espWs.send(JSON.stringify({
    type: 'protection_trip',
    level: 'outlet_overcurrent',
    outlet: 2,
    current: 7.8,
    limit: 7.0,
    action: 'outlet_off',
    ts: 1796276950
  }));
  // Also send normal post-trip heartbeat with amps=0 & outlets[1]=false (must NOT wipe banner or trip state!)
  espWs.send(JSON.stringify({
    type: 'telemetry',
    src: 'prot',
    temp: 31.0,
    amps: 13.0, // total still >12.8A while P1+P3+P4 run, simulating load still high!
    outlets: [true, false, true, true],
    outletAmps: [1.5, 0.0, 6.0, 5.5],
    outletTripped: [false, true, false, false],
    lastTripReason: 'OUTLET_OVERCURRENT',
    alert: 'OUTLET_OVERCURRENT'
  }));
  const tripEvt = await tripPromise;
  assert.match(tripEvt.data.reasonText, /7\.8 A/);
  assert.match(tripEvt.data.reasonText, /7 A/);

  // ── 2. Trying to re-enable tripped outlet 2 while load >= 12.8A MUST fail (403) ──
  const rejectHighLoad = await jsonReq(baseUrl, '/api/outlets/2', 'POST', { state: true }, adminToken);
  assert.equal(rejectHighLoad.status, 403);

  // ── 3. Simulating Browser Refresh / Opening Page After Trip Happened While Closed ──
  const freshWs = new WebSocket(`${wsBase}/ws/telemetry`);
  const initSnap = await waitForMsg(freshWs, (m) => m.type === 'init');
  assert.equal(initSnap.data.safety.activeTrip.level, 'outlet_overcurrent');
  assert.equal(initSnap.data.safety.activeTrip.acknowledged, false);
  assert.equal(initSnap.data.diagnostics.outletLastTrips['2'].tripped, true);
  assert.ok(initSnap.data.recentSafetyLogs.some((e) => e.action === 'protection_trip' && e.details?.outletId === 2));
  freshWs.close();

  // Also verify /api/telemetry/live preserves banner & trip across HTTP poll
  const liveAfter = await jsonReq(baseUrl, '/api/telemetry/live');
  assert.equal(liveAfter.status, 200);
  assert.equal(liveAfter.body.device.safety.activeTrip.outletId, 2);
  assert.equal(liveAfter.body.device.safety.activeTrip.acknowledged, false);

  // Lower load below 12.8A -> manual re-enable clears outlet 2 trip flag!
  espWs.send(JSON.stringify({
    type: 'telemetry',
    src: 'hb',
    temp: 30.0,
    amps: 2.0,
    outlets: [true, false, false, false],
    outletAmps: [2.0, 0.0, 0.0, 0.0],
    outletTripped: [false, true, false, false],
    alert: 'OK'
  }));
  await waitForMsg(appWs1, (m) => m.type === 'telemetry_update' && m.data?.safety?.totalAmps === 2.0);
  const reenableOk = await jsonReq(baseUrl, '/api/outlets/2', 'POST', { state: true }, adminToken);
  assert.equal(reenableOk.status, 200);
  assert.equal(storage.getDeviceState().diagnostics.outletLastTrips['2'].tripped, false);

  // ── 4. Acknowledge banner via POST /api/safety/acknowledge ──
  const ackRes = await jsonReq(baseUrl, '/api/safety/acknowledge', 'POST', {}, adminToken);
  assert.equal(ackRes.status, 200);
  assert.equal(ackRes.body.activeTrip.acknowledged, true);

  // ── 5. Level 2 (>12.8A sustained) Priority Shedding: cuts P4 FIRST, preserves P1 ──
  const shedCmdPromise = waitForMsg(espWs, (m) => m.type === 'outlet' && m.id === 4 && m.state === false);
  const shedEventPromise = waitForMsg(appWs1, (m) => m.type === 'protection_trip' && m.data?.level === 'priority_shed' && m.data?.outletId === 4);
  espWs.send(JSON.stringify({
    type: 'telemetry',
    src: 'hb',
    temp: 33.0,
    amps: 15.6, // triggers urgent Level 2 shedding in backend
    outlets: [true, true, true, true],
    outletAmps: [2.0, 4.6, 4.5, 4.5],
    alert: 'OK'
  }));
  await shedCmdPromise;
  const shedEvt = await shedEventPromise;
  assert.equal(shedEvt.data.outletId, 4);
  assert.equal(storage.getDeviceState().outlets[0].state, true); // P1 stays ON & protected!

  // ── 6. Level 3 (>16A) Overload: cuts ALL outlets (even P1!), records SINGLE event, all 4 cards tripped ──
  const allOffPromise = waitForMsg(espWs, (m) => m.type === 'all' && m.state === false);
  const logsBeforeL3 = storage.data.eventLogs.length;
  espWs.send(JSON.stringify({
    type: 'telemetry',
    src: 'hb',
    temp: 34.0,
    amps: 17.5,
    outlets: [true, true, true, false],
    outletAmps: [5.5, 6.0, 6.0, 0.0],
    alert: 'OK'
  }));
  await allOffPromise;
  const afterL3 = storage.getDeviceState();
  assert.equal(afterL3.outlets.some((o) => o.state), false); // even P1 cut!
  assert.equal(afterL3.safety.activeTrip.level, 'strip_overload');
  assert.equal(afterL3.safety.activeTrip.acknowledged, false);
  for (const id of [1, 2, 3, 4]) {
    assert.equal(afterL3.diagnostics.outletLastTrips[id].tripped, true);
  }
  // Ensure ONE consolidated protection_trip log entry (not 4 duplicate logs)
  const addedProtectionLogs = storage.data.eventLogs
    .slice(0, storage.data.eventLogs.length - logsBeforeL3)
    .filter((e) => e.action === 'protection_trip');
  assert.equal(addedProtectionLogs.length, 1);

  // Even after subsequent amps=0 telemetry arrives, OVERLOAD lock + unacked banner MUST persist until unlocked/acked!
  espWs.send(JSON.stringify({
    type: 'telemetry',
    src: 'prot',
    temp: 33.0,
    amps: 0.0,
    outlets: [false, false, false, false],
    outletAmps: [0, 0, 0, 0],
    alert: 'OVERLOAD'
  }));
  await waitForMsg(appWs1, (m) => m.type === 'telemetry_update' && m.data?.safety?.totalAmps === 0);
  const blockedWhileUnacked = await jsonReq(baseUrl, '/api/outlets/1', 'POST', { state: true }, adminToken);
  assert.equal(blockedWhileUnacked.status, 403);
  assert.equal(storage.getDeviceState().safety.activeTrip.acknowledged, false);

  appWs1.close();
  espWs.close();
});

test('Timestamp Guard (<1.7e9), Analytics Sample Threshold, Security Fail-Closed & Disconnect Reason', async (t) => {
  const analyticsService = require('../src/services/analyticsService');
  const safetyService = require('../src/services/safetyService');
  safetyService._recentTripKeys.clear();
  storage.data.device.safety.activeTrip = null;

  // ── 1. Reject pre-2023 / uptime timestamps (< 1.7e9) in protection_trip & persisted store.json ──
  config.deviceGateway.authToken = 'test_prot_tok_2';
  config.deviceGateway.allowUnauthenticated = false;
  const server = http.createServer(app);
  let disconnectInfo = null;

  deviceGateway.init({
    onConnectDevice: () => {
      storage.setDeviceOnline('ws');
    },
    onDisconnectDevice: (_deviceId, info) => {
      disconnectInfo = info;
      storage.logEvent({ source: 'gateway', action: 'offline', details: { deviceId: 'EN_SIM1', ...info } });
      storage.setDeviceOffline();
    },
    onTelemetry: (_devId, payload, mode) => {
      mqttService.handleDeviceTelemetry(payload, { retained: false, connectionMode: mode || 'ws' });
    },
    onDeviceEvent: (devId, msg) => {
      mqttService.handleDeviceEvent(devId, msg);
    }
  });

  server.on('upgrade', (req, socket, head) => {
    const p = new URL(req.url, 'http://localhost').pathname;
    if (p === '/ws/device') return deviceGateway.handleUpgrade(req, socket, head);
    socket.destroy();
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const wsBase = `ws://127.0.0.1:${port}`;

  t.after(async () => {
    deviceGateway.stop();
    storage.setDeviceOffline();
    if (initialStoreExists && initialStoreContent !== null) {
      fs.writeFileSync(STORE_PATH, initialStoreContent, 'utf8');
    } else if (!initialStoreExists && fs.existsSync(STORE_PATH)) {
      fs.unlinkSync(STORE_PATH);
    }
    await new Promise((resolve) => server.close(resolve));
  });

  const espWs = new WebSocket(`${wsBase}/ws/device?deviceId=EN_SIM1&token=test_prot_tok_2`);
  await new Promise((resolve) => espWs.on('open', resolve));

  // Send uptime seconds ts=43320 (Jan 1 1970 14:14 Cairo!) -> backend MUST substitute Date.now() >= 1.7e12
  const tripSeen = new Promise((resolve) => {
    const handler = (trip) => {
      mqttService.off('protection_trip', handler);
      resolve(trip);
    };
    mqttService.on('protection_trip', handler);
  });
  espWs.send(JSON.stringify({
    type: 'protection_trip',
    level: 'outlet_overcurrent',
    outlet: 3,
    current: 7.4,
    limit: 7.0,
    action: 'outlet_off',
    ts: 43320
  }));
  const trip = await tripSeen;
  assert.ok(Number(trip.ts) >= 1700000000000, `Expected trip.ts >= 1.7e12, got ${trip.ts}`);

  // Test loadData() sanitizing pre-2023 persisted timestamps in store.json
  storage.data.device.safety.activeTrip = {
    id: 'legacy_trip',
    level: 'strip_overload',
    ts: 43320000,
    timestamp: '1970-01-01T12:14:00.000Z'
  };
  storage.data.device.diagnostics.outletLastTrips = {
    '1': { reason: 'OVERLOAD', amps: 17, at: '1970-01-01T12:14:00.000Z', tripped: true }
  };
  fs.writeFileSync(STORE_PATH, JSON.stringify(storage.data, null, 2));
  const sanitized = storage.loadData();
  assert.ok(sanitized.device.safety.activeTrip.ts >= 1700000000000);
  assert.equal(sanitized.device.diagnostics.outletLastTrips['1'].at, null);

  // ── 2. Analytics projection sample sufficiency guard (< 60 min vs >= 60 min) ──
  storage.data.device.totalKwh = 0.008;
  storage.data.device.telemetryHistory = [{ ts: Date.now() - 120000, totalWatts: 666 }];
  storage.data.device.diagnostics.uptimeSec = 180;
  const shortSummary = analyticsService.getSummary();
  assert.equal(shortSummary.metrics.hasSufficientSample, false);
  assert.ok(shortSummary.metrics.observationMinutes < 60);

  storage.data.device.diagnostics.uptimeSec = 3700;
  const longSummary = analyticsService.getSummary();
  assert.equal(longSummary.metrics.hasSufficientSample, true);

  // ── 3. Disconnect reason logging on close ──
  const closedP = new Promise((resolve) => espWs.once('close', resolve));
  espWs.close(1000, 'test_done');
  await closedP;
  await new Promise((r) => setTimeout(r, 30));
  assert.ok(disconnectInfo && String(disconnectInfo.reason || '').startsWith('ws_close_'), `Unexpected disconnectInfo: ${JSON.stringify(disconnectInfo)}`);

  // ── 4. Security: REQUIRE_DEVICE_AUTH rejects empty DEVICE_AUTH_TOKEN with 503; set token enforces 401 ──
  config.deviceGateway.authToken = '';
  config.deviceGateway.requireAuthToken = true;
  await assert.rejects(
    () => new Promise((resolve, reject) => {
      const openWs = new WebSocket(`${wsBase}/ws/device?deviceId=EN_SIM1`);
      openWs.on('unexpected-response', (_req, res) => {
        const code = res.statusCode;
        res.resume();
        try { openWs.terminate(); } catch (_) {}
        reject(new Error(`HTTP_${code}`));
      });
      openWs.on('error', reject);
      openWs.on('open', () => {
        try { openWs.terminate(); } catch (_) {}
        resolve('should_not_open');
      });
    }),
    /HTTP_503/
  );
  config.deviceGateway.requireAuthToken = false;

  // ── 5. Production JWT_SECRET: auto-generates strong persisted runtime key without crashing, rejects weak 'dev_secret_key_123' ──
  const jwtFile = path.resolve(process.cwd(), 'data/.jwt_secret');
  const hadJwtFile = fs.existsSync(jwtFile);
  const prevJwtFile = hadJwtFile ? fs.readFileSync(jwtFile, 'utf8') : null;
  try {
    const autoSecret = execFileSync(process.execPath, ['-e', "console.log(require('./src/config').jwtSecret)"], {
      cwd: path.resolve(process.cwd()),
      env: { ...process.env, NODE_ENV: 'production', JWT_SECRET: 'dev_secret_key_123', STRICT_JWT_ENV: '' },
      encoding: 'utf8'
    }).trim();
    assert.notEqual(autoSecret, 'dev_secret_key_123');
    assert.ok(autoSecret.length >= 64, `Expected >= 64 hex chars, got ${autoSecret.length}`);

    assert.throws(
      () => execFileSync(process.execPath, ['-e', "require('./src/config')"], {
        cwd: path.resolve(process.cwd()),
        env: { ...process.env, NODE_ENV: 'production', JWT_SECRET: 'dev_secret_key_123', STRICT_JWT_ENV: 'true' },
        stdio: 'pipe'
      }),
      /JWT_SECRET/
    );
  } finally {
    if (hadJwtFile && prevJwtFile !== null) fs.writeFileSync(jwtFile, prevJwtFile, 'utf8');
    else if (!hadJwtFile && fs.existsSync(jwtFile)) fs.unlinkSync(jwtFile);
  }

  // ── 6. Voice greeting & command parsing stay responsive ──
  const voiceService = require('../src/services/voiceService');
  const greeting = voiceService.parseCommand('السلام عليكم إزيك');
  assert.equal(greeting.matched, true);
  assert.equal(greeting.statusOnly, true);
});
