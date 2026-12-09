/**
 * Reactive Central State Store (zero DOM dependencies)
 */

function createInitialState() {
  let savedAccent = 'cobalt';
  try {
    const a = typeof localStorage !== 'undefined' ? localStorage.getItem('electronova_accent') : null;
    if (['cobalt', 'amber', 'cyan', 'emerald', 'coral', 'violet'].includes(a)) savedAccent = a;
  } catch (_) {}

  return {
    route: 'home',
    theme: 'dark',
    accent: savedAccent,
    transportType: 'backend',
    cloudStatus: 'connecting', // 'connecting' | 'connected' | 'disconnected'
    deviceId: 'EN_SIM1',
    deviceName: null,
    isOnline: false,
    connectionMode: 'offline', // 'ws' | 'mqtt' | 'offline'
    lastHeartbeatMs: 0,
    espTime: '--:--:--',
    ntpSynced: true,
    tariffEgp: 1.25,
    billingMode: 'egypt_tiers',
    chartRange: '30',
    notifications: { telegramEnabled: false, webhookEnabled: false, anyEnabled: false },
    user: null,
    token: null,
    authConfig: { googleEnabled: false, googleWebClientId: null, allowRegistration: true },
    adminUsers: null,
    adminUsersLoading: false,
    adminUsersError: null,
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
    assistants: {
      enabled: false,
      connected: false,
      directEnabled: true,
      host: null,
      username: null,
      linkedChannels: 0,
      direct: null
    },
    voiceStatus: {
      geminiConfigured: false,
      model: 'gemini-4-hydrogen',
      ttsModel: 'gemini-3.8-flash-lite-tts',
      circuitOpen: false,
      fallbackEngine: 'dual-language-nlp-v2'
    },
    outlets: [
      { id: 1, name: 'راوتر / جهاز أساسي', priority: 1, isProtected: true, maxAmps: 10.0, state: false, currentAmps: 0.0, currentWatts: 0, totalKwh: 0.0 },
      { id: 2, name: 'كمبيوتر / محطة عمل', priority: 2, isProtected: false, maxAmps: 10.0, state: false, currentAmps: 0.0, currentWatts: 0, totalKwh: 0.0 },
      { id: 3, name: 'إضاءة المعمل / طرفيات', priority: 3, isProtected: false, maxAmps: 10.0, state: false, currentAmps: 0.0, currentWatts: 0, totalKwh: 0.0 },
      { id: 4, name: 'مروحة المكتب', priority: 4, isProtected: false, maxAmps: 10.0, state: false, currentAmps: 0.0, currentWatts: 0, totalKwh: 0.0 }
    ],
    schedules: [
      { outletId: 1, enabled: false, onTime: '08:00', offTime: '23:00', days: [0, 1, 2, 3, 4, 5, 6] },
      { outletId: 2, enabled: false, onTime: '08:00', offTime: '23:00', days: [0, 1, 2, 3, 4, 5, 6] },
      { outletId: 3, enabled: false, onTime: '08:00', offTime: '23:00', days: [0, 1, 2, 3, 4, 5, 6] },
      { outletId: 4, enabled: false, onTime: '08:00', offTime: '23:00', days: [0, 1, 2, 3, 4, 5, 6] }
    ],
    safety: {
      temperatureC: 25.0,
      volts: 220.0,
      totalAmps: 0.0,
      totalWatts: 0,
      totalKwh: 0.0,
      costEgp: 0.0,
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
      alert: 'OK',
      thresholds: null
    },
    analytics: null,
    timers: {},        // { [outletId]: remainingSec }
    pendingUntil: {},  // { [outletId]: timestampMs }
    pendingState: {},  // { [outletId]: boolean }
    history: [],       // [{ timestamp, watts }] max 30
    logs: [],          // [{ id, text, subtext, category, level, time, ts, userName, source, count }] max 100
    unreadLogs: 0,
    activityFilter: 'all', // 'all' | 'cmd' | 'alert' | 'sys'
    activityDrawerOpen: false,
    scenes: [
      { id: 'lab', name: 'وضع المعمل', desc: 'يشغّل المخرجين 2 و3 ويفصل 4', icon: 'fa-flask', builtIn: true, states: { 2: true, 3: true, 4: false } },
      { id: 'away', name: 'وضع الخروج', desc: 'يفصل كل المخارج عدا P1', icon: 'fa-right-from-bracket', builtIn: true, states: { 1: true, 2: false, 3: false, 4: false } }
    ],
    assistantBar: {
      busy: false,
      listening: false,
      recordingAudio: false,
      speaking: false,
      voiceReplyEnabled: true,
      lang: 'ar-EG',
      interactionId: null,
      statusText: 'جاهز',
      statusMode: 'idle' // 'idle' | 'working' | 'listening' | 'speaking' | 'ok' | 'bad'
    }
  };
}

class Store {
  constructor() {
    this.state = createInitialState();
    this.listeners = new Set();
  }

  getState() {
    return this.state;
  }

  setState(updater) {
    const next = typeof updater === 'function' ? updater(this.state) : { ...this.state, ...updater };
    this.state = next;
    this.listeners.forEach((fn) => fn(this.state));
  }

  patch(partial) {
    this.setState((prev) => ({ ...prev, ...partial }));
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
}

export const store = new Store();
export { createInitialState };
