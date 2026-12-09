const storage = require('../services/storageService');
const mqtt = require('../services/mqttService');
const { ALL_WEEKDAYS, parseBooleanStrict, parseOutletId, isValidTimeHHMM, normalizeScheduleDays } = require('../utils/validators');

exports.getSchedules = (req, res) => {
  const dev = storage.getDeviceState();
  res.json({
    success: true,
    schedules: dev.schedules
  });
};

exports.updateSchedule = (req, res, next) => {
  try {
    const outletId = parseOutletId(req.params.id);
    if (!outletId) {
      return res.status(400).json({ success: false, message: 'Invalid outlet ID (1-4).' });
    }

    const { enabled, onTime, offTime, days, weekdays } = req.body || {};
    const parsedEnabled = enabled === undefined ? true : parseBooleanStrict(enabled);
    if (parsedEnabled === null) {
      return res.status(400).json({ success: false, message: 'Valid boolean "enabled" is required.' });
    }

    if (!isValidTimeHHMM(onTime) || !isValidTimeHHMM(offTime)) {
      return res.status(400).json({ success: false, message: 'Both onTime and offTime must be in valid 24-hour HH:MM format.' });
    }

    const rawDays = days !== undefined ? days : weekdays;
    const parsedDays = normalizeScheduleDays(rawDays);
    if (!parsedDays.valid) {
      return res.status(400).json({
        success: false,
        message: 'Invalid "days" / "weekdays". Provide an array of weekday indices (0-6, Sun=0..Sat=6) or names (Sun..Sat).'
      });
    }

    const existingSchedule = (storage.getDeviceState().schedules || []).find((s) => s.outletId === outletId);
    const resolvedDays = parsedDays.provided
      ? parsedDays.days
      : (Array.isArray(existingSchedule?.days) ? [...existingSchedule.days] : [...ALL_WEEKDAYS]);

    const cleanOn = onTime.trim();
    const cleanOff = offTime.trim();
    const result = mqtt.setSchedule(outletId, parsedEnabled, cleanOn, cleanOff, req.user?.name || null, resolvedDays);

    res.json({
      success: true,
      mqttDispatched: result.mqttDispatched,
      message: `Daily schedule saved for Outlet ${outletId}`,
      schedule: result.schedule || { outletId, enabled: parsedEnabled, onTime: cleanOn, offTime: cleanOff, days: resolvedDays }
    });
  } catch (err) {
    next(err);
  }
};
