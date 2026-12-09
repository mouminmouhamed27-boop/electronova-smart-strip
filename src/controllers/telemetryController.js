const storage = require('../services/storageService');
const mqtt = require('../services/mqttService');
const smartnestBridge = require('../services/smartnestBridgeService');
const voiceService = require('../services/voiceService');
const notificationService = require('../services/notificationService');
const safetyService = require('../services/safetyService');
const config = require('../config');

exports.getLive = (req, res) => {
  mqtt.syncOfflineIfStale('live_telemetry_check');
  const dev = storage.getDeviceState();
  res.json({
    success: true,
    device: {
      id: dev.id,
      name: dev.name,
      isOnline: dev.isOnline,
      connectionMode: mqtt.getConnectionMode(),
      lastHeartbeat: dev.lastHeartbeat,
      tariffEgp: dev.tariffEgp,
      billingMode: dev.billingMode || 'egypt_tiers',
      notifications: notificationService.getStatus(),
      mqttConnected: mqtt.isConnected,
      wsConnected: mqtt.getConnectionMode() === 'ws',
      assistants: {
        ...smartnestBridge.getStatus(),
        directEnabled: true
      },
      voice: voiceService.getStatus(),
      diagnostics: dev.diagnostics,
      topics: mqtt.topics,
      safety: {
        ...dev.safety,
        thresholds: {
          overheatTripTempC: safetyService.OVERHEAT_TRIP_TEMP,
          overheatResetTempC: safetyService.OVERHEAT_RESET_TEMP,
          maxRatedAmps: safetyService.MAX_RATED_AMPS,
          totalMaxAmps: safetyService.MAX_RATED_AMPS,
          perOutletMaxAmps: safetyService.PER_OUTLET_MAX_AMPS,
          safeContinuousAmps: safetyService.SAFE_CONTINUOUS_AMPS,
          perOutletSafeAmps: safetyService.PER_OUTLET_SAFE_AMPS,
          loadShedThresholdAmps: safetyService.LOAD_SHED_THRESHOLD,
          urgentShedAmps: safetyService.URGENT_SHED_AMPS,
          minSafeVolts: safetyService.MIN_SAFE_VOLTS,
          maxSafeVolts: safetyService.MAX_SAFE_VOLTS
        }
      },
      outlets: dev.outlets,
      schedules: dev.schedules,
      recentSafetyLogs: storage.getPublicSafetyEvents(25)
    }
  });
};

exports.getHistory = (req, res) => {
  res.json({
    success: true,
    history: storage.data.telemetryHistory
  });
};

exports.getLogs = (req, res) => {
  res.json({
    success: true,
    logs: storage.data.eventLogs
  });
};

exports.clearLogs = (req, res) => {
  storage.clearEventLogs();
  res.json({
    success: true,
    message: 'Activity logs cleared.',
    logs: []
  });
};

exports.resetEnergy = (req, res, next) => {
  try {
    const result = mqtt.resetEnergy(req.user?.name || null);
    res.json({
      success: true,
      mqttDispatched: result.mqttDispatched,
      message: 'Cumulative energy (kWh) counter reset command dispatched.'
    });
  } catch (err) {
    next(err);
  }
};

exports.requestSync = (req, res, next) => {
  try {
    const ok = mqtt.publishCommand({ type: 'sync' });
    res.json({
      success: true,
      mqttDispatched: ok,
      deviceId: mqtt.deviceId,
      connectionMode: mqtt.getConnectionMode(),
      message: ok ? 'Sync request dispatched to ESP32.' : 'ESP32 offline; returned cached state.'
    });
  } catch (err) {
    next(err);
  }
};

exports.switchDevice = (req, res, next) => {
  try {
    const { deviceId } = req.body || {};
    if (!deviceId || typeof deviceId !== 'string' || !deviceId.trim()) {
      return res.status(400).json({ success: false, message: 'Valid "deviceId" (e.g., EN_SIM1 or EN_XXXX) is required.' });
    }
    const result = mqtt.switchDeviceId(deviceId);
    res.json({
      success: true,
      message: `Switched active device to ${result.deviceId}`,
      ...result
    });
  } catch (err) {
    next(err);
  }
};

const assistantController = require('./assistantController');

exports.getAssistantsStatus = assistantController.getAssistantsStatus;

exports.getFirmwareInfo = (req, res) => {
  res.json({
    success: true,
    latestVersion: config.deviceGateway.firmwareVersion,
    firmwareUrl: config.deviceGateway.firmwareUrl || null,
    currentDeviceVersion: storage.getDeviceState().diagnostics?.firmwareVersion || null
  });
};

exports.updateDeviceMeta = (req, res) => {
  const rawName = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  if (!rawName) {
    return res.status(400).json({
      success: false,
      message: 'Valid device name is required.'
    });
  }
  const updated = storage.updateDeviceMeta({ name: rawName });
  storage.logEvent({
    source: 'api_backend',
    action: 'device_renamed',
    userId: req.user?.id || null,
    userName: req.user?.name || null,
    details: { name: updated.name }
  });
  mqtt.emit('telemetry', storage.getDeviceState());
  return res.json({
    success: true,
    message: 'Device name updated.',
    device: updated
  });
};

exports.triggerOtaUpdate = (req, res, next) => {
  try {
    const allowedHosts = Array.isArray(config.deviceGateway?.otaAllowedHosts)
      ? config.deviceGateway.otaAllowedHosts.map((h) => String(h).trim().toLowerCase()).filter(Boolean)
      : [];
    if (allowedHosts.length === 0) {
      return res.status(403).json({
        success: false,
        message: 'OTA updates are disabled (OTA_ALLOWED_HOSTS is not configured).'
      });
    }

    const url = (req.body?.url || config.deviceGateway.firmwareUrl || '').trim();
    const version = (req.body?.version || config.deviceGateway.firmwareVersion || '3.0.0').trim();
    let parsedUrl;
    try {
      parsedUrl = new URL(url);
    } catch (_) {
      return res.status(400).json({
        success: false,
        message: 'Valid HTTPS firmware .bin URL is required (or set OTA_FIRMWARE_URL).'
      });
    }

    if (parsedUrl.protocol !== 'https:' || !allowedHosts.includes(parsedUrl.hostname.toLowerCase())) {
      return res.status(400).json({
        success: false,
        message: 'OTA URL must use HTTPS and match an allowed host in OTA_ALLOWED_HOSTS.'
      });
    }

    mqtt.requireDeviceConnected();

    const ok = mqtt.publishCommand({ type: 'ota', url: parsedUrl.toString(), version });
    if (!ok) {
      return res.status(503).json({ success: false, message: 'Failed to dispatch OTA command to ESP32.' });
    }

    storage.logEvent({
      source: 'api_backend',
      action: 'ota_triggered',
      details: { version, url: parsedUrl.toString() }
    });

    return res.json({
      success: true,
      message: `OTA firmware update command (${version}) dispatched to ESP32.`
    });
  } catch (err) {
    next(err);
  }
};

exports.updateTariff = (req, res, next) => {
  try {
    const { tariffEgp, billingMode } = req.body || {};
    if (billingMode && !['egypt_tiers', 'fixed'].includes(billingMode)) {
      return res.status(400).json({ success: false, message: 'billingMode must be "egypt_tiers" or "fixed".' });
    }
    if (tariffEgp !== undefined) {
      const val = Number(tariffEgp);
      if (!Number.isFinite(val) || val <= 0 || val > 50) {
        return res.status(400).json({ success: false, message: 'tariffEgp must be between 0.01 and 50.' });
      }
    }
    const updated = storage.setBillingConfig({ tariffEgp, billingMode });
    if (updated.tariffEgp) {
      mqtt.publishCommand({ type: 'config', tariffEgp: updated.tariffEgp });
    }
    mqtt.emit('telemetry', storage.getDeviceState());
    return res.json({
      success: true,
      ...updated,
      deviceState: storage.getDeviceState()
    });
  } catch (err) {
    next(err);
  }
};
