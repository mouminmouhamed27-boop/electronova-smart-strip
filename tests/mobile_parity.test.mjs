import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { WebSocket } from 'ws';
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
const cronService = require('../src/services/cronService');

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

test('Mobile Parity: 16A Total Limit, Per-Outlet <=10A Limit, Protected All-OFF, and Weekday Schedules', async (t) => {
  config.deviceGateway.authToken = 'test_mobile_parity_tok';
  const adminToken = jwt.sign({ id: 'admin_1', email: 'owner@electronova.test', role: 'owner' }, config.jwtSecret);

  const server = http.createServer(app);
  deviceGateway.init({
    onConnectDevice: () => {
      storage.setDeviceOnline('ws');
    },
    onDisconnectDevice: () => {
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
  const baseUrl = `http://127.0.0.1:${port}`;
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

  const espWs = new WebSocket(`${wsBase}/ws/device?deviceId=EN_SIM1&token=test_mobile_parity_tok`);
  await new Promise((resolve) => espWs.on('open', resolve));

  // 1. Verify ESP32-aligned 16A total limit & derived thresholds via GET /api/safety/status
  const safetyRes = await jsonReq(baseUrl, '/api/safety/status', 'GET', null, adminToken);
  assert.equal(safetyRes.status, 200);
  assert.equal(safetyRes.body.safety.thresholds.maxRatedAmps, 16.0);
  assert.equal(safetyRes.body.safety.thresholds.totalMaxAmps, 16.0);
  assert.equal(safetyRes.body.safety.thresholds.safeContinuousAmps, 12.8);
  assert.equal(safetyRes.body.safety.thresholds.loadShedThresholdAmps, 12.8);
  assert.equal(safetyRes.body.safety.thresholds.perOutletMaxAmps, 10.0);

  // 2. Per-outlet maxAmps / limitAmps validation (<= 10A allowed, > 10A rejected)
  const badLimit = await jsonReq(baseUrl, '/api/outlets/2', 'PATCH', { maxAmps: 11 }, adminToken);
  assert.equal(badLimit.status, 400);

  const cfgPromise = waitForMsg(espWs, (m) => m.type === 'config' && Array.isArray(m.outletMaxAmps));
  const okLimit = await jsonReq(baseUrl, '/api/outlets/2', 'PATCH', { limitAmps: 5.5 }, adminToken);
  assert.equal(okLimit.status, 200);
  assert.equal(okLimit.body.outlet.maxAmps, 5.5);
  const cfgMsg = await cfgPromise;
  assert.equal(cfgMsg.outletMaxAmps[1], 5.5);

  // Custom 5.5A per-outlet limit triggers immediate Level 1 trip at 6.0A
  const customTripCmd = waitForMsg(espWs, (m) => m.type === 'outlet' && m.id === 2 && m.state === false);
  espWs.send(JSON.stringify({
    type: 'telemetry',
    temp: 30.0,
    amps: 6.5,
    outlets: [true, true, false, false],
    outletAmps: [0.5, 6.0, 0.0, 0.0],
    alert: 'OK'
  }));
  await customTripCmd;
  assert.equal(storage.getDeviceState().outlets[1].state, false);

  // Restore outlet 2 limit to 10A & acknowledge trip
  await jsonReq(baseUrl, '/api/outlets/2', 'PATCH', { maxAmps: 10 }, adminToken);
  await jsonReq(baseUrl, '/api/safety/acknowledge', 'POST', {}, adminToken);

  // 3. Protected outlet from "All OFF"
  await jsonReq(baseUrl, '/api/outlets/1', 'PATCH', { protectedFromAllOff: true }, adminToken);
  await jsonReq(baseUrl, '/api/outlets/2', 'PATCH', { protectedFromAllOff: false }, adminToken);
  await jsonReq(baseUrl, '/api/outlets/3', 'PATCH', { protectedFromAllOff: false }, adminToken);
  await jsonReq(baseUrl, '/api/outlets/4', 'PATCH', { protectedFromAllOff: false }, adminToken);

  // Turn all ON first
  const allOnRes = await jsonReq(baseUrl, '/api/outlets/all', 'POST', { state: true }, adminToken);
  assert.equal(allOnRes.status, 200);
  assert.equal(allOnRes.body.outlets.every((o) => o.state === true), true);

  // Turn all OFF -> Outlet 1 (protected) MUST stay ON, Outlets 2,3,4 MUST turn OFF
  const allOffRes = await jsonReq(baseUrl, '/api/outlets/all', 'POST', { state: false }, adminToken);
  assert.equal(allOffRes.status, 200);
  assert.deepEqual(allOffRes.body.protectedOutletIds, [1]);
  assert.equal(allOffRes.body.outlets.find((o) => o.id === 1).state, true);
  assert.equal(allOffRes.body.outlets.find((o) => o.id === 2).state, false);
  assert.equal(allOffRes.body.outlets.find((o) => o.id === 3).state, false);
  assert.equal(allOffRes.body.outlets.find((o) => o.id === 4).state, false);

  // 4. Weekday schedules (days / weekdays + cronService weekday check + deviceGateway normalization)
  const badDaysRes = await jsonReq(baseUrl, '/api/schedules/2', 'POST', {
    enabled: true,
    onTime: '09:00',
    offTime: '17:00',
    days: [0, 9]
  }, adminToken);
  assert.equal(badDaysRes.status, 400);

  const schCmdPromise = waitForMsg(espWs, (m) => m.type === 'schedule' && m.id === 2);
  const schRes = await jsonReq(baseUrl, '/api/schedules/2', 'POST', {
    enabled: true,
    onTime: '09:00',
    offTime: '17:00',
    weekdays: ['Mon', 'Wed', 'Fri']
  }, adminToken);
  assert.equal(schRes.status, 200);
  assert.deepEqual(schRes.body.schedule.days, [1, 3, 5]);
  const schCmd = await schCmdPromise;
  assert.deepEqual(schCmd.days, [1, 3, 5]);

  // Verify cronService skips non-matching weekday (Sunday 2026-12-06 09:00 Cairo = 07:00 UTC)
  // and triggers on matching weekday (Monday 2026-12-07 09:00 Cairo = 07:00 UTC)
  const sundayMorning = new Date('2026-12-06T07:00:00.000Z');
  cronService.checkSchedules(sundayMorning);
  assert.equal(storage.getDeviceState().outlets[1].state, false);

  const mondayMorning = new Date('2026-12-07T07:00:00.000Z');
  const cronOnCmd = waitForMsg(espWs, (m) => m.type === 'outlet' && m.id === 2 && m.state === true);
  cronService.checkSchedules(mondayMorning);
  await cronOnCmd;
  assert.equal(storage.getDeviceState().outlets[1].state, true);

  // Backward compatibility: omitting days preserves existing days on update
  const compatSchRes = await jsonReq(baseUrl, '/api/schedules/2', 'POST', {
    enabled: false,
    onTime: '10:00',
    offTime: '18:00'
  }, adminToken);
  assert.equal(compatSchRes.status, 200);
  assert.deepEqual(compatSchRes.body.schedule.days, [1, 3, 5]);

  // 5. Device meta rename + clear logs
  const renameRes = await jsonReq(baseUrl, '/api/device', 'PATCH', { name: 'معمل الموبايل' }, adminToken);
  assert.equal(renameRes.status, 200);
  assert.equal(renameRes.body.device.name, 'معمل الموبايل');

  const clearLogsRes = await jsonReq(baseUrl, '/api/logs', 'DELETE', null, adminToken);
  assert.equal(clearLogsRes.status, 200);
  assert.deepEqual(clearLogsRes.body.logs, []);

  espWs.close();
});
