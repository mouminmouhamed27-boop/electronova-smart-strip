const { WebSocketServer } = require('ws');
const config = require('../config');
const { ALL_WEEKDAYS, normalizeScheduleDays } = require('../utils/validators');

/**
 * ESP32 WebSocket Device Gateway (/ws/device on HTTPS/WSS Port 443)
 * Eliminates Wi-Fi router / ISP port blocks on 1883 / 8883 / 8084.
 */
class DeviceGateway {
  constructor() {
    this.wss = new WebSocketServer({ noServer: true });
    this.sockets = new Map(); // deviceId -> ws
    this.heartbeatTimer = null;
    this.onTelemetry = null;
    this.onConnectDevice = null;
    this.onDisconnectDevice = null;
    this.onDeviceEvent = null;
  }

  init({ onTelemetry, onConnectDevice, onDisconnectDevice, onDeviceEvent }) {
    this.onTelemetry = onTelemetry;
    this.onConnectDevice = onConnectDevice;
    this.onDisconnectDevice = onDisconnectDevice;
    this.onDeviceEvent = onDeviceEvent;

    this.wss.removeAllListeners('connection');
    this.wss.on('connection', (ws, req) => this._handleConnection(ws, req));

    clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = setInterval(() => {
      for (const [devId, client] of this.sockets.entries()) {
        if (client.isAlive === false) {
          client.missedPongs = (client.missedPongs || 0) + 1;
          if (client.missedPongs >= 2) {
            const idleMs = client.lastMessageAt ? (Date.now() - client.lastMessageAt) : null;
            console.warn(`⏱️ [DeviceGW] Heartbeat timeout for ESP32 (${devId}) after ${client.missedPongs} missed pongs (${idleMs ?? '?'}ms idle); terminating socket.`);
            client.disconnectReason = 'heartbeat_timeout';
            this.sockets.delete(devId);
            try {
              client.terminate();
            } catch (_) {}
            this.onDisconnectDevice?.(devId, {
              reason: 'heartbeat_timeout',
              missedPongs: client.missedPongs,
              idleMs
            });
            continue;
          }
        } else {
          client.missedPongs = 0;
        }
        client.isAlive = false;
        try {
          client.ping();
        } catch (_) {}
      }
    }, 20000);
    if (typeof this.heartbeatTimer.unref === 'function') {
      this.heartbeatTimer.unref();
    }
  }

  handleUpgrade(req, socket, head) {
    try {
      const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      const deviceId = (url.searchParams.get('deviceId') || req.headers['x-device-id'] || config.mqtt.deviceId || 'EN_SIM1').trim();
      const token = (url.searchParams.get('token') || req.headers['x-device-token'] || '').trim();

      if (!/^[A-Za-z0-9_-]{1,64}$/.test(deviceId)) {
        socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
        socket.destroy();
        return;
      }

      const expectedToken = (config.deviceGateway.authToken || '').trim();
      if (!expectedToken && config.deviceGateway.requireAuthToken) {
        console.warn(`🔒 [DeviceGW] Rejected ESP32 (${deviceId}): DEVICE_AUTH_TOKEN is not configured.`);
        socket.write('HTTP/1.1 503 Service Unavailable\r\n\r\n');
        socket.destroy();
        return;
      }

      if (expectedToken && token !== expectedToken) {
        console.warn(`🔒 [DeviceGW] Rejected unauthorized ESP32 connection for ${deviceId}`);
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }

      if (!expectedToken && !this._warnedUnauthenticated) {
        this._warnedUnauthenticated = true;
        console.warn('⚠️ [DeviceGW] DEVICE_AUTH_TOKEN is unset; accepting device WS connections (set DEVICE_AUTH_TOKEN to enforce auth).');
      }

      req.deviceId = deviceId;
      this.wss.handleUpgrade(req, socket, head, (ws) => {
        this.wss.emit('connection', ws, req);
      });
    } catch (_) {
      socket.destroy();
    }
  }

  _handleConnection(ws, req) {
    const deviceId = req.deviceId || config.mqtt.deviceId || 'EN_SIM1';
    ws.deviceId = deviceId;
    ws.isAlive = true;
    ws.missedPongs = 0;
    ws.lastMessageAt = Date.now();

    const existing = this.sockets.get(deviceId);
    if (existing && existing !== ws) {
      try {
        existing.disconnectReason = 'superseded';
        existing.close(1000, 'Superseded by new ESP32 session');
      } catch (_) {}
    }

    this.sockets.set(deviceId, ws);
    console.log(`🔌 [DeviceGW] ESP32 (${deviceId}) connected via /ws/device (Port 443 ready).`);

    ws.on('pong', () => {
      ws.isAlive = true;
      ws.missedPongs = 0;
      ws.lastMessageAt = Date.now();
    });

    ws.on('message', (raw) => {
      ws.isAlive = true;
      ws.missedPongs = 0;
      ws.lastMessageAt = Date.now();
      try {
        const msg = JSON.parse(raw.toString());
        if (!msg || typeof msg !== 'object') return;

        if (msg.type === 'ping') {
          ws.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
          return;
        }

        if (msg.type === 'event' || msg.type === 'protection_trip') {
          this.onDeviceEvent?.(deviceId, msg);
          if (msg.telemetry && typeof msg.telemetry === 'object') {
            this.onTelemetry?.(deviceId, msg.telemetry, 'ws');
          }
          return;
        }

        const payload = msg.type === 'telemetry' && msg.data ? msg.data : msg;
        this.onTelemetry?.(deviceId, payload, 'ws');
      } catch (err) {
        console.warn(`⚠️ [DeviceGW] Invalid JSON from ESP32 (${deviceId}):`, err.message);
      }
    });

    ws.on('close', (code, reasonBuf) => {
      const closeReasonText = reasonBuf ? reasonBuf.toString().trim() : '';
      if (this.sockets.get(deviceId) === ws) {
        this.sockets.delete(deviceId);
        const reason = ws.disconnectReason || (code ? `ws_close_${code}` : 'ws_disconnected');
        console.warn(`🔴 [DeviceGW] ESP32 (${deviceId}) disconnected (${reason}${closeReasonText ? `: ${closeReasonText}` : ''}).`);
        this.onDisconnectDevice?.(deviceId, { reason, code, closeReason: closeReasonText });
      }
    });

    ws.on('error', (err) => {
      console.warn(`⚠️ [DeviceGW] Socket error for ${deviceId}:`, err.message);
    });

    this.onConnectDevice?.(deviceId, ws);
  }

  isConnected(deviceId) {
    const ws = this.sockets.get(deviceId);
    return Boolean(ws && ws.readyState === 1);
  }

  _normalizeOutgoingCommand(cmdObj) {
    if (!cmdObj || typeof cmdObj !== 'object') return cmdObj;
    if (cmdObj.type === 'schedule') {
      const rawDays = cmdObj.days !== undefined ? cmdObj.days : cmdObj.weekdays;
      const parsedDays = normalizeScheduleDays(rawDays);
      return {
        ...cmdObj,
        days: parsedDays.valid ? parsedDays.days : [...ALL_WEEKDAYS]
      };
    }
    if (cmdObj.type === 'config' && Array.isArray(cmdObj.schedules)) {
      return {
        ...cmdObj,
        schedules: cmdObj.schedules.map((sch) => {
          const rawDays = sch?.days !== undefined ? sch.days : sch?.weekdays;
          const parsedDays = normalizeScheduleDays(rawDays);
          return {
            ...sch,
            days: parsedDays.valid ? parsedDays.days : [...ALL_WEEKDAYS]
          };
        })
      };
    }
    return cmdObj;
  }

  sendCommand(deviceId, cmdObj) {
    const ws = this.sockets.get(deviceId);
    if (!ws || ws.readyState !== 1) return false;
    try {
      const payload = this._normalizeOutgoingCommand(cmdObj);
      ws.send(JSON.stringify(payload));
      console.log(`📤 [DeviceGW -> ${deviceId}]`, JSON.stringify(payload));
      return true;
    } catch (err) {
      console.error(`❌ [DeviceGW] Failed sending command to ${deviceId}:`, err.message);
      return false;
    }
  }

  stop() {
    clearInterval(this.heartbeatTimer);
    this.wss.removeAllListeners('connection');
    for (const ws of this.sockets.values()) {
      try {
        if (typeof ws.terminate === 'function') ws.terminate();
        else ws.close();
      } catch (_) {}
    }
    this.sockets.clear();
  }
}

module.exports = new DeviceGateway();
