const http = require('http');
const { WebSocketServer } = require('ws');
const app = require('./app');
const config = require('./config');
const mqttService = require('./services/mqttService');
const deviceGateway = require('./services/deviceGateway');
const smartnestBridge = require('./services/smartnestBridgeService');
const voiceService = require('./services/voiceService');
const storage = require('./services/storageService');
const cronService = require('./services/cronService');
const keepAliveService = require('./services/keepAliveService');
const authMiddleware = require('./middlewares/auth.middleware');

const server = http.createServer(app);

// WebSocket Server for zero-latency live telemetry push to Mobile App & Browser
const wss = new WebSocketServer({ noServer: true });

wss.on('connection', (ws) => {
  ws.isAlive = true;
  console.log('🔗 [WebSocket] Client connected to /ws/telemetry stream.');

  ws.on('pong', () => {
    ws.isAlive = true;
  });

  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw.toString());
      if (msg && msg.type === 'ping') {
        ws.isAlive = true;
        ws.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
      }
    } catch (_) {}
  });

  ws.on('error', (err) => {
    console.warn('⚠️ [WebSocket] Client socket error:', err.message);
  });

  // Send current state immediately on connect
  try {
    ws.send(JSON.stringify({
      type: 'init',
      data: {
        ...storage.getDeviceState(),
        connectionMode: mqttService.getConnectionMode(),
        assistants: { ...smartnestBridge.getStatus(), directEnabled: true },
        voice: voiceService.getStatus(),
        recentSafetyLogs: storage.getPublicSafetyEvents(25)
      }
    }));
  } catch (_) {}

  ws.on('close', () => {
    console.log('🔌 [WebSocket] Telemetry client disconnected.');
  });
});

// Route WebSocket upgrades cleanly between Dashboard/App (/ws/telemetry) & ESP32 (/ws/device)
server.on('upgrade', (req, socket, head) => {
  try {
    const pathname = new URL(req.url, `http://${req.headers.host || 'localhost'}`).pathname;
    if (pathname === '/ws/telemetry') {
      const user = authMiddleware.verifyWsJwt(req);
      if (config.requireTelemetryWsAuth && !user) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }
      req.user = user || null;
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
      });
      return;
    }
    if (pathname === '/ws/device') {
      deviceGateway.handleUpgrade(req, socket, head);
      return;
    }
  } catch (_) {}
  socket.destroy();
});

// Keepalive heartbeat prevents reverse-proxy (Railway) idle WebSocket drops
const wsHeartbeat = setInterval(() => {
  wss.clients.forEach((client) => {
    if (client.isAlive === false) {
      return client.terminate();
    }
    client.isAlive = false;
    try {
      client.ping();
    } catch (_) {}
  });
}, 25000);

wss.on('close', () => clearInterval(wsHeartbeat));

// Broadcast live telemetry & protection events to all Web + Mobile WebSocket clients
mqttService.on('telemetry', (deviceState) => {
  const payload = JSON.stringify({
    type: 'telemetry_update',
    data: {
      ...deviceState,
      connectionMode: mqttService.getConnectionMode(),
      assistants: { ...smartnestBridge.getStatus(), directEnabled: true },
      voice: voiceService.getStatus(),
      recentSafetyLogs: storage.getPublicSafetyEvents(25)
    }
  });

  wss.clients.forEach((client) => {
    if (client.readyState === 1) {
      try {
        client.send(payload);
      } catch (_) {}
    }
  });
});

mqttService.on('protection_trip', (trip) => {
  const dev = storage.getDeviceState();
  const payload = JSON.stringify({
    type: 'protection_trip',
    data: trip,
    deviceState: {
      ...dev,
      connectionMode: mqttService.getConnectionMode(),
      recentSafetyLogs: storage.getPublicSafetyEvents(25)
    }
  });

  wss.clients.forEach((client) => {
    if (client.readyState === 1) {
      try {
        client.send(payload);
      } catch (_) {}
    }
  });
});

mqttService.on('error', (err) => {
  console.error('⚠️ [Server] Non-fatal MQTT error (server stays online):', err.message);
});

// Wire ESP32 Device Gateway (/ws/device over Port 443)
deviceGateway.init({
  onConnectDevice: (deviceId, ws) => {
    if (deviceId === mqttService.deviceId) {
      storage.setDeviceOnline('ws');
      storage.logEvent({ source: 'esp32_ws', action: 'online', details: `ESP32 (${deviceId}) connected on /ws/device (Port 443)` });
      smartnestBridge.syncFullState({ force: true });
      mqttService.emit('telemetry', storage.getDeviceState());
    }
    // Push server-synced schedules & priorities immediately on boot/reconnect
    const dev = storage.getDeviceState();
    try {
      ws.send(JSON.stringify({
        type: 'config',
        tariffEgp: dev.tariffEgp,
        schedules: (dev.schedules || []).map((sch) => ({
          ...sch,
          days: Array.isArray(sch.days) ? sch.days : [0, 1, 2, 3, 4, 5, 6]
        })),
        priorities: (dev.outlets || []).map((o) => o.priority || o.id),
        protectedFlags: (dev.outlets || []).map((o) => Boolean(o.isProtected)),
        outletMaxAmps: (dev.outlets || []).map((o) => Number(o.maxAmps ?? 10.0))
      }));
      ws.send(JSON.stringify({ type: 'sync' }));
    } catch (_) {}
  },
  onDisconnectDevice: (deviceId, info = {}) => {
    const dev = storage.getDeviceState();
    const reason = info?.reason || 'ws_disconnected';
    if (
      deviceId === mqttService.deviceId &&
      (dev.connectionMode === 'ws' || !mqttService.isConnected || !mqttService.isHeartbeatFresh(dev, 5000))
    ) {
      storage.setDeviceOffline();
      storage.logEvent({
        source: 'esp32_ws',
        action: 'offline',
        details: {
          deviceId,
          reason,
          code: info?.code ?? null,
          idleMs: info?.idleMs ?? null,
          message: `ESP32 (${deviceId}) disconnected (${reason})`
        }
      });
      smartnestBridge.syncFullState({ force: true });
      mqttService.emit('telemetry', storage.getDeviceState());
    }
  },
  onTelemetry: (deviceId, payload, mode) => {
    if (deviceId !== mqttService.deviceId) return;
    mqttService.handleDeviceTelemetry(payload, { retained: false, connectionMode: mode || 'ws' });
  },
  onDeviceEvent: (deviceId, msg) => {
    mqttService.handleDeviceEvent(deviceId, msg);
  }
});

// Start Storage, Server, MQTT, Smartnest Cloud Bridge, Cron Scheduler & Keep-Alive
async function startServer() {
  try {
    const storageInfo = await storage.init();
    server.listen(config.port, '0.0.0.0', () => {
      console.log(`
======================================================
⚡ ElectroNova IoT Smart Power Strip Backend Server
======================================================
📡 HTTP API:        http://localhost:${config.port}/api
📖 Swagger UI Docs: http://localhost:${config.port}/api-docs
🌐 App/Web WS:      ws://localhost:${config.port}/ws/telemetry
🔌 ESP32 Device WS: ws://localhost:${config.port}/ws/device
🗄️ Storage Mode:    ${storageInfo.mode}
⚙️ Environment:     ${config.nodeEnv} (${config.timezone})
🎓 Team:            Al-Azhar University Engineering
======================================================
      `);

      mqttService.connect();
      smartnestBridge.start({ deviceRouter: mqttService, storage });
      cronService.start();
      keepAliveService.start();
      if (config.gemini?.enableTtsPrewarm === true) {
        setTimeout(() => voiceService.prewarmCommonTts(), 4000).unref();
      } else {
        console.info('ℹ️ [Gemini TTS] Startup pre-warm disabled (on-demand caching active to preserve daily quota).');
      }
    });
  } catch (err) {
    console.error(`❌ [Server] Startup aborted: ${err.message}`);
    process.exit(1);
  }
}

startServer();

async function gracefulShutdown(signal) {
  console.log(`🛑 [Server] Received ${signal}, shutting down cleanly...`);
  clearInterval(wsHeartbeat);
  keepAliveService.stop();
  cronService.stop();
  smartnestBridge.stop();
  deviceGateway.stop();
  mqttService.disconnect();
  try {
    await storage.close();
  } catch (_) {}
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
}

process.on('SIGTERM', () => { void gracefulShutdown('SIGTERM'); });
process.on('SIGINT', () => { void gracefulShutdown('SIGINT'); });
