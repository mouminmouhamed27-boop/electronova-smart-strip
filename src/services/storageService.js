const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const { MongoClient } = require('mongodb');
const config = require('../config');
const { ALL_WEEKDAYS, toFiniteNumber, parseBooleanStrict, normalizeScheduleDays, isValidEmail } = require('../utils/validators');

const MAX_OUTLET_AMPS_LIMIT = 10.0;
const TOTAL_MAX_AMPS_LIMIT = 16.0;
const SAFE_CONTINUOUS_AMPS_LIMIT = 12.8;

const DATA_DIR = config.dataDir || (process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.resolve(__dirname, '../../data'));
const DATA_FILE = path.join(DATA_DIR, 'store.json');
const LEGACY_DEFAULT_PASSWORD_HASH = '$2a$10$kmPmay90Zr7CC2vxBlMGL.bqriw3X1Zm0XFUiqsZFBwJe9kWgzmwu';
const MONGO_STATE_DOC_ID = 'electronova_state';
const MONGO_SAVE_DEBOUNCE_MS = 250;

// Ensure data folder exists (used in JSON fallback mode)
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const defaultData = {
  users: [],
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
      { id: 1, name: 'راوتر / جهاز أساسي', priority: 1, isProtected: true, maxAmps: MAX_OUTLET_AMPS_LIMIT, state: false, currentAmps: 0.0, currentWatts: 0, totalKwh: 0.000 },
      { id: 2, name: 'كمبيوتر / محطة عمل', priority: 2, isProtected: false, maxAmps: MAX_OUTLET_AMPS_LIMIT, state: false, currentAmps: 0.0, currentWatts: 0, totalKwh: 0.000 },
      { id: 3, name: 'إضاءة المعمل / طرفيات', priority: 3, isProtected: false, maxAmps: MAX_OUTLET_AMPS_LIMIT, state: false, currentAmps: 0.0, currentWatts: 0, totalKwh: 0.000 },
      { id: 4, name: 'مروحة المكتب', priority: 4, isProtected: false, maxAmps: MAX_OUTLET_AMPS_LIMIT, state: false, currentAmps: 0.0, currentWatts: 0, totalKwh: 0.000 }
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
      { outletId: 1, enabled: false, onTime: '08:00', offTime: '23:00', days: [...ALL_WEEKDAYS] },
      { outletId: 2, enabled: false, onTime: '08:00', offTime: '23:00', days: [...ALL_WEEKDAYS] },
      { outletId: 3, enabled: false, onTime: '08:00', offTime: '23:00', days: [...ALL_WEEKDAYS] },
      { outletId: 4, enabled: false, onTime: '08:00', offTime: '23:00', days: [...ALL_WEEKDAYS] }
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
    this.dataDir = DATA_DIR;
    this.dataFile = DATA_FILE;
    this.lastEnergyTickMs = null;
    this.mode = 'json';
    this.initialized = false;
    this.mongoClient = null;
    this.mongoCollection = null;
    this._mongoSaveTimer = null;
    this._mongoWriteInFlight = false;
    this._mongoWriteQueued = false;

    const mongoUri = this._resolveMongoUri();
    if (mongoUri) {
      // Keep clean in-memory structure until async init() hydrates from MongoDB Atlas
      this.mode = 'mongodb';
      this.data = this._normalizeLoadedData(JSON.parse(JSON.stringify(defaultData)));
    } else {
      // Synchronous local JSON fallback for dev & unit tests
      this.mode = 'json';
      this.data = this.loadData();
      this.initialized = true;
    }
  }

  _resolveMongoUri() {
    const envUri = (process.env.MONGODB_URI || '').trim();
    if (envUri) return envUri;
    return (config.mongodb?.uri || '').trim();
  }

  _resolveMongoDbName() {
    const envName = (process.env.MONGODB_DB_NAME || '').trim();
    if (envName) return envName;
    return (config.mongodb?.dbName || 'electronova').trim() || 'electronova';
  }

  _resolveMongoCollectionName() {
    const envCol = (process.env.MONGODB_COLLECTION || '').trim();
    if (envCol) return envCol;
    return (config.mongodb?.collectionName || 'app_state').trim() || 'app_state';
  }

  _normalizeLoadedData(parsed) {
    const base = parsed && typeof parsed === 'object' ? parsed : JSON.parse(JSON.stringify(defaultData));
    if (!Array.isArray(base.users)) base.users = [];
    if (!Array.isArray(base.telemetryHistory)) base.telemetryHistory = [];
    if (!Array.isArray(base.eventLogs)) base.eventLogs = [];
    if (!base.device || typeof base.device !== 'object') {
      base.device = JSON.parse(JSON.stringify(defaultData.device));
    }

    // Always start offline on boot until live ESP32/LWT confirms connection
    base.device.id = base.device.id || config.mqtt.deviceId || 'EN_SIM1';
    base.device.isOnline = false;
    base.device.connectionMode = 'offline';
    base.device.tariffEgp = base.device.tariffEgp || config.defaultTariffEgp || 1.25;
    base.device.billingMode = base.device.billingMode || 'egypt_tiers';
    base.device.diagnostics = {
      ...defaultData.device.diagnostics,
      ...(base.device.diagnostics || {})
    };
    if (base.device.diagnostics.outletLastTrips && typeof base.device.diagnostics.outletLastTrips === 'object') {
      for (const entry of Object.values(base.device.diagnostics.outletLastTrips)) {
        if (!entry || typeof entry !== 'object') continue;
        const atMs = typeof entry.at === 'number' ? entry.at : Date.parse(entry.at || '');
        if (entry.at && (!Number.isFinite(atMs) || atMs < 1700000000000)) {
          entry.at = null;
        }
      }
    }
    if (Array.isArray(base.device.outlets) && base.device.outlets.length > 0) {
      base.device.outlets = base.device.outlets.map((o, idx) => {
        const rawMax = toFiniteNumber(o.maxAmps !== undefined ? o.maxAmps : o.limitAmps);
        const normalizedMax = rawMax !== null && rawMax > 0
          ? Math.min(MAX_OUTLET_AMPS_LIMIT, Number(rawMax.toFixed(2)))
          : MAX_OUTLET_AMPS_LIMIT;
        const rawProtected = o.isProtected !== undefined ? o.isProtected : o.protectedFromAllOff;
        const parsedProt = rawProtected !== undefined ? parseBooleanStrict(rawProtected) : null;
        const normalizedProtected = rawProtected !== undefined
          ? (parsedProt !== null ? parsedProt : Boolean(rawProtected))
          : idx === 0;
        return {
          ...defaultData.device.outlets[idx],
          ...o,
          isProtected: normalizedProtected,
          maxAmps: normalizedMax
        };
      });
    } else {
      base.device.outlets = JSON.parse(JSON.stringify(defaultData.device.outlets));
    }
    if (base.device.safety && typeof base.device.safety === 'object') {
      base.device.safety = {
        ...defaultData.device.safety,
        ...base.device.safety
      };
      const tripTs = Number(base.device.safety.activeTrip?.ts || 0);
      if (base.device.safety.activeTrip && (!Number.isFinite(tripTs) || tripTs < 1700000000000)) {
        const fallbackMs = Date.parse(base.device.safety.activeTrip.timestamp) || Date.now();
        const fixedMs = fallbackMs >= 1700000000000 ? fallbackMs : Date.now();
        base.device.safety.activeTrip.ts = fixedMs;
        base.device.safety.activeTrip.timestamp = new Date(fixedMs).toISOString();
      }
    } else {
      base.device.safety = JSON.parse(JSON.stringify(defaultData.device.safety));
    }
    if (!Array.isArray(base.device.schedules) || base.device.schedules.length === 0) {
      base.device.schedules = JSON.parse(JSON.stringify(defaultData.device.schedules));
    } else {
      base.device.schedules = base.device.schedules.map((sch, idx) => {
        const fallback = defaultData.device.schedules[idx] || { outletId: idx + 1, enabled: false, onTime: '08:00', offTime: '23:00', days: [...ALL_WEEKDAYS] };
        const rawDays = sch.days !== undefined ? sch.days : sch.weekdays;
        const parsedDays = normalizeScheduleDays(rawDays);
        return {
          ...fallback,
          ...sch,
          days: parsedDays.valid ? parsedDays.days : [...ALL_WEEKDAYS]
        };
      });
    }
    return base;
  }

  async init() {
    const mongoUri = this._resolveMongoUri();
    if (!mongoUri) {
      this.mode = 'json';
      if (!this.initialized) {
        this.data = this.loadData();
        this.initialized = true;
      }
      return { mode: 'json', dataFile: this.dataFile };
    }

    const dbName = this._resolveMongoDbName();
    const collectionName = this._resolveMongoCollectionName();

    if (this.mongoClient && this.mongoCollection && this.initialized) {
      return { mode: 'mongodb', dbName, collectionName };
    }

    const client = new MongoClient(mongoUri, {
      serverSelectionTimeoutMS: 10000,
      connectTimeoutMS: 10000
    });

    try {
      await client.connect();
      const db = client.db(dbName);
      await db.command({ ping: 1 });
      const collection = db.collection(collectionName);

      this.mongoClient = client;
      this.mongoCollection = collection;
      this.mode = 'mongodb';

      const existingDoc = await collection.findOne({ _id: MONGO_STATE_DOC_ID });
      let hydrated;
      let needsImmediateSave = false;

      if (existingDoc && existingDoc.state && typeof existingDoc.state === 'object') {
        hydrated = this._normalizeLoadedData(existingDoc.state);
      } else {
        hydrated = this._normalizeLoadedData(JSON.parse(JSON.stringify(defaultData)));
        needsImmediateSave = true;
      }

      const dirty = this._syncAdminSeed(hydrated);
      this.data = hydrated;
      this.initialized = true;

      if (needsImmediateSave || dirty) {
        await this._persistToMongoNow();
      }

      console.log(`🗄️ [Storage] Connected to MongoDB (${dbName}.${collectionName}).`);
      return { mode: 'mongodb', dbName, collectionName };
    } catch (err) {
      try { await client.close(); } catch (_) {}
      this.mongoClient = null;
      this.mongoCollection = null;
      this.initialized = false;
      const failErr = new Error(
        `FATAL: Failed to connect to MongoDB (MONGODB_URI is configured, db="${dbName}"): ${err.message}`
      );
      failErr.cause = err;
      throw failErr;
    }
  }

  async _persistToMongoNow() {
    if (!this.mongoCollection) return;
    if (this._mongoWriteInFlight) {
      this._mongoWriteQueued = true;
      return;
    }
    this._mongoWriteInFlight = true;
    try {
      do {
        this._mongoWriteQueued = false;
        const snapshot = JSON.parse(JSON.stringify(this.data));
        await this.mongoCollection.updateOne(
          { _id: MONGO_STATE_DOC_ID },
          {
            $set: {
              state: snapshot,
              updatedAt: new Date()
            }
          },
          { upsert: true }
        );
      } while (this._mongoWriteQueued);
    } catch (err) {
      console.error('❌ [Storage] Failed to persist state to MongoDB:', err.message);
    } finally {
      this._mongoWriteInFlight = false;
    }
  }

  _scheduleMongoSave() {
    if (!this.mongoCollection) return;
    if (this._mongoSaveTimer) {
      clearTimeout(this._mongoSaveTimer);
    }
    this._mongoSaveTimer = setTimeout(() => {
      this._mongoSaveTimer = null;
      void this._persistToMongoNow();
    }, MONGO_SAVE_DEBOUNCE_MS);
    if (typeof this._mongoSaveTimer.unref === 'function') {
      this._mongoSaveTimer.unref();
    }
  }

  async flush() {
    if (this._mongoSaveTimer) {
      clearTimeout(this._mongoSaveTimer);
      this._mongoSaveTimer = null;
    }
    if (this.mode === 'mongodb' && this.mongoCollection) {
      await this._persistToMongoNow();
    }
  }

  async close() {
    await this.flush();
    if (this.mongoClient) {
      try {
        await this.mongoClient.close();
      } catch (err) {
        console.warn('⚠️ [Storage] Error closing MongoDB connection:', err.message);
      }
      this.mongoClient = null;
      this.mongoCollection = null;
      this.initialized = false;
    }
  }

  _syncAdminSeed(storeData) {
    if (!Array.isArray(storeData.users)) {
      storeData.users = [];
    }
    let dirty = false;

    const beforeCount = storeData.users.length;
    storeData.users = storeData.users.filter((u) => {
      if (!u || typeof u !== 'object') return false;
      if (u.passwordHash === LEGACY_DEFAULT_PASSWORD_HASH) return false;
      return true;
    });
    if (storeData.users.length !== beforeCount) {
      dirty = true;
      console.warn('🔒 [Security] Removed legacy default admin account (weak 123456 hash) from storage.');
    }

    const adminEmail = String(process.env.ADMIN_EMAIL || config.admin?.email || '').trim().toLowerCase();
    const adminPassword = String(process.env.ADMIN_PASSWORD || config.admin?.password || '');

    if (adminEmail || adminPassword) {
      if (!isValidEmail(adminEmail) || adminPassword.length < 10) {
        console.warn('⚠️ [Security] ADMIN_EMAIL must be valid and ADMIN_PASSWORD must be at least 10 characters; owner not seeded.');
      } else {
        const existingOwner = storeData.users.find((u) => u.role === 'owner' || u.email?.toLowerCase() === adminEmail);
        if (!existingOwner) {
          storeData.users.push({
            id: 'admin_1',
            name: 'Project Owner',
            email: adminEmail,
            passwordHash: bcrypt.hashSync(adminPassword, 10),
            role: 'owner',
            createdAt: new Date().toISOString()
          });
          dirty = true;
        }
      }
    } else if (storeData.users.length === 0) {
      console.warn('⚠️ [Security] No owner account configured. Set ADMIN_EMAIL and ADMIN_PASSWORD (>= 10 chars) to seed the owner.');
    }

    return dirty;
  }

  loadData() {
    try {
      if (fs.existsSync(DATA_FILE)) {
        const raw = fs.readFileSync(DATA_FILE, 'utf-8');
        const parsed = this._normalizeLoadedData(JSON.parse(raw));
        const dirty = this._syncAdminSeed(parsed);
        if (dirty) {
          this.saveData(parsed);
        }
        return parsed;
      }
    } catch (e) {
      console.warn('⚠️ Could not read store.json, initializing fresh store:', e.message);
    }
    const fresh = this._normalizeLoadedData(JSON.parse(JSON.stringify(defaultData)));
    this._syncAdminSeed(fresh);
    this.saveData(fresh);
    return fresh;
  }

  saveData(dataToSave = this.data) {
    if (this.mode === 'mongodb') {
      if (dataToSave && dataToSave !== this.data) {
        this.data = dataToSave;
      }
      this._scheduleMongoSave();
      return;
    }
    try {
      fs.writeFileSync(DATA_FILE, JSON.stringify(dataToSave, null, 2), 'utf-8');
    } catch (e) {
      console.error('❌ Failed to save store.json:', e.message);
    }
  }

  // --- Users ---
  getAllUsers() {
    return Array.isArray(this.data.users) ? this.data.users : [];
  }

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

  updateUser(id, patch = {}) {
    const user = this.data.users.find((u) => u.id === id);
    if (!user) return null;
    if (typeof patch.name === 'string' && patch.name.trim()) {
      user.name = patch.name.trim().slice(0, 80);
    }
    if (typeof patch.avatar === 'string' && patch.avatar.trim()) {
      user.avatar = patch.avatar.trim().slice(0, 500);
    }
    if (typeof patch.authProvider === 'string' && patch.authProvider.trim()) {
      user.authProvider = patch.authProvider.trim();
    }
    if (patch.role === 'owner' || patch.role === 'admin' || patch.role === 'member') {
      user.role = patch.role;
    }
    if (typeof patch.lastLoginAt === 'string' && patch.lastLoginAt.trim()) {
      user.lastLoginAt = patch.lastLoginAt.trim();
    }
    if (typeof patch.lastActiveAt === 'string' && patch.lastActiveAt.trim()) {
      user.lastActiveAt = patch.lastActiveAt.trim();
    }
    if (typeof patch.deviceId === 'string' && patch.deviceId.trim()) {
      user.deviceId = patch.deviceId.trim().slice(0, 64);
    }
    this.saveData();
    return user;
  }

  touchUserActivity(id, { login = false } = {}) {
    const user = this.data.users.find((u) => u.id === id);
    if (!user) return null;
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    let changed = false;

    if (login) {
      user.lastLoginAt = nowIso;
      user.lastActiveAt = nowIso;
      changed = true;
    } else {
      const prevMs = user.lastActiveAt ? Date.parse(user.lastActiveAt) : 0;
      if (!Number.isFinite(prevMs) || nowMs - prevMs >= 60000) {
        user.lastActiveAt = nowIso;
        changed = true;
      }
    }

    if (changed) {
      this.saveData();
    }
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

  updateDeviceMeta({ name } = {}) {
    if (typeof name === 'string' && name.trim()) {
      this.data.device.name = name.trim().slice(0, 60);
      this.saveData();
    }
    return {
      id: this.data.device.id,
      name: this.data.device.name
    };
  }

  clearEventLogs() {
    this.data.eventLogs = [];
    this.saveData();
    return [];
  }

  updateOutletMeta(outletId, { name, priority, isProtected, protectedFromAllOff, maxAmps, limitAmps }) {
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
    const rawProtected = isProtected !== undefined ? isProtected : protectedFromAllOff;
    if (rawProtected !== undefined) {
      const parsedProt = parseBooleanStrict(rawProtected);
      outlet.isProtected = parsedProt !== null ? parsedProt : Boolean(rawProtected);
    }
    const rawLimit = maxAmps !== undefined ? maxAmps : limitAmps;
    if (rawLimit !== undefined) {
      const numLimit = toFiniteNumber(rawLimit);
      if (numLimit !== null && numLimit > 0 && numLimit <= MAX_OUTLET_AMPS_LIMIT) {
        outlet.maxAmps = Number(numLimit.toFixed(2));
      }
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
    const rawDays = scheduleData.days !== undefined ? scheduleData.days : scheduleData.weekdays;
    const parsedDays = normalizeScheduleDays(rawDays);
    const nextSchedule = {
      enabled: Boolean(scheduleData.enabled),
      onTime: scheduleData.onTime,
      offTime: scheduleData.offTime,
      days: parsedDays.provided && parsedDays.valid
        ? parsedDays.days
        : (Array.isArray(sch?.days) ? [...sch.days] : [...ALL_WEEKDAYS])
    };
    if (!sch) {
      sch = { outletId, ...nextSchedule };
      this.data.device.schedules.push(sch);
    } else {
      Object.assign(sch, nextSchedule);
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
    dev.safety.isOverloadBlocked = isStripOverloadAlert || isLatchedAlert || hasUnackedStripOverload || dev.safety.totalAmps > TOTAL_MAX_AMPS_LIMIT;
    dev.safety.isContinuousWarning = dev.safety.totalAmps >= SAFE_CONTINUOUS_AMPS_LIMIT;
    dev.safety.isVoltageFault = lineVolts < 190.0 || lineVolts > 250.0;

    // 6. Schedules sync if included
    if (Array.isArray(payload.sch)) {
      payload.sch.forEach((item, idx) => {
        if (Array.isArray(item) && dev.schedules[idx]) {
          dev.schedules[idx].enabled = Boolean(item[0]);
          if (item[1]) dev.schedules[idx].onTime = item[1];
          if (item[2]) dev.schedules[idx].offTime = item[2];
          if (item[3] !== undefined) {
            const parsedDays = normalizeScheduleDays(item[3]);
            if (parsedDays.valid) dev.schedules[idx].days = parsedDays.days;
          }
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
      if ((dev.safety.totalAmps || 0) <= TOTAL_MAX_AMPS_LIMIT) {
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
