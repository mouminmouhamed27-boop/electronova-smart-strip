const mqtt = require('mqtt');
const EventEmitter = require('events');
const config = require('../config');
const storage = require('./storageService');
const safetyService = require('./safetyService');
const deviceGateway = require('./deviceGateway');
const smartnestBridge = require('./smartnestBridgeService');

class MqttService extends EventEmitter {
  constructor() {
    super();
    this.client = null;
    this.isConnected = false;
    this.heartbeatWatchdog = null;
    this.deviceId = config.mqtt.deviceId;
    this.topics = {
      cmd: config.mqtt.topicCmd,
      state: config.mqtt.topicState,
      lwt: config.mqtt.topicLwt,
    };
  }

  getHeartbeatTimeoutMs() {
    return config.deviceGateway?.heartbeatTimeoutMs || 25000;
  }

  isHeartbeatFresh(dev = storage.getDeviceState(), maxAgeMs = this.getHeartbeatTimeoutMs()) {
    if (deviceGateway.isConnected(this.deviceId)) return true;
    const ts = dev?.lastHeartbeat ? Date.parse(dev.lastHeartbeat) : NaN;
    if (!Number.isFinite(ts)) return false;
    return (Date.now() - ts) <= maxAgeMs;
  }

  syncOfflineIfStale(reason = 'heartbeat_timeout') {
    const dev = storage.getDeviceState();
    if (!dev?.isOnline || deviceGateway.isConnected(this.deviceId)) {
      return false;
    }

    const isStaleWsMode = dev.connectionMode === 'ws';
    const isStaleHeartbeat = !this.isHeartbeatFresh(dev);
    if (!isStaleWsMode && !isStaleHeartbeat) {
      return false;
    }

    storage.setDeviceOffline();
    storage.logEvent({
      source: 'heartbeat_watchdog',
      action: 'offline',
      details: {
        deviceId: this.deviceId,
        reason: isStaleWsMode ? 'ws_socket_closed' : reason,
        lastHeartbeat: dev.lastHeartbeat || null
      }
    });
    smartnestBridge.syncFullState({ force: true });
    this.emit('telemetry', storage.getDeviceState());
    return true;
  }

  isDeviceTransportConnected() {
    return Boolean(deviceGateway.isConnected(this.deviceId) || this.isConnected);
  }

  getConnectionMode() {
    if (deviceGateway.isConnected(this.deviceId)) return 'ws';
    this.syncOfflineIfStale();
    if (this.isConnected && storage.getDeviceState().isOnline) return 'mqtt';
    return 'offline';
  }

  _startHeartbeatWatchdog() {
    clearInterval(this.heartbeatWatchdog);
    this.heartbeatWatchdog = setInterval(() => {
      try {
        this.syncOfflineIfStale('heartbeat_timeout');
      } catch (_) {}
    }, 5000);
    if (typeof this.heartbeatWatchdog.unref === 'function') {
      this.heartbeatWatchdog.unref();
    }
  }

  connect() {
    console.log(`🔌 [MQTT Service] Connecting to broker: ${config.mqtt.brokerUrl} (Device: ${this.deviceId})`);
    this._startHeartbeatWatchdog();

    const options = {
      clientId: config.mqtt.clientId,
      clean: true,
      keepalive: 30,
      resubscribe: true,
      connectTimeout: 8000,
      reconnectPeriod: 3000,
      rejectUnauthorized: config.mqtt.rejectUnauthorized
    };

    if (config.mqtt.username) options.username = config.mqtt.username;
    if (config.mqtt.password) options.password = config.mqtt.password;

    try {
      this.client = mqtt.connect(config.mqtt.brokerUrl, options);

      this.client.on('connect', () => {
        this.isConnected = true;
        console.log(`✅ [MQTT Service] Connected to EMQX Cloud successfully.`);
        this.subscribeToActiveTopics();
        this.emit('connected');
      });

      this.client.on('message', (topic, messageBuffer, packet) => {
        const messageStr = messageBuffer.toString();
        const retained = Boolean(packet && packet.retain);
        this.handleIncomingMessage(topic, messageStr, { retained });
      });

      this.client.on('error', (err) => {
        console.error(`⚠️ [MQTT Service] Error:`, err.message);
        if (this.listenerCount('error') > 0) {
          this.emit('error', err);
        }
        this.emit('mqtt_error', err);
      });

      this.client.on('offline', () => {
        this.isConnected = false;
        if (!deviceGateway.isConnected(this.deviceId)) {
          storage.setDeviceOffline();
          smartnestBridge.syncFullState();
          this.emit('telemetry', storage.getDeviceState());
        }
        console.warn('⚠️ [MQTT Service] EMQX client went offline; auto-reconnect active.');
      });

      this.client.on('reconnect', () => {
        console.log('🔄 [MQTT Service] Reconnecting to EMQX Cloud...');
      });

      this.client.on('close', () => {
        if (this.isConnected) {
          console.warn(`⚠️ [MQTT Service] EMQX connection closed.`);
        }
        this.isConnected = false;
        if (!deviceGateway.isConnected(this.deviceId)) {
          storage.setDeviceOffline();
          smartnestBridge.syncFullState();
          this.emit('telemetry', storage.getDeviceState());
        }
        this.emit('disconnected');
      });

    } catch (err) {
      console.error(`❌ [MQTT Service] Initialization error:`, err.message);
    }
  }

  subscribeToActiveTopics() {
    if (!this.client || !this.isConnected) return;
    const topics = [this.topics.state, this.topics.lwt];
    this.client.subscribe(topics, (err) => {
      if (err) {
        console.error(`❌ [MQTT Service] Failed to subscribe to topics:`, err);
      } else {
        console.log(`📡 [MQTT Service] Subscribed to:`, topics);
        this.publishCommand({ type: 'sync' });
      }
    });
  }

  switchDeviceId(newDeviceId) {
    const cleanId = String(newDeviceId || '').trim();
    if (!cleanId || !/^[A-Za-z0-9_-]{1,64}$/.test(cleanId)) {
      const err = new Error('Invalid Device ID. Use 1-64 alphanumeric characters, "_" or "-".');
      err.status = 400;
      throw err;
    }

    const oldTopics = [this.topics.state, this.topics.lwt];
    this.deviceId = cleanId;
    this.topics = config.mqtt.buildTopics(cleanId, false);
    config.mqtt.deviceId = cleanId;
    config.mqtt.topicCmd = this.topics.cmd;
    config.mqtt.topicState = this.topics.state;
    config.mqtt.topicLwt = this.topics.lwt;

    storage.setDeviceId(cleanId);
    storage.logEvent({
      source: 'api_backend',
      action: 'device_switched',
      details: { deviceId: cleanId, topics: this.topics }
    });

    if (this.client && this.isConnected) {
      this.client.unsubscribe(oldTopics, () => {
        this.subscribeToActiveTopics();
      });
    }
    if (deviceGateway.isConnected(cleanId)) {
      storage.setDeviceOnline('ws');
      deviceGateway.sendCommand(cleanId, { type: 'sync' });
    }

    smartnestBridge.syncFullState({ force: true });
    this.emit('telemetry', storage.getDeviceState());
    return { deviceId: this.deviceId, topics: this.topics };
  }

  handleDeviceTelemetry(payload, { retained = false, connectionMode = 'mqtt' } = {}) {
    const updatedDevice = storage.recordTelemetry(payload, { retained, connectionMode });
    safetyService.evaluateTelemetry(payload, this);
    smartnestBridge.syncFullState();
    this.emit('telemetry', updatedDevice);
    return updatedDevice;
  }

  handleDeviceEvent(deviceId, msg) {
    if (!msg || typeof msg !== 'object') return;
    if (deviceId && deviceId !== this.deviceId) return;
    const evType = String(msg.type || msg.event || msg.action || '').trim();
    if (evType === 'protection_trip') {
      safetyService.handleDeviceProtectionTrip(msg, this);
      smartnestBridge.syncFullState({ force: true });
      return;
    }
    storage.logEvent({
      source: 'esp32_ws',
      action: msg.action || evType || 'device_event',
      details: msg.details || msg
    });
    this.emit('telemetry', storage.getDeviceState());
  }

  handleIncomingMessage(topic, messageStr, { retained = false } = {}) {
    try {
      if (topic === this.topics.lwt) {
        const statusText = messageStr.trim().toLowerCase();
        if (statusText === 'offline') {
          if (!deviceGateway.isConnected(this.deviceId)) {
            storage.setDeviceOffline();
            storage.logEvent({ source: 'esp32_lwt', action: 'offline', details: `LWT offline (${this.deviceId})` });
            smartnestBridge.syncFullState({ force: true });
          }
        } else if (statusText === 'online') {
          storage.setDeviceOnline(deviceGateway.isConnected(this.deviceId) ? 'ws' : 'mqtt');
          storage.logEvent({ source: 'esp32_lwt', action: 'online', details: `LWT online (${this.deviceId})` });
          smartnestBridge.syncFullState({ force: true });
        }
        this.emit('telemetry', storage.getDeviceState());
        return;
      }

      if (topic === this.topics.state) {
        const payload = JSON.parse(messageStr);
        this.handleDeviceTelemetry(payload, { retained, connectionMode: 'mqtt' });
      }
    } catch (err) {
      console.warn(`⚠️ [MQTT Service] Could not parse MQTT message:`, err.message);
    }
  }

  publishCommand(cmdObject) {
    // 1. Prefer direct ESP32 WebSocket (/ws/device over port 443) when connected
    if (deviceGateway.sendCommand(this.deviceId, cmdObject)) {
      return true;
    }

    // 2. Fallback to EMQX MQTT broker when connected
    if (this.client && this.isConnected) {
      try {
        const payload = JSON.stringify(cmdObject);
        this.client.publish(this.topics.cmd, payload, { qos: 1 }, (err) => {
          if (err) {
            console.error(`❌ [MQTT Service] Publish command failed:`, err.message);
          } else {
            console.log(`📤 [MQTT Service] Published to ${this.topics.cmd}:`, payload);
          }
        });
        return true;
      } catch (err) {
        console.error(`❌ [MQTT Service] Error serializing command:`, err.message);
        return false;
      }
    }

    console.warn(`⚠️ [Device Router] Cannot dispatch command (ESP32 WS & MQTT offline):`, JSON.stringify(cmdObject));
    return false;
  }

  _createSafetyError(message) {
    const err = new Error(message);
    err.status = 403;
    return err;
  }

  requireDeviceConnected() {
    this.syncOfflineIfStale('command_blocked_stale_heartbeat');
    const dev = storage.getDeviceState();
    if (!this.isDeviceTransportConnected()) {
      const err = new Error('🚫 Action rejected: Neither ESP32 WebSocket (/ws/device) nor EMQX broker is connected.');
      err.status = 503;
      throw err;
    }
    if (!dev.isOnline) {
      const err = new Error(`🚫 Action rejected: ESP32 device (${this.deviceId}) is offline! Connect a real ESP32 power strip first.`);
      err.status = 503;
      throw err;
    }
    return dev;
  }

  _assertSafeToTurnOn(dev) {
    if (dev.safety.isSensorFault) {
      throw this._createSafetyError('🚨 Action rejected: Hardware sensor fault (DS18B20 or ACS712 disconnected)!');
    }
    if (dev.safety.isOverheatLocked) {
      throw this._createSafetyError('🚫 Action rejected: Overheat lock is active (>=65°C)!');
    }
    if (dev.safety.isOvercurrentLatched) {
      throw this._createSafetyError('🔒 Action rejected: 3-Trip Overcurrent Latch active! Inspect loads & unlock manually.');
    }
    if (dev.safety.isOverloadBlocked) {
      throw this._createSafetyError('⚡ Action rejected: Overload limit reached (>16A)!');
    }
  }

  // --- Device Safety Protected Actions (Single Source of Truth) ---
  setOutletState(outletId, state, source = 'api_backend', userName = null) {
    const dev = this.requireDeviceConnected();
    if (state) {
      this._assertSafeToTurnOn(dev);
      const isTripped = Boolean(dev.diagnostics?.outletLastTrips?.[outletId]?.tripped);
      if (isTripped && (dev.safety.totalAmps || 0) >= 12.8) {
        throw this._createSafetyError(
          `🚫 تم الرفض: لا يمكن إعادة تشغيل مخرج ${outletId} المفصول للحماية بينما الحمل الكلي مرتفع (${Number(dev.safety.totalAmps).toFixed(1)}A >= 12.8A).`
        );
      }
    }

    const ok = this.publishCommand({ type: 'outlet', id: outletId, state: Boolean(state) });
    if (!ok) {
      const err = new Error('🚫 Action rejected: Failed to dispatch command to ESP32.');
      err.status = 503;
      throw err;
    }
    storage.updateOutletState(outletId, state);
    if (state) {
      storage.clearOutletTrip(outletId);
    }
    storage.logEvent({
      source,
      userName,
      action: `outlet_${state ? 'on' : 'off'}`,
      details: { outletId, state: Boolean(state), mqttDispatched: ok }
    });
    smartnestBridge.syncFullState();
    this.emit('telemetry', storage.getDeviceState());
    return { ok: true, mqttDispatched: ok };
  }

  setAllOutlets(state, source = 'api_backend', userName = null) {
    const dev = this.requireDeviceConnected();
    const boolState = Boolean(state);
    if (boolState) this._assertSafeToTurnOn(dev);

    const protectedOutlets = !boolState
      ? (dev.outlets || []).filter((o) => Boolean(o.isProtected || o.protectedFromAllOff))
      : [];
    const protectedOutletIds = protectedOutlets.map((o) => o.id);

    let ok = true;
    let affectedOutletIds = [];

    if (!boolState && protectedOutletIds.length > 0) {
      const unprotectedOutlets = (dev.outlets || []).filter((o) => !Boolean(o.isProtected || o.protectedFromAllOff));
      affectedOutletIds = unprotectedOutlets.map((o) => o.id);
      for (const outlet of unprotectedOutlets) {
        const sent = this.publishCommand({ type: 'outlet', id: outlet.id, state: false });
        if (!sent) {
          ok = false;
          break;
        }
        storage.updateOutletState(outlet.id, false);
      }
      if (!ok) {
        const err = new Error('🚫 Action rejected: Failed to dispatch command to ESP32.');
        err.status = 503;
        throw err;
      }
    } else {
      ok = this.publishCommand({ type: 'all', state: boolState });
      if (!ok) {
        const err = new Error('🚫 Action rejected: Failed to dispatch command to ESP32.');
        err.status = 503;
        throw err;
      }
      storage.updateAllOutlets(boolState);
      affectedOutletIds = (dev.outlets || []).map((o) => o.id);
      if (boolState) {
        storage.clearAllOutletTrips();
      }
    }

    storage.logEvent({
      source,
      userName,
      action: `master_${boolState ? 'on' : 'off'}`,
      details: { state: boolState, mqttDispatched: ok, protectedOutletIds, affectedOutletIds }
    });
    smartnestBridge.syncFullState();
    this.emit('telemetry', storage.getDeviceState());
    return { ok: true, mqttDispatched: ok, protectedOutletIds, affectedOutletIds };
  }

  setSchedule(outletId, enabled, onTime, offTime, userName = null, days = [0, 1, 2, 3, 4, 5, 6]) {
    this.requireDeviceConnected();
    const normalizedDays = Array.isArray(days) ? days : [0, 1, 2, 3, 4, 5, 6];
    const ok = this.publishCommand({
      type: 'schedule',
      id: outletId,
      enabled: Boolean(enabled),
      on: onTime,
      off: offTime,
      days: normalizedDays
    });
    if (!ok) {
      const err = new Error('🚫 Action rejected: Failed to dispatch schedule command to ESP32.');
      err.status = 503;
      throw err;
    }
    const saved = storage.updateSchedule(outletId, { enabled: Boolean(enabled), onTime, offTime, days: normalizedDays });
    storage.logEvent({
      source: 'api_backend',
      userName,
      action: 'schedule_update',
      details: { outletId, enabled: Boolean(enabled), onTime, offTime, days: saved.days, mqttDispatched: ok }
    });
    this.emit('telemetry', storage.getDeviceState());
    return { ok: true, mqttDispatched: ok, schedule: saved };
  }

  setTimer(outletId, delaySec, userName = null) {
    const dev = this.requireDeviceConnected();
    const outlet = dev.outlets.find((o) => o.id === outletId);
    const targetState = outlet ? !outlet.state : false;

    if (targetState) this._assertSafeToTurnOn(dev);

    const parsedSec = parseInt(delaySec, 10);
    const ok = this.publishCommand({
      type: 'timer',
      id: outletId,
      state: targetState,
      delaySec: parsedSec
    });
    if (!ok) {
      const err = new Error('🚫 Action rejected: Failed to dispatch timer command to ESP32.');
      err.status = 503;
      throw err;
    }

    storage.logEvent({
      source: 'api_backend',
      userName,
      action: 'timer_set',
      details: { outletId, delaySec: parsedSec, targetState, mqttDispatched: ok }
    });
    return { ok: true, mqttDispatched: ok };
  }

  resetEnergy(userName = null) {
    this.requireDeviceConnected();
    const ok = this.publishCommand({ type: 'resetEnergy' });
    if (!ok) {
      const err = new Error('🚫 Action rejected: Failed to dispatch resetEnergy command to ESP32.');
      err.status = 503;
      throw err;
    }
    storage.resetCumulativeEnergy();
    storage.logEvent({
      source: 'api_backend',
      userName,
      action: 'reset_energy',
      details: { message: 'Energy kWh counter reset', mqttDispatched: ok }
    });
    this.emit('telemetry', storage.getDeviceState());
    return { ok: true, mqttDispatched: ok };
  }

  disconnect() {
    clearInterval(this.heartbeatWatchdog);
    this.heartbeatWatchdog = null;
    if (this.client) {
      try {
        this.client.end(true);
      } catch (_) {}
    }
  }
}

module.exports = new MqttService();
