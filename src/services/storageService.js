const fs = require('fs');
const path = require('path');
const config = require('../config');
const { toFiniteNumber, parseBooleanStrict } = require('../utils/validators');

const DATA_FILE = path.join(__dirname, '../../data/store.json');

// Ensure data folder exists
const dataDir = path.dirname(DATA_FILE);
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

const defaultData = {
  users: [
    {
      id: 'admin_1',
      name: 'مهندس المشروع',
      email: 'admin@electronova.local',
      // hashed '123456'
      passwordHash: '$2a$10$kmPmay90Zr7CC2vxBlMGL.bqriw3X1Zm0XFUiqsZFBwJe9kWgzmwu',
      role: 'owner',
      createdAt: new Date().toISOString()
    }
  ],
  device: {
    id: config.mqtt.deviceId || 'EN_SIM1',
    name: 'المشترك الذكي - هندسة الأزهر',
    isOnline: false,
    connectionMode: 'offline', // 'ws' | 'mqtt' | 'offline'
    lastHeartbeat: null,
    tariffEgp: config.defaultTariffEgp || 1.25,
    billingMode: 'egypt_tiers', // 'egypt_tiers' | 'fixed'
    diagnostics: {
      ip: null,
      rssi: null,
      firmwareVersion: null,
      bootSelfTest: null,
      lastTripReason: null,
      overcurrentTrips: 0,
      connectedAt: null,
      uptimeSec: 0,
      outletLastTrips: {}
    },
    outlets: [
      { id: 1, name: 'راوتر / جهاز أساسي', priority: 1, isProtected: true, state: false, currentAmps: 0.0, currentWatts: 0, totalKwh: 0.000 },
      { id: 2, name: 'كمبيوتر / محطة عمل', priority: 2, isProtected: false, state: false, currentAmps: 0.0, currentWatts: 0, totalKwh: 0.000 },
      { id: 3, name: 'إضاءة المعمل / طرفيات', priority: 3, isProtected: false, state: false, currentAmps: 0.0, currentWatts: 0, totalKwh: 0.000 },
      { id: 4, name: 'مروحة المكتب', priority: 4, isProtected: false, state: false, currentAmps: 0.0, currentWatts: 0, totalKwh: 0.000 }
    ],
    safety: {
      temperatureC: 25.0,
      volts: 220.0,
      totalAmps: 0.0,
      totalWatts: 0,
      totalKwh: 0.000,
      costEgp: 0.00,
      isOverheatLocked: false,
      isOverloadBlocked: false,
      isOvercurrentLatched: false,
      isSensorFault: false,
      isTempSensorFault: false,
      isCurrentSensorFault: false,
      overcurrentTrips: 0,
      lastTripReason: null,
      activeTrip: null,
      isContinuousWarning: false,
      isVoltageFault: false,
      alert: 'OK'
    },
    schedules: [
      { outletId: 1, enabled: false, onTime: '08:00', offTime: '23:00' },
      { outletId: 2, enabled: false, onTime: '08:00', offTime: '23:00' },
      { outletId: 3, enabled: false, onTime: '08:00', offTime: '23:00' },
      { outletId: 4, enabled: false, onTime: '08:00', offTime: '23:00' }
    ]
  },
  telemetryHistory: [],
  eventLogs: []
};

function parseOutletFlag(val) {
  const parsed = parseBooleanStrict(val);
  return parsed !== null ? parsed : Boolean(val);
}

class StorageService {
  constructor() {
    this.lastEnergyTickMs = null;
    this.data = this.loadData();
  }

  loadData() {
    try {
      if (fs.existsSync(DATA_FILE)) {
        const raw = fs.readFileSync(DATA_FILE, 'utf-8');
        const parsed = JSON.parse(raw);
        // Always start offline on boot until live ESP32/LWT confirms connection
        if (parsed.device) {
          parsed.device.id = parsed.device.id || config.mqtt.deviceId || 'EN_SIM1';
          parsed.device.isOnline = false;
          parsed.device.connectionMode = 'offline';
          parsed.device.tariffEgp = parsed.device.tariffEgp || config.defaultTariffEgp || 1.25;
          parsed.device.billingMode = parsed.device.billingMode || 'egypt_tiers';
          parsed.device.diagnostics = {
            ...defaultData.device.diagnostics,
            ...(parsed.device.diagnostics || {})
          };
          if (parsed.device.diagnostics.outletLastTrips && typeof parsed.device.diagnostics.outletLastTrips === 'object') {
            for (const entry of Object.values(parsed.device.diagnostics.outletLastTrips)) {
              if (!entry || typeof entry !== 'object') continue;
              const atMs = typeof entry.at === 'number' ? entry.at : Date.parse(entry.at || '');
              if (entry.at && (!Number.isFinite(atMs) || atMs < 1700000000000)) {
                entry.at = null;
              }
            }
          }
          if (Array.isArray(parsed.device.outlets)) {
            parsed.device.outlets = parsed.device.outlets.map((o, idx) => ({
              ...defaultData.device.outlets[idx],
              ...o,
              isProtected: o.isProtected !== undefined ? Boolean(o.isProtected) : idx === 0
            }));
          }
          if (parsed.device.safety) {
            parsed.device.safety = {
              ...defaultData.device.safety,
              ...parsed.device.safety
            };
            const tripTs = Number(parsed.device.safety.activeTrip?.ts || 0);
            if (parsed.device.safety.activeTrip && (!Number.isFinite(tripTs) || tripTs < 1700000000000)) {
              const fallbackMs = Date.parse(parsed.device.safety.activeTrip.timestamp) || Date.now();
              const fixedMs = fallbackMs >= 1700000000000 ? fallbackMs : Date.now();
              parsed.device.safety.activeTrip.ts = fixedMs;
              parsed.device.safety.activeTrip.timestamp = new Date(fixedMs).toISOString();
            }
          }
        }
        return parsed;
      }
    } catch (e) {
      console.warn('⚠️ Could not read store.json, initializing fresh store:', e.message);
    }
    this.saveData(defaultData);
    return JSON.parse(JSON.stringify(defaultData));
  }

  saveData(dataToSave = this.data) {
    try {
      fs.writeFileSync(DATA_FILE, JSON.stringify(dataToSave, null, 2), 'utf-8');
    } catch (e) {
      console.error('❌ Failed to save store.json:', e.message);
    }
  }

  // --- Users ---
  findUserByEmail(email) {
    if (typeof email !== 'string') return undefined;
    const normalized = email.trim().toLowerCase();
    return this.data.users.find((u) => u.email.toLowerCase() === normalized);
  }

  findUserById(id) {
    return this.data.users.find((u) => u.id === id);
  }

  createUser(user) {
    this.data.users.push(user);
    this.saveData();
    return user;
  }

  // --- Device & Outlets ---
  getDeviceState() {
    return this.data.device;
  }

  setDeviceId(newId) {
    if (!newId) return this.data.device;
    this.data.device.id = String(newId).trim();
    this.data.device.isOnline = false;
    this.data.device.connectionMode = 'offline';
    this.saveData();
    return this.data.device;
  }

  updateOutletState(outletId, state) {
    const outlet = this.data.device.outlets.find((o) => o.id === outletId);
    if (outlet) {
      outlet.state = Boolean(state);
      if (!outlet.state) {
        outlet.currentAmps = 0.0;
        outlet.currentWatts = 0;
      }
      this.saveData();
    }
    return outlet;
  }

  updateOutletMeta(outletId, { name, priority, isProtected }) {
    const outlet = this.data.device.outlets.find((o) => o.id === outletId);
    if (!outlet) return null;
    if (typeof name === 'string' && name.trim()) {
      outlet.name = name.trim().slice(0, 60);
    }
    if (priority !== undefined) {
      const p = parseInt(priority, 10);
      if (Number.isInteger(p) && p >= 1 && p <= 4) {
        outlet.priority = p;
      }
    }
    if (isProtected !== undefined) {
      outlet.isProtected = Boolean(isProtected);
    }
    this.saveData();
    return outlet;
  }

  updateAllOutlets(state) {
    const boolState = Boolean(state);
    this.data.device.outlets.forEach((o) => {
      o.state = boolState;
      if (!boolState) {
        o.currentAmps = 0.0;
        o.currentWatts = 0;
      }
    });
    this.saveData();
    return this.data.device.outlets;
  }

  updateSchedule(outletId, scheduleData) {
    let sch = this.data.device.schedules.find((s) => s.outletId === outletId);
    if (!sch) {
      sch = { outletId, ...scheduleData };
      this.data.device.schedules.push(sch);
    } else {
      Object.assign(sch, scheduleData);
    }
    this.saveData();
    return sch;
  }

  resetCumulativeEnergy() {
    this.data.device.safety.totalKwh = 0.000;
    this.data.device.safety.costEgp = 0.00;
    this.data.device.outlets.forEach((o) => {
      o.totalKwh = 0.000;
    });
    this.lastEnergyTickMs = Date.now();
    this.saveData();
  }

  // --- Telemetry Processing (Unified WS/MQTT + Legacy v4.0/v4.1 Payloads) ---
  recordTelemetry(payload, { retained = false, connectionMode = null } = {}) {
    const dev = this.data.device;
    const nowMs = Date.now();
    const prevOverheatLocked = Boolean(dev.safety.isOverheatLocked);

    if (!retained) {
      if (!dev.isOnline || !dev.diagnostics.connectedAt) {
        dev.diagnostics.connectedAt = new Date(nowMs).toISOString();
      }
      dev.isOnline = true;
      if (connectionMode) dev.connectionMode = connectionMode;
      dev.lastHeartbeat = new Date(nowMs).toISOString();
      const rawUptime = toFiniteNumber(payload.uptimeSec !== undefined ? payload.uptimeSec : payload.uptime);
      if (rawUptime !== null && rawUptime >= 0) {
        dev.diagnostics.uptimeSec = Math.round(rawUptime);
      } else if (dev.diagnostics.connectedAt) {
        dev.diagnostics.uptimeSec = Math.max(0, Math.round((nowMs - Date.parse(dev.diagnostics.connectedAt)) / 1000));
      }
    }

    // 0. Optional Diagnostics from ESP32
    if (payload.ip !== undefined) dev.diagnostics.ip = payload.ip || null;
    if (payload.rssi !== undefined) dev.diagnostics.rssi = toFiniteNumber(payload.rssi);
    if (payload.firmwareVersion || payload.firmware) {
      dev.diagnostics.firmwareVersion = String(payload.firmwareVersion || payload.firmware);
    }
    if (payload.bootSelfTest !== undefined) {
      dev.diagnostics.bootSelfTest = Boolean(payload.bootSelfTest);
    }
    if (payload.lastTripReason !== undefined) {
      if (payload.lastTripReason === null && !dev.safety.activeTrip) {
        dev.diagnostics.lastTripReason = null;
        dev.safety.lastTripReason = null;
      } else if (payload.lastTripReason && (!dev.safety.activeTrip || !dev.safety.activeTrip.reasonText)) {
        dev.diagnostics.lastTripReason = payload.lastTripReason;
        dev.safety.lastTripReason = payload.lastTripReason;
      }
    }

    // 1. Temperature (Unified: temp | Legacy: t, temp_c)
    const tempVal = toFiniteNumber(
      payload.temp !== undefined ? payload.temp : (payload.t !== undefined ? payload.t : payload.temp_c)
    );
    if (tempVal !== null) {
      dev.safety.temperatureC = tempVal;
    }

    // 2. Voltage (Optional: volts, v — handles 0V faults accurately)
    const voltsVal = toFiniteNumber(payload.volts !== undefined ? payload.volts : payload.v);
    if (voltsVal !== null && voltsVal >= 0) {
      dev.safety.volts = voltsVal;
    }
    const lineVolts = toFiniteNumber(dev.safety.volts) ?? 220.0;

    // 3. Per-outlet Amps & Total Amps/Watts (supports 4 individual ACS712 sensors!)
    const outletStatesArr = Array.isArray(payload.outlets) ? payload.outlets : (Array.isArray(payload.s) ? payload.s : null);
    const outletAmpsArr = Array.isArray(payload.outletAmps) ? payload.outletAmps : (Array.isArray(payload.a) ? payload.a : null);
    const outletKwhArr = Array.isArray(payload.outletKwh) ? payload.outletKwh : (Array.isArray(payload.k) ? payload.k : null);

    let sumOutletAmps = 0;
    let hasPerOutletAmps = false;

    if (outletStatesArr) {
      outletStatesArr.forEach((st, idx) => {
        if (dev.outlets[idx]) {
          dev.outlets[idx].state = parseOutletFlag(st);
          const perAmps = outletAmpsArr ? toFiniteNumber(outletAmpsArr[idx]) : null;
          if (perAmps !== null && perAmps >= 0) {
            hasPerOutletAmps = true;
            const activeAmps = dev.outlets[idx].state ? perAmps : 0.0;
            dev.outlets[idx].currentAmps = activeAmps;
            dev.outlets[idx].currentWatts = Math.round(activeAmps * lineVolts);
            sumOutletAmps += activeAmps;
          } else if (!dev.outlets[idx].state) {
            dev.outlets[idx].currentAmps = 0.0;
            dev.outlets[idx].currentWatts = 0;
          }
          const perKwh = outletKwhArr ? toFiniteNumber(outletKwhArr[idx]) : null;
          if (perKwh !== null && perKwh >= 0) {
            dev.outlets[idx].totalKwh = perKwh;
          }
        }
      });
    } else if (outletAmpsArr) {
      outletAmpsArr.forEach((ampRaw, idx) => {
        const perAmps = toFiniteNumber(ampRaw);
        if (dev.outlets[idx] && perAmps !== null && perAmps >= 0) {
          hasPerOutletAmps = true;
          const activeAmps = dev.outlets[idx].state ? perAmps : 0.0;
          dev.outlets[idx].currentAmps = activeAmps;
          dev.outlets[idx].currentWatts = Math.round(activeAmps * lineVolts);
          sumOutletAmps += activeAmps;
        }
      });
    }

    if (Array.isArray(payload.outletTripped)) {
      dev.diagnostics.outletLastTrips = dev.diagnostics.outletLastTrips || {};
      dev.outlets.forEach((o, idx) => {
        const isTripped = Boolean(payload.outletTripped[idx]);
        const existing = dev.diagnostics.outletLastTrips[o.id];
        if (isTripped && !o.state) {
          if (!existing || !existing.tripped) {
            dev.diagnostics.outletLastTrips[o.id] = {
              ...(existing || {}),
              tripped: true,
              reason: payload.lastTripReason || existing?.reason || 'فُصل للحماية',
              at: new Date(nowMs).toISOString()
            };
          }
        } else if (!isTripped && o.state && existing?.tripped) {
          existing.tripped = false;
        }
      });
    }

    const ampsVal = toFiniteNumber(
      payload.amps !== undefined ? payload.amps : (payload.ta !== undefined ? payload.ta : payload.total_amps)
    );
    if (ampsVal !== null && ampsVal >= 0) {
      dev.safety.totalAmps = ampsVal;
    } else if (hasPerOutletAmps) {
      dev.safety.totalAmps = parseFloat(sumOutletAmps.toFixed(2));
    }

    const wattsVal = toFiniteNumber(
      payload.watts !== undefined ? payload.watts : (payload.w !== undefined ? payload.w : payload.total_w)
    );
    if (wattsVal !== null && wattsVal >= 0) {
      dev.safety.totalWatts = Math.round(wattsVal);
    } else {
      dev.safety.totalWatts = Math.round(dev.safety.totalAmps * lineVolts);
    }

    // 4. Energy & Cost
    const kwhVal = toFiniteNumber(
      payload.kwh !== undefined ? payload.kwh : (payload.tk !== undefined ? payload.tk : payload.total_kwh)
    );
    const costVal = toFiniteNumber(
      payload.cost !== undefined ? payload.cost : (payload.c !== undefined ? payload.c : payload.cost_egp)
    );

    if (kwhVal !== null && kwhVal >= 0) {
      dev.safety.totalKwh = kwhVal;
    } else if (this.lastEnergyTickMs !== null && dev.safety.totalWatts > 0) {
      const dtHours = Math.min((nowMs - this.lastEnergyTickMs) / 3600000.0, 0.05);
      const deltaKwh = (dev.safety.totalWatts / 1000.0) * dtHours;
      dev.safety.totalKwh = parseFloat((dev.safety.totalKwh + deltaKwh).toFixed(5));

      if (!outletKwhArr) {
        const activeOutlets = dev.outlets.filter((o) => o.state);
        if (activeOutlets.length > 0) {
          const activeWattsSum = activeOutlets.reduce((sum, o) => sum + (o.currentWatts || 0), 0);
          activeOutlets.forEach((o) => {
            const shareRatio = activeWattsSum > 0
              ? ((o.currentWatts || 0) / activeWattsSum)
              : (1 / activeOutlets.length);
            o.totalKwh = parseFloat((o.totalKwh + deltaKwh * shareRatio).toFixed(5));
          });
        }
      }
    }
    this.lastEnergyTickMs = nowMs;

    const tariff = dev.tariffEgp || 1.25;
    if (costVal !== null && costVal >= 0) {
      dev.safety.costEgp = costVal;
    } else {
      dev.safety.costEgp = parseFloat((dev.safety.totalKwh * tariff).toFixed(2));
    }

    // 5. Hardware Safety & Fault Flags
    const alertVal = String(payload.alert || payload.al || 'OK').trim() || 'OK';
    const isOverheatAlert = alertVal === 'OVERHEAT' || alertVal === 'OVERHEAT_SHUTDOWN';
    const isStripOverloadAlert = alertVal === 'OVERLOAD';
    const isLatchedAlert = alertVal === 'OVERCURRENT_LATCHED' || Boolean(payload.overcurrentLatched);
    const isTempFault = Boolean(payload.tempSensorFault);
    const isCurrFault = Boolean(payload.currentSensorFault);
    const isAnySensorFault = alertVal === 'SENSOR_FAULT' || Boolean(payload.sensorFault) || isTempFault || isCurrFault;

    dev.safety.isOverheatLocked = isOverheatAlert || Boolean(payload.thermalCut) || prevOverheatLocked;
    dev.safety.isOvercurrentLatched = isLatchedAlert;
    if (payload.overcurrentTrips !== undefined) {
      const trips = toFiniteNumber(payload.overcurrentTrips);
      if (trips !== null && trips >= 0) {
        dev.safety.overcurrentTrips = trips;
        dev.diagnostics.overcurrentTrips = trips;
      }
    }
    dev.safety.isTempSensorFault = isTempFault;
    dev.safety.isCurrentSensorFault = isCurrFault;
    dev.safety.isSensorFault = isAnySensorFault;

    if (isAnySensorFault) {
      dev.safety.alert = 'SENSOR_FAULT';
    } else if (isLatchedAlert) {
      dev.safety.alert = 'OVERCURRENT_LATCHED';
    } else if (dev.safety.isOverheatLocked && !isOverheatAlert) {
      dev.safety.alert = 'OVERHEAT';
    } else {
      dev.safety.alert = alertVal;
    }

    const hasUnackedStripOverload = Boolean(
      dev.safety.activeTrip &&
      !dev.safety.activeTrip.acknowledged &&
      dev.safety.activeTrip.level === 'strip_overload'
    );
    dev.safety.isOverloadBlocked = isStripOverloadAlert || isLatchedAlert || hasUnackedStripOverload || dev.safety.totalAmps > 16.0;
    dev.safety.isContinuousWarning = dev.safety.totalAmps >= 12.8;
    dev.safety.isVoltageFault = lineVolts < 190.0 || lineVolts > 250.0;

    // 6. Schedules sync if included
    if (Array.isArray(payload.sch)) {
      payload.sch.forEach((item, idx) => {
        if (Array.isArray(item) && dev.schedules[idx]) {
          dev.schedules[idx].enabled = Boolean(item[0]);
          if (item[1]) dev.schedules[idx].onTime = item[1];
          if (item[2]) dev.schedules[idx].offTime = item[2];
        }
      });
    }

    // Store in history (keep last 500 entries for multi-range charts & CSV export)
    const historyEntry = {
      timestamp: dev.lastHeartbeat,
      temperatureC: dev.safety.temperatureC,
      volts: dev.safety.volts,
      totalWatts: dev.safety.totalWatts,
      totalAmps: dev.safety.totalAmps,
      totalKwh: dev.safety.totalKwh,
      alert: dev.safety.alert
    };
    this.data.telemetryHistory.push(historyEntry);
    if (this.data.telemetryHistory.length > 500) {
      this.data.telemetryHistory.shift();
    }

    this.saveData();
    return dev;
  }

  acknowledgeActiveTrip(userName = null) {
    const dev = this.data.device;
    if (dev.safety.activeTrip) {
      dev.safety.activeTrip = {
        ...dev.safety.activeTrip,
        acknowledged: true,
        acknowledgedAt: new Date().toISOString(),
        acknowledgedBy: userName || null
      };
    }
    if (!dev.safety.isOverheatLocked && !dev.safety.isSensorFault && !dev.safety.isOvercurrentLatched) {
      if ((dev.safety.totalAmps || 0) <= 16.0) {
        dev.safety.isOverloadBlocked = false;
      }
      if (['OVERLOAD', 'OUTLET_OVERCURRENT', 'LOAD_SHEDDING'].includes(dev.safety.alert)) {
        dev.safety.alert = 'OK';
      }
    }
    this.saveData();
    return dev.safety.activeTrip;
  }

  clearOutletTrip(outletId) {
    const map = this.data.device.diagnostics?.outletLastTrips;
    if (map && map[outletId]) {
      map[outletId].tripped = false;
      this.saveData();
    }
  }

  clearAllOutletTrips() {
    const map = this.data.device.diagnostics?.outletLastTrips;
    if (map && typeof map === 'object') {
      Object.values(map).forEach((entry) => {
        if (entry && typeof entry === 'object') entry.tripped = false;
      });
      this.saveData();
    }
  }

  getPublicSafetyEvents(limit = 25) {
    const SAFETY_SOURCES = new Set(['safety_engine', 'esp32_ws', 'esp32_lwt', 'manual_unlock', 'heartbeat_watchdog']);
    const SAFETY_ACTIONS = new Set([
      'protection_trip', 'outlet_overcurrent_trip', 'load_shedding', 'overheat_shutdown',
      'overheat_lock_released', 'sensor_fault_shutdown', 'safety_unlocked', 'trip_acknowledged',
      'online', 'offline'
    ]);
    return (this.data.eventLogs || [])
      .filter((e) => SAFETY_SOURCES.has(e.source) || SAFETY_ACTIONS.has(e.action))
      .slice(0, limit)
      .map((e) => ({
        id: e.id,
        timestamp: e.timestamp,
        source: e.source,
        action: e.action,
        details: e.details
      }));
  }

  setBillingConfig({ tariffEgp, billingMode } = {}) {
    const dev = this.data.device;
    if (billingMode === 'egypt_tiers' || billingMode === 'fixed') {
      dev.billingMode = billingMode;
    }
    const parsedTariff = toFiniteNumber(tariffEgp);
    if (parsedTariff !== null && parsedTariff > 0 && parsedTariff <= 50) {
      dev.tariffEgp = Number(parsedTariff.toFixed(3));
    }
    this.saveData();
    return {
      tariffEgp: dev.tariffEgp,
      billingMode: dev.billingMode || 'egypt_tiers'
    };
  }

  syncLatestHistoryAlert(alert) {
    if (this.data.telemetryHistory.length > 0 && alert) {
      this.data.telemetryHistory[this.data.telemetryHistory.length - 1].alert = alert;
    }
  }

  setDeviceOnline(connectionMode = null) {
    const nowIso = new Date().toISOString();
    if (!this.data.device.isOnline || !this.data.device.diagnostics.connectedAt) {
      this.data.device.diagnostics.connectedAt = nowIso;
    }
    this.data.device.isOnline = true;
    if (connectionMode) this.data.device.connectionMode = connectionMode;
    this.data.device.lastHeartbeat = nowIso;
    this.saveData();
  }

  setDeviceOffline() {
    this.data.device.isOnline = false;
    this.data.device.connectionMode = 'offline';
    this.data.device.diagnostics.connectedAt = null;
    this.data.device.diagnostics.uptimeSec = 0;
    this.saveData();
  }

  logEvent(event) {
    const entry = {
      id: `evt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
      ...event
    };
    this.data.eventLogs.unshift(entry);
    if (this.data.eventLogs.length > 80) {
      this.data.eventLogs.pop();
    }
    this.saveData();
    return entry;
  }
}

module.exports = new StorageService();
