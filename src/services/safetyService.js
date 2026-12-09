const storage = require('./storageService');
const notificationService = require('./notificationService');

const VALID_EPOCH_SEC = 1700000000;
const VALID_EPOCH_MS = 1700000000000;

function normalizeValidEpochMs(rawTs) {
  const n = Number(rawTs);
  if (!Number.isFinite(n) || n <= 0) return Date.now();
  if (n >= VALID_EPOCH_MS) return n;
  if (n >= VALID_EPOCH_SEC && n < 100000000000) return n * 1000;
  return Date.now();
}

function formatCairoTime(dateObj = new Date()) {
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Cairo',
      hourCycle: 'h23',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    }).format(dateObj);
  } catch (_) {
    return dateObj.toTimeString().slice(0, 8);
  }
}

/**
 * Safety & Load Shedding Engine (Unified with 4x ACS712 + DS18B20 Hardware Standards)
 * Level 1: Single outlet > 7.0A continuous (or > 10.0A instant) -> cut offending outlet & latch
 * Level 2: Total current > 12.8A continuous -> shed P4 -> P3 -> P2 (P1 Protected) & latch
 * Level 3: Total current > 16.0A -> cut ALL outlets immediately (even P1) & latch
 * Thermal: >= 65°C -> OVERHEAT shutdown (< 60°C reset)
 * Sensor Fault: Disconnected DS18B20 / ACS712 -> cut ALL outlets & lock ON
 */
class SafetyService {
  constructor() {
    this.OVERHEAT_TRIP_TEMP = 65.0;      // °C
    this.OVERHEAT_RESET_TEMP = 60.0;     // °C
    this.MAX_RATED_AMPS = 16.0;          // Amperes (Level 3: Total Strip Limit)
    this.PER_OUTLET_MAX_AMPS = 10.0;     // Amperes (SRD-05VDC-SL-C 10A instant ceiling)
    this.SAFE_CONTINUOUS_AMPS = 12.8;    // Amperes (Level 2: 80% continuous safe current)
    this.PER_OUTLET_SAFE_AMPS = 7.0;     // Amperes (Level 1: continuous per-outlet cutoff)
    this.LOAD_SHED_THRESHOLD = 12.8;     // Amperes threshold to initiate Level 2 warning & shedding
    this.URGENT_SHED_AMPS = 15.5;        // Amperes threshold for immediate Level 2 shedding near 16A
    this.MIN_SAFE_VOLTS = 190.0;
    this.MAX_SAFE_VOLTS = 250.0;
    this.isRestoring = false;
    this._perOutletOver7Ms = new Map();
    this._continuousOver128Ms = null;
    this._recentTripKeys = new Map();
  }

  _buildTripMessages(dev, { level, outletId, current, limit, temperature, tsMs }) {
    const timeStr = formatCairoTime(new Date(tsMs));
    const outlet = outletId ? dev.outlets.find((o) => o.id === Number(outletId)) : null;
    const outletLabel = outlet ? (outlet.name?.split('/')[0]?.trim() || `مخرج ${outlet.id}`) : `مخرج ${outletId || ''}`;
    const ampsStr = Number.isFinite(Number(current)) ? Number(current).toFixed(1) : '0.0';
    const limStr = Number.isFinite(Number(limit)) ? String(limit) : '';

    switch (level) {
      case 'outlet_overcurrent':
        return {
          shortReason: `التيار ${ampsStr} A تجاوز ${limStr || 7} A`,
          fullReason: `تم فصل ${outletLabel}: التيار ${ampsStr} A تجاوز ${limStr || 7} A — ${timeStr}`
        };
      case 'priority_shed':
        return {
          shortReason: `تخفيف حمل (P${outlet?.priority || outletId}): ${ampsStr} A > ${limStr || 12.8} A`,
          fullReason: `تخفيف حمل (P${outlet?.priority || outletId}): تم فصل ${outletLabel} لتجاوز الإجمالي ${ampsStr} A حد ${limStr || 12.8} A — ${timeStr}`
        };
      case 'overcurrent_latched':
        return {
          shortReason: `قفل دائم للحمل الزائد (${ampsStr} A > 16 A)`,
          fullReason: `قفل دائم بعد تكرار الحمل الزائد: التيار الإجمالي ${ampsStr} A تجاوز 16 A — افحص الأحمال ثم فك القفل — ${timeStr}`
        };
      case 'strip_overload':
        return {
          shortReason: `حمل زائد عام (${ampsStr} A > 16 A)`,
          fullReason: `إيقاف طوارئ لكل المخارج: التيار الإجمالي ${ampsStr} A تجاوز ${limStr || 16} A — ${timeStr}`
        };
      case 'overheat':
        return {
          shortReason: `ارتفاع الحرارة (${Number(temperature ?? dev.safety.temperatureC ?? 65).toFixed(1)}°C)`,
          fullReason: `حماية الحرارة (${Number(temperature ?? dev.safety.temperatureC ?? 65).toFixed(1)}°C ≥ 65°C): تم فصل جميع المخارج — ${timeStr}`
        };
      case 'sensor_fault':
      default:
        return {
          shortReason: 'عطل حساس (DS18B20 / ACS712)',
          fullReason: `عطل حساس (DS18B20 أو ACS712): تم فصل جميع المخارج للأمان — ${timeStr}`
        };
    }
  }

  _recordProtectionTrip(rawTrip, deviceRouter, { fromDevice = false } = {}) {
    const dev = storage.getDeviceState();
    const tsMs = normalizeValidEpochMs(rawTrip.ts);
    const level = String(rawTrip.level || 'strip_overload');
    const outletId = rawTrip.outlet ? Number(rawTrip.outlet) : (rawTrip.outletId ? Number(rawTrip.outletId) : null);
    const current = rawTrip.current !== undefined && rawTrip.current !== null ? Number(rawTrip.current) : null;
    const limit = rawTrip.limit !== undefined && rawTrip.limit !== null ? Number(rawTrip.limit) : null;
    const temperature = rawTrip.temperature !== undefined && rawTrip.temperature !== null ? Number(rawTrip.temperature) : null;
    const action = String(rawTrip.action || (outletId ? 'outlet_off' : 'all_off'));
    const outlet = outletId ? dev.outlets.find((o) => o.id === outletId) : null;

    const { shortReason, fullReason } = this._buildTripMessages(dev, {
      level,
      outletId,
      current,
      limit,
      temperature,
      tsMs
    });

    const isoTime = new Date(tsMs).toISOString();
    const tripObj = {
      id: `trip_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      level,
      outletId,
      outletName: outlet ? outlet.name : null,
      priority: outlet ? outlet.priority : null,
      current,
      limit,
      temperature,
      action,
      alertCode: rawTrip.alertCode || dev.safety.alert || 'OVERLOAD',
      shortReason,
      reasonText: fullReason,
      timestamp: isoTime,
      timeStr: formatCairoTime(new Date(tsMs)),
      ts: tsMs,
      acknowledged: false
    };

    dev.safety.activeTrip = tripObj;
    dev.safety.lastTripReason = fullReason;
    dev.diagnostics.lastTripReason = fullReason;
    dev.diagnostics.outletLastTrips = dev.diagnostics.outletLastTrips || {};

    if (action === 'all_off' || !outletId) {
      dev.outlets.forEach((o) => {
        dev.diagnostics.outletLastTrips[o.id] = {
          tripped: true,
          level,
          reason: shortReason,
          fullReason,
          amps: current,
          limit,
          at: isoTime
        };
      });
    } else {
      dev.diagnostics.outletLastTrips[outletId] = {
        tripped: true,
        level,
        reason: shortReason,
        fullReason,
        amps: current,
        limit,
        at: isoTime
      };
    }

    const dedupKey = `${level}:${outletId || 'all'}`;
    const prevAt = this._recentTripKeys.get(dedupKey) || 0;
    const nowMs = Date.now();
    const isDuplicateWindow = (nowMs - prevAt) < 2500;
    this._recentTripKeys.set(dedupKey, nowMs);

    if (!isDuplicateWindow) {
      storage.logEvent({
        source: fromDevice ? 'esp32_ws' : 'safety_engine',
        action: 'protection_trip',
        details: tripObj
      });
      notificationService.notify(`protection_trip_${level}_${outletId || 'all'}`, '🚨 إنذار حماية الكهرباء', fullReason);
      deviceRouter?.emit?.('protection_trip', tripObj);
    }

    storage.saveData();
    return tripObj;
  }

  handleDeviceProtectionTrip(eventMsg, deviceRouter) {
    if (!eventMsg || typeof eventMsg !== 'object') return null;
    const dev = storage.getDeviceState();
    const level = String(eventMsg.level || 'strip_overload');
    const outletId = eventMsg.outlet ? Number(eventMsg.outlet) : (eventMsg.outletId ? Number(eventMsg.outletId) : null);
    const action = String(eventMsg.action || (outletId ? 'outlet_off' : 'all_off'));

    if (action === 'all_off' || !outletId) {
      storage.updateAllOutlets(false);
    } else if (outletId >= 1 && outletId <= 4) {
      storage.updateOutletState(outletId, false);
    }

    if (level === 'sensor_fault') {
      dev.safety.isSensorFault = true;
      dev.safety.alert = 'SENSOR_FAULT';
    } else if (level === 'overheat') {
      dev.safety.isOverheatLocked = true;
      dev.safety.alert = 'OVERHEAT';
    } else if (level === 'overcurrent_latched') {
      dev.safety.isOvercurrentLatched = true;
      dev.safety.isOverloadBlocked = true;
      dev.safety.alert = 'OVERCURRENT_LATCHED';
    } else if (level === 'strip_overload') {
      dev.safety.isOverloadBlocked = true;
      dev.safety.alert = 'OVERLOAD';
    } else if (level === 'priority_shed') {
      dev.safety.alert = 'LOAD_SHEDDING';
    } else if (level === 'outlet_overcurrent') {
      dev.safety.alert = 'OUTLET_OVERCURRENT';
    }

    const trip = this._recordProtectionTrip(
      { ...eventMsg, alertCode: dev.safety.alert },
      deviceRouter,
      { fromDevice: true }
    );
    storage.syncLatestHistoryAlert(dev.safety.alert);
    deviceRouter?.emit?.('telemetry', dev);
    return trip;
  }

  evaluateTelemetry(payload, deviceRouter) {
    const dev = storage.getDeviceState();
    const nowMs = Date.now();
    const currentAlert = String(dev.safety.alert || 'OK');
    const rawAlert = String(payload?.alert || payload?.al || 'OK').trim() || 'OK';

    // 0. Sensor Fault Lockout (critical fail-safe if DS18B20 or ACS712 disconnected)
    if (dev.safety.isSensorFault) {
      const anyActive = dev.outlets.some((o) => o.state);
      dev.safety.alert = 'SENSOR_FAULT';
      if (anyActive || currentAlert !== 'SENSOR_FAULT') {
        console.error('🚨 [Safety Engine] CRITICAL: Sensor Fault detected! Cutting all outlets.');
        deviceRouter.publishCommand({ type: 'all', state: false });
        storage.updateAllOutlets(false);
        this._recordProtectionTrip({
          level: 'sensor_fault',
          outletId: null,
          action: 'all_off',
          alertCode: 'SENSOR_FAULT'
        }, deviceRouter);
      }
      storage.syncLatestHistoryAlert(dev.safety.alert);
      storage.saveData();
      return dev.safety;
    }

    // 1. Evaluate Temperature (trip >= 65°C, hysteresis release < 60°C)
    const temp = dev.safety.temperatureC;
    if (temp >= this.OVERHEAT_TRIP_TEMP) {
      if (!dev.safety.isOverheatLocked || currentAlert === 'OK' || dev.safety.activeTrip?.level !== 'overheat') {
        dev.safety.isOverheatLocked = true;
        dev.safety.alert = 'OVERHEAT';

        console.error(`🚨 [Safety Engine] CRITICAL: Temperature ${temp}°C >= ${this.OVERHEAT_TRIP_TEMP}°C! Emergency Shutdown!`);
        deviceRouter.publishCommand({ type: 'all', state: false });
        storage.updateAllOutlets(false);
        this._recordProtectionTrip({
          level: 'overheat',
          outletId: null,
          temperature: temp,
          limit: this.OVERHEAT_TRIP_TEMP,
          action: 'all_off',
          alertCode: 'OVERHEAT'
        }, deviceRouter);
      }
    } else if (temp < this.OVERHEAT_RESET_TEMP && dev.safety.isOverheatLocked) {
      dev.safety.isOverheatLocked = false;
      if (currentAlert === 'OVERHEAT' || currentAlert === 'OVERHEAT_SHUTDOWN') {
        dev.safety.alert = 'OK';
      }
      console.log(`✅ [Safety Engine] Temperature cooled to ${temp}°C (< ${this.OVERHEAT_RESET_TEMP}°C). Safety lock released.`);
      storage.logEvent({
        source: 'safety_engine',
        action: 'overheat_lock_released',
        details: { temperature: temp }
      });
    } else if (dev.safety.isOverheatLocked) {
      dev.safety.alert = 'OVERHEAT';
    }

    // 2. Level 1: Per-Outlet Relay Current Protection (> 7.0A sustained or > outlet maxAmps, ceiling 10.0A immediate)
    let cutAnyInStep2 = false;
    if (!dev.safety.isOverheatLocked && !dev.safety.isOvercurrentLatched) {
      dev.outlets.forEach((outlet) => {
        const rawOutletMax = Number(outlet.maxAmps);
        const outletMaxAmps = Number.isFinite(rawOutletMax) && rawOutletMax > 0
          ? Math.min(this.PER_OUTLET_MAX_AMPS, rawOutletMax)
          : this.PER_OUTLET_MAX_AMPS;
        const outletSafeAmps = Math.min(this.PER_OUTLET_SAFE_AMPS, outletMaxAmps);
        const ampsNow = Number(outlet.currentAmps || 0);

        if (outlet.state && ampsNow > outletSafeAmps) {
          const firstSeen = this._perOutletOver7Ms.get(outlet.id) || nowMs;
          if (!this._perOutletOver7Ms.has(outlet.id)) {
            this._perOutletOver7Ms.set(outlet.id, nowMs);
          }
          const isInstantCeiling = ampsNow > outletMaxAmps;
          const sustainedOverSafe = (nowMs - firstSeen) >= 1500;
          if (isInstantCeiling || sustainedOverSafe) {
            const limitUsed = isInstantCeiling ? outletMaxAmps : outletSafeAmps;
            console.warn(`⚡ [Safety Engine] Level 1: Outlet ${outlet.id} exceeded ${limitUsed}A (${ampsNow}A)! Cutting Outlet ${outlet.id}.`);
            this._perOutletOver7Ms.delete(outlet.id);
            cutAnyInStep2 = true;
            deviceRouter.publishCommand({ type: 'outlet', id: outlet.id, state: false });
            storage.updateOutletState(outlet.id, false);
            dev.safety.alert = 'OUTLET_OVERCURRENT';
            this._recordProtectionTrip({
              level: 'outlet_overcurrent',
              outletId: outlet.id,
              current: ampsNow,
              limit: limitUsed,
              action: 'outlet_off',
              alertCode: 'OUTLET_OVERCURRENT'
            }, deviceRouter);
          }
        } else {
          this._perOutletOver7Ms.delete(outlet.id);
        }
      });
    }

    if (cutAnyInStep2) {
      const recomputed = Number(dev.outlets.reduce((s, o) => s + (o.state ? Number(o.currentAmps || 0) : 0), 0).toFixed(2));
      dev.safety.totalAmps = recomputed;
      dev.safety.totalWatts = Math.round(recomputed * (dev.safety.volts || 220));
    }

    // Also ingest device-reported lastTrip object if present & not yet recorded
    if (payload?.lastTrip && payload.lastTrip.level) {
      const ltMs = normalizeValidEpochMs(payload.lastTrip.ts);
      const existingTs = Number(dev.safety.activeTrip?.ts || 0);
      const sameLevelOutlet =
        dev.safety.activeTrip &&
        dev.safety.activeTrip.level === payload.lastTrip.level &&
        (dev.safety.activeTrip.outletId || null) === (payload.lastTrip.outlet ? Number(payload.lastTrip.outlet) : null);
      if (!dev.safety.activeTrip || (!sameLevelOutlet && ltMs > existingTs)) {
        this._recordProtectionTrip({
          ...payload.lastTrip,
          ts: ltMs,
          alertCode: rawAlert !== 'OK' ? rawAlert : dev.safety.alert
        }, deviceRouter, { fromDevice: true });
      }
    }

    // 3. Level 2 (>12.8A continuous priority shedding) & Level 3 (>16A full strip cutoff)
    const totalAmps = Number(dev.safety.totalAmps || 0);
    dev.safety.isContinuousWarning = totalAmps >= this.SAFE_CONTINUOUS_AMPS;
    const latestAlert = String(dev.safety.alert || 'OK');

    if (dev.safety.isOvercurrentLatched) {
      dev.safety.alert = 'OVERCURRENT_LATCHED';
      dev.safety.isOverloadBlocked = true;
      if (dev.outlets.some((o) => o.state)) {
        deviceRouter.publishCommand({ type: 'all', state: false });
        storage.updateAllOutlets(false);
        this._recordProtectionTrip({
          level: 'overcurrent_latched',
          outletId: null,
          current: totalAmps,
          limit: this.MAX_RATED_AMPS,
          action: 'all_off',
          alertCode: 'OVERCURRENT_LATCHED'
        }, deviceRouter);
      } else if (!dev.safety.activeTrip || dev.safety.activeTrip.level !== 'overcurrent_latched') {
        this._recordProtectionTrip({
          level: 'overcurrent_latched',
          outletId: null,
          current: totalAmps,
          limit: this.MAX_RATED_AMPS,
          action: 'all_off',
          alertCode: 'OVERCURRENT_LATCHED'
        }, deviceRouter);
      }
    } else if (totalAmps > this.MAX_RATED_AMPS && !dev.safety.isOverheatLocked) {
      // Level 3: Total > 16.0A -> Cut ALL outlets immediately (including P1!)
      this._continuousOver128Ms = null;
      console.error(`🚨 [Safety Engine] Level 3: Total Current ${totalAmps}A > ${this.MAX_RATED_AMPS}A! Cutting ALL outlets (even P1).`);
      deviceRouter.publishCommand({ type: 'all', state: false });
      storage.updateAllOutlets(false);
      dev.safety.alert = 'OVERLOAD';
      dev.safety.isOverloadBlocked = true;
      this._recordProtectionTrip({
        level: 'strip_overload',
        outletId: null,
        current: totalAmps,
        limit: this.MAX_RATED_AMPS,
        action: 'all_off',
        alertCode: 'OVERLOAD'
      }, deviceRouter);
    } else if (totalAmps > this.LOAD_SHED_THRESHOLD && !dev.safety.isOverheatLocked) {
      // Level 2: Total > 12.8A continuous -> Early warning + Shed lowest priority (P4 -> P3 -> P2), keep P1 safe
      if (!this._continuousOver128Ms) {
        this._continuousOver128Ms = nowMs;
      }
      const sustainedOver128 = (nowMs - this._continuousOver128Ms) >= 2000;
      const urgentNear16 = totalAmps >= 15.5;

      if (urgentNear16 || sustainedOver128) {
        this._continuousOver128Ms = null;
        const activeOutlets = dev.outlets
          .filter((o) => o.state === true && (o.priority > 1 && !o.isProtected))
          .sort((a, b) => b.priority - a.priority || b.currentAmps - a.currentAmps);

        const fallbackOutlets = activeOutlets.length > 0
          ? activeOutlets
          : dev.outlets.filter((o) => o.state === true && o.priority > 1).sort((a, b) => b.priority - a.priority);

        if (fallbackOutlets.length > 0) {
          const outletToShed = fallbackOutlets[0];
          console.warn(`⚡ [Safety Engine] Level 2 Shed: Turning OFF Outlet ${outletToShed.id} (P${outletToShed.priority}, ${totalAmps}A > 12.8A)`);
          deviceRouter.publishCommand({ type: 'outlet', id: outletToShed.id, state: false });
          storage.updateOutletState(outletToShed.id, false);
          dev.safety.alert = 'LOAD_SHEDDING';
          this._recordProtectionTrip({
            level: 'priority_shed',
            outletId: outletToShed.id,
            current: totalAmps,
            limit: this.SAFE_CONTINUOUS_AMPS,
            action: 'shed_outlet',
            alertCode: 'LOAD_SHEDDING'
          }, deviceRouter);
        }
      }
    } else {
      this._continuousOver128Ms = null;
      const hasUnackedStripOverload = Boolean(
        dev.safety.activeTrip &&
        !dev.safety.activeTrip.acknowledged &&
        dev.safety.activeTrip.level === 'strip_overload'
      );
      if (
        rawAlert === 'OK' &&
        !dev.safety.isOverheatLocked &&
        !dev.safety.isOvercurrentLatched &&
        !hasUnackedStripOverload &&
        (latestAlert === 'OVERLOAD' || latestAlert.startsWith('LOAD_SHEDDING') || latestAlert === 'OUTLET_OVERCURRENT')
      ) {
        dev.safety.isOverloadBlocked = false;
        dev.safety.alert = 'OK';
      }
    }

    // 4. Evaluate Over/Under Voltage Warning
    const volts = typeof dev.safety.volts === 'number' && Number.isFinite(dev.safety.volts) ? dev.safety.volts : 220.0;
    dev.safety.isVoltageFault = volts < this.MIN_SAFE_VOLTS || volts > this.MAX_SAFE_VOLTS;

    storage.syncLatestHistoryAlert(dev.safety.alert);
    storage.saveData();
    return dev.safety;
  }

  /**
   * Staggered Power Restore (Prevents inrush current tripping the home breaker)
   */
  async sequentialPowerRestore(deviceRouter, delayMs = 3000) {
    if (this.isRestoring) {
      return false;
    }
    this.isRestoring = true;
    const dev = storage.getDeviceState();
    console.log(`🔄 [Safety Engine] Starting Sequential Staggered Power Restore (${delayMs}ms delay between outlets)...`);

    try {
      for (let i = 0; i < dev.outlets.length; i++) {
        const outlet = dev.outlets[i];
        if (!deviceRouter.isDeviceTransportConnected() || !dev.isOnline) {
          console.warn(`🚫 [Safety Engine] Aborting sequential restore: ESP32 went offline!`);
          break;
        }
        if (dev.safety.isOverheatLocked || dev.safety.isOverloadBlocked || dev.safety.isOvercurrentLatched || dev.safety.isSensorFault) {
          console.warn(`🚫 [Safety Engine] Aborting sequential restore: Safety lock active!`);
          break;
        }

        console.log(`🔌 [Safety Engine] Activating Outlet ${outlet.id} (${outlet.name})...`);
        deviceRouter.publishCommand({ type: 'outlet', id: outlet.id, state: true });
        storage.updateOutletState(outlet.id, true);
        storage.clearOutletTrip(outlet.id);
        deviceRouter.emit('telemetry', storage.getDeviceState());

        if (i < dev.outlets.length - 1) {
          await new Promise((resolve) => setTimeout(resolve, delayMs));
        }
      }

      storage.logEvent({
        source: 'safety_engine',
        action: 'sequential_restore_complete',
        details: 'All outlets restored sequentially'
      });
    } finally {
      this.isRestoring = false;
    }
    return true;
  }
}

module.exports = new SafetyService();
