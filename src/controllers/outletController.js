const storage = require('../services/storageService');
const mqtt = require('../services/mqttService');
const safetyService = require('../services/safetyService');
const { parseBooleanStrict, parseOutletId, toFiniteNumber } = require('../utils/validators');

exports.getOutlets = (req, res) => {
  mqtt.syncOfflineIfStale('outlets_list_check');
  const dev = storage.getDeviceState();
  res.json({
    success: true,
    isOnline: dev.isOnline,
    connectionMode: dev.connectionMode || 'offline',
    outlets: dev.outlets,
    safety: dev.safety
  });
};

exports.updateOutletMeta = (req, res) => {
  const outletId = parseOutletId(req.params.id);
  if (!outletId) {
    return res.status(400).json({ success: false, message: 'Invalid outlet ID (1-4).' });
  }

  const { name, priority, isProtected, protectedFromAllOff, maxAmps, limitAmps } = req.body || {};
  const rawMaxAmps = maxAmps !== undefined ? maxAmps : limitAmps;
  if (rawMaxAmps !== undefined) {
    const parsedLimit = toFiniteNumber(rawMaxAmps);
    const maxAllowed = safetyService.PER_OUTLET_MAX_AMPS || 10.0;
    if (parsedLimit === null || parsedLimit <= 0 || parsedLimit > maxAllowed) {
      return res.status(400).json({
        success: false,
        message: `Invalid outlet current limit. "maxAmps" must be between 0.1 and ${maxAllowed}A.`
      });
    }
  }

  const updated = storage.updateOutletMeta(outletId, {
    name,
    priority,
    isProtected,
    protectedFromAllOff,
    maxAmps,
    limitAmps
  });
  if (!updated) {
    return res.status(404).json({ success: false, message: 'Outlet not found.' });
  }

  storage.logEvent({
    source: 'api_backend',
    userName: req.user?.name || null,
    action: 'outlet_meta_updated',
    details: {
      outletId,
      name: updated.name,
      priority: updated.priority,
      isProtected: updated.isProtected,
      maxAmps: updated.maxAmps
    }
  });
  const allOutlets = storage.getDeviceState().outlets || [];
  mqtt.publishCommand({
    type: 'config',
    priorities: allOutlets.map((o) => o.priority || o.id),
    protectedFlags: allOutlets.map((o) => Boolean(o.isProtected)),
    outletMaxAmps: allOutlets.map((o) => Number(o.maxAmps ?? safetyService.PER_OUTLET_MAX_AMPS ?? 10.0))
  });
  mqtt.emit('telemetry', storage.getDeviceState());

  return res.json({
    success: true,
    message: `Outlet ${outletId} metadata updated & synced.`,
    outlet: updated
  });
};

exports.setOutlet = (req, res) => {
  try {
    const outletId = parseOutletId(req.params.id);
    if (!outletId) {
      return res.status(400).json({ success: false, message: 'Invalid outlet ID (1-4).' });
    }

    const parsedState = parseBooleanStrict(req.body?.state);
    if (parsedState === null) {
      return res.status(400).json({ success: false, message: 'Valid boolean "state" (true/false) is required.' });
    }

    const result = mqtt.setOutletState(outletId, parsedState, 'api_backend', req.user?.name || null);

    res.json({
      success: true,
      mqttDispatched: result.mqttDispatched,
      message: `Outlet ${outletId} set to ${parsedState ? 'ON' : 'OFF'}`,
      outlet: storage.getDeviceState().outlets.find((o) => o.id === outletId)
    });
  } catch (err) {
    res.status(err.status || 403).json({
      success: false,
      message: err.message
    });
  }
};

exports.setMasterAll = (req, res) => {
  try {
    const parsedState = parseBooleanStrict(req.body?.state);
    if (parsedState === null) {
      return res.status(400).json({ success: false, message: 'Valid boolean "state" (true/false) is required.' });
    }

    const result = mqtt.setAllOutlets(parsedState, 'api_backend', req.user?.name || null);
    const protectedIds = Array.isArray(result.protectedOutletIds) ? result.protectedOutletIds : [];
    const message = !parsedState && protectedIds.length > 0
      ? `Unprotected outlets set to OFF (protected outlets preserved: ${protectedIds.join(', ')})`
      : `All outlets set to ${parsedState ? 'ON' : 'OFF'}`;

    res.json({
      success: true,
      mqttDispatched: result.mqttDispatched,
      protectedOutletIds: protectedIds,
      message,
      outlets: storage.getDeviceState().outlets
    });
  } catch (err) {
    res.status(err.status || 403).json({
      success: false,
      message: err.message
    });
  }
};

exports.setTimer = (req, res) => {
  try {
    const outletId = parseOutletId(req.params.id);
    if (!outletId) {
      return res.status(400).json({ success: false, message: 'Invalid outlet ID (1-4).' });
    }

    const rawDelay = Number(req.body?.delaySec);
    if (!Number.isInteger(rawDelay) || rawDelay <= 0 || rawDelay > 86400) {
      return res.status(400).json({ success: false, message: 'Valid integer "delaySec" (1-86400) is required.' });
    }

    const result = mqtt.setTimer(outletId, rawDelay, req.user?.name || null);

    res.json({
      success: true,
      mqttDispatched: result.mqttDispatched,
      message: `Countdown timer set for Outlet ${outletId}: ${rawDelay} seconds`
    });
  } catch (err) {
    res.status(err.status || 403).json({ success: false, message: err.message });
  }
};
