/**
 * Application Controller (wires Store <-> Transport <-> Safety <-> Smart Assistant Hub)
 * Zero direct DOM manipulation inside this module.
 */

import { store, createInitialState } from './store.js';
import { parseTelemetry, buildCommand } from './protocol.js';
import { evaluateCommandSafety, isDeviceReady, isContinuousWarning } from './safety.js';
import { parseCommand } from '../voice/parser.js';
import { createVoiceEngine, isSpeechSupported } from '../voice/engine.js';
import { createVoiceRouter } from '../voice/router.js';
import { playSpokenReply, stopSpeaking, isSpeaking, unlockAudioPlayback } from '../voice/speechOut.js';
import { createLiveVoiceClient } from '../voice/liveClient.js';
import { loadConfig, saveConfig, resetConfig } from '../config.js';
import { STRINGS, SETTINGS_STRINGS } from '../strings.js';
import { playSafetyAlertBeep } from '../voice/beep.js';

function cairoTimeNow() {
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Cairo',
      hourCycle: 'h23',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    }).format(new Date());
  } catch (_) {
    return new Date().toTimeString().slice(0, 8);
  }
}

const SOURCE_LABELS = {
  web: 'موقع',
  api_backend: 'موقع',
  manual_unlock: 'موقع',
  ai_voice: 'صوت',
  gemini_live: 'صوت',
  voice_fast: 'صوت',
  voice: 'صوت',
  alexa_direct: 'Alexa',
  alexa_custom: 'Alexa',
  smartnest_voice: 'Alexa',
  google_direct: 'Google',
  safety_engine: 'الحماية',
  heartbeat_watchdog: 'الحماية',
  esp32_ws: 'ESP32',
  esp32_lwt: 'ESP32',
  esp32: 'ESP32',
  system: 'النظام'
};

const ACK_TRIP_KEY = 'electronova_acked_trip_id';
const UI_PREFS_KEY = 'electronova_ui_prefs';
const DEFAULT_UI_PREFS = {
  homeName: SETTINGS_STRINGS.defaultHomeName,
  homeDesc: SETTINGS_STRINGS.defaultHomeDesc,
  confirmMasterOff: true,
  confirmSingleOff: false,
  autoReconnect: true
};

function loadUiPrefs() {
  try {
    if (typeof localStorage === 'undefined') return { ...DEFAULT_UI_PREFS };
    const raw = localStorage.getItem(UI_PREFS_KEY);
    if (!raw) return { ...DEFAULT_UI_PREFS };
    const parsed = JSON.parse(raw);
    return {
      homeName: String(parsed?.homeName || DEFAULT_UI_PREFS.homeName).trim().slice(0, 48) || DEFAULT_UI_PREFS.homeName,
      homeDesc: String(parsed?.homeDesc || DEFAULT_UI_PREFS.homeDesc).trim().slice(0, 80) || DEFAULT_UI_PREFS.homeDesc,
      confirmMasterOff: parsed?.confirmMasterOff !== false,
      confirmSingleOff: Boolean(parsed?.confirmSingleOff),
      autoReconnect: parsed?.autoReconnect !== false
    };
  } catch (_) {
    return { ...DEFAULT_UI_PREFS };
  }
}

function saveUiPrefs(prefs) {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(UI_PREFS_KEY, JSON.stringify(prefs));
    }
  } catch (_) {}
}

function getLocalAckTripId() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(ACK_TRIP_KEY) : null;
  } catch (_) {
    return null;
  }
}

function setLocalAckTripId(id) {
  try {
    if (typeof localStorage !== 'undefined' && id) {
      localStorage.setItem(ACK_TRIP_KEY, String(id));
    }
  } catch (_) {}
}

function isTripAcked(trip) {
  if (!trip) return true;
  return Boolean(trip.acknowledged || (trip.id && getLocalAckTripId() === trip.id));
}

export function createController({ createTransport, onToast, onShake, onAuthRequired }) {
  let config = loadConfig();
  let uiPrefs = loadUiPrefs();
  let confirmHandler = null;
  let lastAutoReconnectMs = 0;
  let transport = null;
  let watchdogTimer = null;
  let clockTimer = null;
  let pendingSyncTimer = null;
  let isSyncPending = false;
  const timerIntervals = new Map();

  function inferCategory(level, explicitCategory) {
    if (explicitCategory === 'cmd' || explicitCategory === 'alert' || explicitCategory === 'sys') return explicitCategory;
    if (explicitCategory === 'info' || explicitCategory === 'error') return 'sys';
    if (level === 'bad' || level === 'alert') return 'alert';
    if (level === 'cmd') return 'cmd';
    return 'sys';
  }

  function addLog(text, optsOrLevel = 'info', legacyTime = null) {
    const opts = typeof optsOrLevel === 'object' && optsOrLevel !== null
      ? optsOrLevel
      : { level: optsOrLevel, time: legacyTime };
    const level = opts.level || 'info';
    const category = inferCategory(level, opts.category);
    const ts = Number(opts.ts) || Date.now();
    const time = opts.time || cairoTimeNow();
    const sourceKey = opts.source || 'web';
    const source = SOURCE_LABELS[sourceKey] || sourceKey;
    const userName = opts.userName !== undefined
      ? opts.userName
      : (['web', 'api_backend', 'manual_unlock', 'voice', 'ai_voice', 'gemini_live', 'voice_fast'].includes(sourceKey)
          ? (store.getState().user?.name || null)
          : null);
    const countAsUnread = opts.countAsUnread !== false;
    const serverId = opts.serverId || null;

    const entry = {
      id: `log_${ts}_${Math.random().toString(36).slice(2, 6)}`,
      serverId,
      text: String(text),
      category,
      level,
      time,
      ts,
      userName,
      source,
      count: 1
    };

    store.setState((prev) => {
      if (serverId && prev.logs.some((l) => l.serverId === serverId)) {
        return prev;
      }
      const nextLogs = [...prev.logs];
      const last = nextLogs[nextLogs.length - 1];
      if (
        !serverId &&
        last &&
        last.text === entry.text &&
        last.category === entry.category &&
        last.source === entry.source &&
        (last.userName || null) === (entry.userName || null)
      ) {
        nextLogs[nextLogs.length - 1] = {
          ...last,
          count: (last.count || 1) + 1,
          ts,
          time
        };
      } else {
        nextLogs.push(entry);
        if (nextLogs.length > 100) nextLogs.splice(0, nextLogs.length - 100);
      }

      const nextUnread = countAsUnread && !prev.activityDrawerOpen
        ? Math.min(99, (prev.unreadLogs || 0) + 1)
        : prev.unreadLogs;
      return { ...prev, logs: nextLogs, unreadLogs: nextUnread };
    });
  }

  function applyTheme(theme) {
    const clean = theme === 'light' ? 'light' : 'dark';
    config.theme = clean;
    saveConfig(config);
    document.documentElement.setAttribute('data-theme', clean);
    document.documentElement.style.colorScheme = clean;
    const metaTheme = document.getElementById('metaThemeColor');
    if (metaTheme) metaTheme.content = clean === 'light' ? '#F2F5FA' : '#080A0F';
    store.patch({ theme: clean });
  }

  function toggleTheme() {
    applyTheme(store.getState().theme === 'dark' ? 'light' : 'dark');
  }

  function formatServerLog(evt) {
    const d = evt.details || {};
    const map = {
      outlet_on: [`تشغيل مخرج ${d.outletId || ''}`, 'cmd', 'cmd'],
      outlet_off: [`فصل مخرج ${d.outletId || ''}`, 'cmd', 'cmd'],
      master_on: ['تشغيل جميع المخارج', 'cmd', 'cmd'],
      master_off: ['فصل جميع المخارج', 'cmd', 'cmd'],
      schedule_update: [`تحديث جدول مخرج ${d.outletId || ''}`, 'cmd', 'cmd'],
      schedule_on: [`تشغيل مجدول لمخرج ${d.outletId || ''}`, 'ok', 'cmd'],
      schedule_off: [`فصل مجدول لمخرج ${d.outletId || ''}`, 'info', 'cmd'],
      timer_set: [`ضبط مؤقت لمخرج ${d.outletId || ''} (${d.delaySec || ''}ث)`, 'cmd', 'cmd'],
      reset_energy: ['تصفير عداد الطاقة', 'cmd', 'cmd'],
      device_switched: [`تحويل الجهاز إلى ${d.deviceId || ''}`, 'info', 'info'],
      outlet_meta_updated: [`تحديث اسم/حماية مخرج ${d.outletId || ''}`, 'info', 'cmd'],
      protection_trip: [d.reasonText || `فصل حماية كهربائية (${d.level || ''})`, 'alert', 'alert'],
      trip_acknowledged: ['تم الاطلاع على إنذار الحماية', 'ok', 'alert'],
      overheat_shutdown: [`إيقاف طوارئ للحرارة (${d.temperature || ''}°C)`, 'alert', 'alert'],
      overheat_lock_released: [`تبريد وفك قفل الحرارة (${d.temperature || ''}°C)`, 'ok', 'alert'],
      sensor_fault_shutdown: ['فصل طوارئ: عطل حساس الحرارة/التيار', 'alert', 'alert'],
      outlet_overcurrent_trip: [`فصل مخرج ${d.outletId || ''} (> ${d.limit || 7} A): ${d.amps || ''} A`, 'alert', 'alert'],
      load_shedding: [`تخفيف حمل تلقائي: فصل مخرج ${d.outletId || ''}`, 'alert', 'alert'],
      safety_unlocked: ['فك قفل الأمان يدوياً', 'ok', 'alert'],
      sequential_restore_complete: ['اكتمال التشغيل المتسلسل للمخارج', 'ok', 'cmd'],
      voice_command_blocked: [`رفض أمر مساعد صوتي: ${d.reason || ''}`, 'info', 'info'],
      online: ['ESP32 متصل أونلاين', 'ok', 'info'],
      offline: [
        d.reason === 'heartbeat_timeout'
          ? 'انقطع اتصال ESP32 (انتهاء مهلة النبض Timeout)'
          : d.reason
            ? `انقطع اتصال ESP32 (${d.reason})`
            : 'ESP32 انقطع عن الاتصال',
        'info',
        'info'
      ]
    };
    return map[evt.action] || [`${evt.action}`, 'info', 'info'];
  }

  function formatHistoryTime(isoOrMs) {
    try {
      const d = typeof isoOrMs === 'number' ? new Date(isoOrMs) : new Date(isoOrMs);
      if (!Number.isFinite(d.getTime()) || d.getTime() < 1700000000000) {
        return cairoTimeNow();
      }
      return new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Africa/Cairo',
        hourCycle: 'h23',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
      }).format(d);
    } catch (_) {
      return cairoTimeNow();
    }
  }

  function hydrateServerEvents(events = [], { countTripUnread = false, activeTrip = null } = {}) {
    if (!Array.isArray(events) || events.length === 0) return;
    const recent = [...events].slice(0, 35).reverse();
    recent.forEach((evt) => {
      const [txt, lvl, cat] = formatServerLog(evt);
      const sid = evt.details?.id || evt.id;
      addLog(txt, {
        level: lvl,
        category: cat,
        time: formatHistoryTime(evt.timestamp),
        ts: evt.timestamp ? Date.parse(evt.timestamp) : Date.now(),
        source: evt.source || 'api_backend',
        userName: evt.userName || null,
        serverId: sid,
        countAsUnread: false
      });
    });

    if (countTripUnread && activeTrip && !isTripAcked(activeTrip)) {
      store.setState((prev) => ({
        ...prev,
        unreadLogs: (!prev.activityDrawerOpen && (prev.unreadLogs || 0) === 0) ? 1 : prev.unreadLogs
      }));
    }
  }

  async function loadBackendBootstrap() {
    if (!transport?.isBackend) return;
    const tok = transport.getToken();
    store.patch({ token: tok });

    try {
      const [histRes, liveRes, asstRes, voiceRes] = await Promise.all([
        transport.fetchHistory().catch(() => null),
        transport.fetchLive().catch(() => null),
        transport.fetchAssistantsStatus().catch(() => null),
        transport.fetchVoiceStatus().catch(() => null)
      ]);
      if (histRes && Array.isArray(histRes.history) && histRes.history.length > 0) {
        const points = histRes.history.slice(-500).map((h) => ({
          ts: h.timestamp ? Date.parse(h.timestamp) : Date.now(),
          label: formatHistoryTime(h.timestamp),
          watts: Math.round(h.totalWatts || 0),
          amps: Number(h.totalAmps || 0)
        }));
        store.patch({ history: points });
      }
      if (liveRes?.device) {
        handleTelemetryPayload(liveRes.device, true);
      }
      if (asstRes?.assistants) {
        store.patch({ assistants: asstRes.assistants });
      }
      if (voiceRes?.voice) {
        store.patch({ voiceStatus: voiceRes.voice });
      }
    } catch (_) {}

    if (tok) {
      // Optimistically restore cached user profile so brief dev server restarts never flash Guest
      try {
        const cachedUserRaw = localStorage.getItem('electronova_user');
        if (cachedUserRaw && !store.getState().user) {
          const cachedUser = JSON.parse(cachedUserRaw);
          if (cachedUser && cachedUser.email) {
            store.patch({ user: cachedUser, token: tok });
          }
        }
      } catch (_) {}

      try {
        const me = await transport.getMe();
        store.patch({ user: me.user, token: tok });
        try { localStorage.setItem('electronova_user', JSON.stringify(me.user)); } catch (_) {}
        addLog(`تسجيل دخول: ${me.user.name}`, {
          level: 'ok',
          category: 'info',
          source: 'system',
          userName: me.user.name,
          countAsUnread: false
        });
        loadBackendLogsAndAnalytics();
        if (store.getState().route === 'users' && isCurrentUserAdmin(me.user)) {
          refreshAdminUsers({ silent: true });
        }
      } catch (err) {
        // ONLY clear session on an actual HTTP 401; preserve token on transient network/5xx server restarts
        if (err?.status === 401) {
          transport.setToken(null);
          try { localStorage.removeItem('electronova_user'); } catch (_) {}
          store.patch({ user: null, token: null });
        }
      }
    }
  }

  async function loadBackendLogsAndAnalytics() {
    if (!transport?.isBackend || !transport.getToken()) return;
    try {
      const [logsRes, analyticsRes] = await Promise.all([
        transport.fetchLogs().catch(() => null),
        transport.fetchAnalytics().catch(() => null)
      ]);
      if (logsRes && Array.isArray(logsRes.logs) && logsRes.logs.length > 0) {
        hydrateServerEvents(logsRes.logs, {
          countTripUnread: true,
          activeTrip: store.getState().safety?.activeTrip
        });
      }
      if (analyticsRes?.data) {
        store.patch({ analytics: analyticsRes.data });
      }
    } catch (_) {}
  }

  function handleTelemetryPayload(raw, retained = false, { skipLivePush = false, syncLiveOnly = false } = {}) {
    const prev = store.getState();
    const normalizedRaw = (raw && typeof raw === 'object' && !raw.diagnostics && (raw.fw || raw.firmware || raw.fwVersion || raw.wifiRssi !== undefined))
      ? {
          ...raw,
          ...(raw.firmwareVersion ? {} : { firmwareVersion: raw.firmware || raw.fw || raw.fwVersion }),
          ...(raw.rssi !== undefined ? {} : (raw.wifiRssi !== undefined ? { rssi: raw.wifiRssi } : {}))
        }
      : raw;
    const parsed = parseTelemetry(normalizedRaw, prev, { retained });
    if (!parsed) return;

    const { recentSafetyLogs, ...parsedState } = parsed;
    if (parsedState.safety?.activeTrip && isTripAcked(parsedState.safety.activeTrip)) {
      parsedState.safety.activeTrip = { ...parsedState.safety.activeTrip, acknowledged: true };
    }

    const prevTripId = prev.safety?.activeTrip?.id || null;
    const nextTrip = parsedState.safety?.activeTrip || null;

    const wasOverheat = prev.safety.isOverheatLocked;
    const isOverheat = parsedState.safety.isOverheatLocked;
    const wasOverload = prev.safety.isOverloadBlocked;
    const isOverload = parsedState.safety.isOverloadBlocked;
    const wasSensorFault = prev.safety.isSensorFault;
    const isSensorFault = parsedState.safety.isSensorFault;
    const wasLatched = prev.safety.isOvercurrentLatched;
    const isLatched = parsedState.safety.isOvercurrentLatched;

    const shouldSkipHistory = retained && prev.history.length > 0;
    const nextHistory = shouldSkipHistory
      ? prev.history
      : [
          ...prev.history.slice(-499),
          {
            ts: Date.now(),
            label: parsedState.espTime && parsedState.espTime !== '--:--:--' ? parsedState.espTime : cairoTimeNow(),
            watts: parsedState.safety.totalWatts,
            amps: parsedState.safety.totalAmps
          }
        ];

    store.setState((curr) => ({
      ...curr,
      ...parsedState,
      history: nextHistory
    }));

    if (Array.isArray(recentSafetyLogs) && recentSafetyLogs.length > 0) {
      hydrateServerEvents(recentSafetyLogs, { countTripUnread: true, activeTrip: nextTrip });
    }

    if (nextTrip && nextTrip.id !== prevTripId && !isTripAcked(nextTrip)) {
      const safeTs = Number(nextTrip.ts) >= 1700000000000 ? Number(nextTrip.ts) : Date.now();
      addLog(nextTrip.reasonText || 'فصل حماية كهربائية', {
        level: 'alert',
        category: 'alert',
        source: 'safety_engine',
        serverId: nextTrip.id,
        time: formatHistoryTime(safeTs),
        ts: safeTs,
        countAsUnread: true
      });
      if (!retained) {
        playSafetyAlertBeep(Boolean(config.voiceBeeps));
      }
    }

    if (isSyncPending && !retained && parsedState.isOnline) {
      isSyncPending = false;
      clearTimeout(pendingSyncTimer);
      onToast?.('تمت المزامنة بنجاح', 'ok', 4000);
    }

    if (!wasSensorFault && isSensorFault && (!nextTrip || nextTrip.level !== 'sensor_fault')) {
      addLog(STRINGS.sensorFaultBanner, { level: 'alert', category: 'alert', source: 'safety_engine' });
      playSafetyAlertBeep(Boolean(config.voiceBeeps));
    }
    if (!wasLatched && isLatched && (!nextTrip || nextTrip.level !== 'overcurrent_latched')) {
      addLog(STRINGS.latchedBanner, { level: 'alert', category: 'alert', source: 'safety_engine' });
      playSafetyAlertBeep(Boolean(config.voiceBeeps));
    }
    if (!wasOverheat && isOverheat && (!nextTrip || nextTrip.level !== 'overheat')) {
      addLog(STRINGS.overheatBanner, { level: 'alert', category: 'alert', source: 'safety_engine' });
      playSafetyAlertBeep(Boolean(config.voiceBeeps));
    } else if (wasOverheat && !isOverheat) {
      addLog('انخفضت الحرارة (< 60°C) وتم فك قفل الأمان', { level: 'ok', category: 'alert', source: 'safety_engine' });
    }

    if (!wasOverload && isOverload && !isLatched && !nextTrip) {
      addLog(STRINGS.overloadBanner(parsedState.safety.alert), { level: 'alert', category: 'alert', source: 'safety_engine' });
      playSafetyAlertBeep(Boolean(config.voiceBeeps));
    }

    if (syncLiveOnly) {
      maybePushLiveStateUpdate({ syncOnly: true });
    } else if (!skipLivePush) {
      const isNewUrgentSafety = !retained && Boolean(
        (nextTrip && nextTrip.id !== prevTripId && !isTripAcked(nextTrip)) ||
        (!wasSensorFault && isSensorFault) ||
        (!wasLatched && isLatched) ||
        (!wasOverheat && isOverheat) ||
        (!wasOverload && isOverload)
      );
      maybePushLiveStateUpdate({ urgent: isNewUrgentSafety, trip: nextTrip });
    }
  }

  function handleTransportMessage({ kind, data, deviceState, text, retained }) {
    if (kind === 'lwt') {
      const statusText = String(text || '').trim().toLowerCase();
      if (statusText === 'offline') {
        store.patch({ isOnline: false, connectionMode: 'offline' });
        addLog('انقطاع اتصال المشترك (LWT Offline)', { level: 'info', category: 'info', source: 'esp32_lwt' });
        maybePushLiveStateUpdate({ urgent: false });
      } else if (statusText === 'online' && !retained) {
        store.patch({ isOnline: true, lastHeartbeatMs: Date.now() });
        addLog('المشترك متصل أونلاين (LWT Online)', { level: 'ok', category: 'info', source: 'esp32_lwt' });
        maybePushLiveStateUpdate({ urgent: false });
      }
      return;
    }

    if (kind === 'protection_trip' && data) {
      if (deviceState) {
        handleTelemetryPayload(deviceState, false, { skipLivePush: true });
      }
      const trip = isTripAcked(data) ? { ...data, acknowledged: true } : data;
      store.setState((curr) => ({
        ...curr,
        safety: {
          ...curr.safety,
          activeTrip: trip,
          lastTripReason: trip.reasonText || curr.safety.lastTripReason
        }
      }));
      maybePushLiveStateUpdate({ urgent: !isTripAcked(trip), trip });
      const safeTs = Number(trip.ts) >= 1700000000000 ? Number(trip.ts) : Date.now();
      addLog(trip.reasonText || 'فصل حماية كهربائية', {
        level: 'alert',
        category: 'alert',
        source: 'safety_engine',
        serverId: trip.id,
        time: formatHistoryTime(safeTs),
        ts: safeTs,
        countAsUnread: true
      });
      if (!isTripAcked(trip)) {
        playSafetyAlertBeep(Boolean(config.voiceBeeps));
      }
      return;
    }

    if (kind === 'telemetry' && data) {
      handleTelemetryPayload(data, retained);
    }
  }

  function connectTransport() {
    if (transport) {
      transport.disconnect();
      transport = null;
    }

    const baseState = createInitialState();
    store.patch({
      theme: config.theme,
      transportType: config.transport,
      deviceId: config.deviceId,
      cloudStatus: 'connecting',
      isOnline: false,
      connectionMode: 'offline',
      lastHeartbeatMs: 0,
      history: config.transport === 'backend' ? store.getState().history : [],
      outlets: baseState.outlets,
      safety: baseState.safety
    });

    const nextTransport = createTransport(config, {
      onStatus(status) {
        if (transport !== nextTransport) return;
        store.patch({ cloudStatus: status });
        if (status === 'connected') {
          addLog(`اتصال السحابة نشط (${config.transport})`, { level: 'ok', category: 'info', source: 'system', countAsUnread: false });
          Promise.resolve(transport.publish(buildCommand({ type: 'sync' }))).catch(() => {});
        } else if (status === 'disconnected') {
          addLog(`انقطع الاتصال بالسحابة (${config.transport})`, { level: 'info', category: 'info', source: 'system' });
        }
      },
      onMessage(msg) {
        if (transport !== nextTransport) return;
        handleTransportMessage(msg);
      },
      onAuthRequired() {
        if (transport !== nextTransport) return;
        try { localStorage.removeItem('electronova_user'); } catch (_) {}
        store.patch({ user: null, token: null });
        onAuthRequired?.(STRINGS.authRequired);
      }
    });
    transport = nextTransport;

    transport.connect();
    loadBackendBootstrap();
  }

  function ensureAuthIfBackend() {
    if (transport?.isBackend && !transport.getToken()) {
      onAuthRequired?.(STRINGS.authRequired);
      return false;
    }
    return true;
  }

  function applyOptimisticOutlet(id, targetState) {
    const exp = Date.now() + 2500;
    store.setState((prev) => ({
      ...prev,
      pendingUntil: { ...prev.pendingUntil, [id]: exp },
      pendingState: { ...prev.pendingState, [id]: Boolean(targetState) }
    }));
    setTimeout(() => {
      const p = store.getState().pendingUntil?.[id];
      if (p && Date.now() >= p) clearPending([id]);
    }, 2600);
  }

  function applyOptimisticAll(targetState) {
    const exp = Date.now() + 2500;
    const pendingUntil = {};
    const pendingState = {};
    [1, 2, 3, 4].forEach((id) => {
      pendingUntil[id] = exp;
      pendingState[id] = Boolean(targetState);
    });
    store.setState((prev) => ({
      ...prev,
      pendingUntil,
      pendingState
    }));
    setTimeout(() => {
      clearPending([1, 2, 3, 4]);
    }, 2600);
  }

  function clearPending(ids) {
    store.setState((prev) => {
      const nextUntil = { ...prev.pendingUntil };
      const nextState = { ...prev.pendingState };
      ids.forEach((id) => {
        delete nextUntil[id];
        delete nextState[id];
      });
      return { ...prev, pendingUntil: nextUntil, pendingState: nextState };
    });
  }

  function requireOnlineDevice(shakeTarget = null) {
    const st = store.getState();
    if (!isDeviceReady(st)) {
      const reason = st.cloudStatus !== 'connected'
        ? 'السحابة غير متصلة — لا يمكن التحكم حالياً.'
        : 'المشترك غير متصل بـ ESP32 حقيقي.';
      if (shakeTarget) onShake?.(shakeTarget);
      addLog(`لم يُرسل — الجهاز غير متصل`, { level: 'info', category: 'sys', source: 'web' });
      return { ok: false, reason };
    }
    return { ok: true };
  }

  async function setOutlet(id, targetState, { shakeTarget = null, skipConfirm = false } = {}) {
    const st = store.getState();
    if (!isDeviceReady(st)) {
      onShake?.(shakeTarget || `outlet-${id}`);
      addLog(`لم يُرسل — الجهاز غير متصل (مخرج ${id})`, { level: 'info', category: 'sys', source: 'web' });
      return { ok: false, blocked: true, offline: true, reason: 'الجهاز غير متصل' };
    }
    if (!ensureAuthIfBackend()) return { ok: false, auth: true };

    const safetyCheck = evaluateCommandSafety(st.safety, Boolean(targetState), st);
    if (!safetyCheck.allowed) {
      onShake?.(shakeTarget || `outlet-${id}`);
      addLog(`محظور بأمان (مخرج ${id}): ${safetyCheck.reason}`, { level: 'alert', category: 'alert', source: 'safety_engine' });
      return { ok: false, blocked: true, offline: safetyCheck.offline, reason: safetyCheck.reason };
    }

    const curOutlet = st.outlets.find((o) => o.id === id);
    if (!targetState && !skipConfirm && curOutlet?.state && uiPrefs.confirmSingleOff && typeof confirmHandler === 'function') {
      const outletLabel = curOutlet.name || `مخرج ${id}`;
      confirmHandler({
        heading: `تأكيد إيقاف ${outletLabel}`,
        message: `هل أنت متأكد من فصل الكهرباء عن ${outletLabel} الآن؟`,
        confirmText: 'نعم، أوقف المخرج',
        onConfirm: () => setOutlet(id, false, { shakeTarget, skipConfirm: true })
      });
      return { ok: false, pendingConfirm: true };
    }

    const prevStates = new Map(st.outlets.map((o) => [o.id, o.state]));
    applyOptimisticOutlet(id, targetState);
    try {
      await transport.publish(buildCommand({ type: 'outlet', id, state: targetState }));
      addLog(`${targetState ? 'تشغيل' : 'فصل'} مخرج ${id}`, {
        level: 'cmd',
        category: 'cmd',
        source: 'web'
      });
      return { ok: true };
    } catch (err) {
      clearPending([id]);
      store.setState((prev) => ({
        ...prev,
        outlets: prev.outlets.map((o) => (o.id === id ? { ...o, state: prevStates.get(id) } : o))
      }));
      addLog(`فشل تبديل مخرج ${id}: ${err.message}`, { level: 'error', category: 'error', source: 'web' });
      return { ok: false, error: err.message };
    }
  }

  async function setAll(targetState, { shakeTarget = 'master-on' } = {}) {
    const st = store.getState();
    if (!isDeviceReady(st)) {
      onShake?.(targetState ? shakeTarget : 'master-off');
      addLog(`لم يُرسل — الجهاز غير متصل (${targetState ? 'تشغيل الكل' : 'فصل الكل'})`, { level: 'info', category: 'sys', source: 'web' });
      return { ok: false, blocked: true, offline: true, reason: 'الجهاز غير متصل' };
    }
    if (!ensureAuthIfBackend()) return { ok: false, auth: true };

    const safetyCheck = evaluateCommandSafety(st.safety, Boolean(targetState), st);
    if (!safetyCheck.allowed) {
      onShake?.(targetState ? shakeTarget : 'master-off');
      addLog(`محظور بأمان (الكل): ${safetyCheck.reason}`, { level: 'alert', category: 'alert', source: 'safety_engine' });
      return { ok: false, blocked: true, offline: safetyCheck.offline, reason: safetyCheck.reason };
    }

    const prevOutlets = st.outlets;
    applyOptimisticAll(targetState);
    try {
      await transport.publish(buildCommand({ type: 'all', state: targetState }));
      addLog(targetState ? 'تشغيل جميع المخارج' : 'فصل جميع المخارج', {
        level: 'cmd',
        category: 'cmd',
        source: 'web'
      });
      return { ok: true };
    } catch (err) {
      clearPending([1, 2, 3, 4]);
      store.patch({ outlets: prevOutlets });
      addLog(`فشل أمر الكل: ${err.message}`, { level: 'error', category: 'error', source: 'web' });
      return { ok: false, error: err.message };
    }
  }

  async function updateDeviceName(name) {
    const clean = String(name || '').trim().slice(0, 60);
    if (!clean) return false;
    try { localStorage.setItem('electronova_device_name', clean); } catch (_) {}
    store.patch({ deviceName: clean });
    if (transport?.isBackend && transport.getToken()) {
      try {
        const res = await transport.updateDeviceMeta({ name: clean });
        if (res?.device?.name) {
          store.patch({ deviceName: res.device.name });
          try { localStorage.setItem('electronova_device_name', res.device.name); } catch (_) {}
        }
        return true;
      } catch (err) {
        onToast?.(err.message || 'تعذر حفظ اسم المشترك في السيرفر', 'warn');
        return false;
      }
    }
    return true;
  }

  async function updateOutletMeta(id, meta) {
    if (transport?.isBackend) {
      if (!ensureAuthIfBackend()) return false;
      try {
        const res = await transport.updateOutletMeta(id, meta);
        if (res?.outlet) {
          store.setState((prev) => ({
            ...prev,
            outlets: prev.outlets.map((o) => (o.id === id ? { ...o, ...res.outlet } : o))
          }));
          maybePushLiveStateUpdate({ urgent: false });
        }
        addLog(`تحديث إعدادات مخرج ${id}`, { level: 'cmd', category: 'cmd', source: 'web' });
        return true;
      } catch (err) {
        onToast?.(err.message, 'bad');
        return false;
      }
    }
    store.setState((prev) => ({
      ...prev,
      outlets: prev.outlets.map((o) => (o.id === id ? { ...o, ...meta } : o))
    }));
    onToast?.(`تم تحديث بيانات مخرج ${id} محلياً`, 'ok');
    return true;
  }

  async function setSchedule(id, enabled, onTime, offTime) {
    if (!requireOnlineDevice(`outlet-${id}`).ok) return false;
    if (!ensureAuthIfBackend()) return false;
    try {
      await transport.publish(buildCommand({ type: 'schedule', id, enabled, onTime, offTime }));
      store.setState((prev) => ({
        ...prev,
        schedules: prev.schedules.map((s) =>
          s.outletId === id ? { ...s, enabled: Boolean(enabled), onTime, offTime } : s
        )
      }));
      addLog(`حفظ جدول مخرج ${id} (${onTime}–${offTime})`, { level: 'cmd', category: 'cmd', source: 'web' });
      return true;
    } catch (err) {
      addLog(`فشل حفظ الجدول: ${err.message}`, { level: 'error', category: 'error', source: 'web' });
      return false;
    }
  }

  async function setTimer(id, delaySec) {
    const st = store.getState();
    const outlet = st.outlets.find((o) => o.id === id);
    const targetState = outlet ? !outlet.state : false;

    const safetyCheck = evaluateCommandSafety(st.safety, targetState, st);
    if (!safetyCheck.allowed) {
      onShake?.(`outlet-${id}`);
      if (safetyCheck.offline) {
        addLog(`لم يُرسل — الجهاز غير متصل (مؤقت مخرج ${id})`, { level: 'info', category: 'sys', source: 'web' });
      } else {
        addLog(`محظور (مؤقت مخرج ${id}): ${safetyCheck.reason}`, { level: 'alert', category: 'alert', source: 'safety_engine' });
      }
      return false;
    }

    if (!ensureAuthIfBackend()) return false;

    const sec = parseInt(delaySec, 10);
    try {
      await transport.publish(buildCommand({ type: 'timer', id, state: targetState, delaySec: sec }));

      if (timerIntervals.has(id)) {
        clearInterval(timerIntervals.get(id));
      }
      let remaining = sec;
      store.setState((prev) => ({ ...prev, timers: { ...prev.timers, [id]: remaining } }));

      const iv = setInterval(() => {
        remaining -= 1;
        if (remaining <= 0) {
          clearInterval(iv);
          timerIntervals.delete(id);
          store.setState((prev) => {
            const nextTimers = { ...prev.timers };
            delete nextTimers[id];
            return { ...prev, timers: nextTimers };
          });
        } else {
          store.setState((prev) => ({ ...prev, timers: { ...prev.timers, [id]: remaining } }));
        }
      }, 1000);
      timerIntervals.set(id, iv);

      addLog(`ضبط مؤقت لمخرج ${id} (${sec} ثانية)`, { level: 'cmd', category: 'cmd', source: 'web' });
      return true;
    } catch (err) {
      addLog(`فشل ضبط المؤقت: ${err.message}`, { level: 'error', category: 'error', source: 'web' });
      return false;
    }
  }

  async function resetEnergy() {
    if (!requireOnlineDevice().ok) return false;
    if (!ensureAuthIfBackend()) return false;
    try {
      await transport.publish(buildCommand({ type: 'resetEnergy' }));
      addLog('تصفير عداد الطاقة التراكمية', { level: 'cmd', category: 'cmd', source: 'web' });
      return true;
    } catch (err) {
      addLog(`تعذر تصفير الطاقة: ${err.message}`, { level: 'error', category: 'error', source: 'web' });
      return false;
    }
  }

  async function requestSync({ silent = false } = {}) {
    if (!transport) return;
    if (transport.isBackend && !transport.getToken()) {
      try {
        const live = await transport.fetchLive();
        if (live?.device) handleTelemetryPayload(live.device, true);
        if (!silent) {
          if (live?.device?.isOnline) {
            onToast?.('تمت المزامنة — الجهاز متصل', 'ok', 4000);
          } else {
            onToast?.('لم يرد الجهاز (غير متصل حالياً)', 'warn', 4000);
          }
        }
      } catch (err) {
        if (!silent) onToast?.(`تعذر الفحص: ${err.message}`, 'bad', 4000);
      }
      return;
    }

    clearTimeout(pendingSyncTimer);
    if (!silent) {
      isSyncPending = true;
      onToast?.('جاري طلب مزامنة الحالة...', 'info', 3600);
    }

    try {
      const res = await transport.publish(buildCommand({ type: 'sync' }));
      if (res && typeof res === 'object' && res.mqttDispatched === false) {
        isSyncPending = false;
        clearTimeout(pendingSyncTimer);
        if (!silent) onToast?.('لم يرد الجهاز (غير متصل حالياً)', 'warn', 4000);
        return;
      }
      if (!silent) {
        pendingSyncTimer = setTimeout(() => {
          if (isSyncPending) {
            isSyncPending = false;
            onToast?.(store.getState().isOnline ? 'تمت المزامنة بنجاح' : 'لم يرد الجهاز', store.getState().isOnline ? 'ok' : 'warn', 4000);
          }
        }, 3200);
      }
    } catch (err) {
      isSyncPending = false;
      clearTimeout(pendingSyncTimer);
      if (!silent) onToast?.(`تعذر المزامنة: ${err.message}`, 'bad', 4000);
    }
  }

  async function switchDevice(newDeviceId) {
    const clean = String(newDeviceId || '').trim();
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(clean)) {
      throw new Error('استخدم أحرف إنجليزية وأرقام و _ أو - فقط (1-64).');
    }

    if (transport?.isBackend) {
      if (!ensureAuthIfBackend()) return false;
      const res = await transport.switchDevice(clean);
      config.deviceId = res.deviceId;
      saveConfig(config);
      store.patch({ deviceId: res.deviceId, isOnline: false, connectionMode: 'offline', lastHeartbeatMs: 0 });
      addLog(`تحويل الجهاز إلى: ${res.deviceId}`, { level: 'ok', category: 'info', source: 'web' });
      return true;
    }

    config.deviceId = clean;
    config.mqtt.topicState = `electronova/${clean}/state`;
    config.mqtt.topicCmd = `electronova/${clean}/cmd`;
    config.mqtt.topicLwt = `electronova/${clean}/status`;
    saveConfig(config);
    connectTransport();
    addLog(`تحويل الجهاز إلى: ${clean}`, { level: 'ok', category: 'info', source: 'web' });
    return true;
  }

  async function unlockSafety() {
    if (!requireOnlineDevice().ok) return;
    if (!transport?.isBackend) {
      onToast?.('انخفاض الحرارة تحت 60°C يفك القفل تلقائياً من الـ ESP32.', 'warn');
      return;
    }
    if (!ensureAuthIfBackend()) return;
    try {
      await transport.unlockSafety();
      addLog('فك قفل الأمان واللاتش يدوياً', { level: 'ok', category: 'alert', source: 'manual_unlock' });
    } catch (err) {
      addLog(`تعذر فك القفل: ${err.message}`, { level: 'error', category: 'error', source: 'web' });
    }
  }

  async function acknowledgeTrip() {
    const trip = store.getState().safety?.activeTrip;
    if (trip?.id) setLocalAckTripId(trip.id);
    if (trip) {
      store.setState((prev) => ({
        ...prev,
        unreadLogs: 0,
        safety: {
          ...prev.safety,
          isOverloadBlocked: !prev.safety.isOvercurrentLatched && (prev.safety.totalAmps || 0) <= 16 ? false : prev.safety.isOverloadBlocked,
          activeTrip: prev.safety.activeTrip ? { ...prev.safety.activeTrip, acknowledged: true } : null
        }
      }));
    }
    if (transport?.isBackend && transport.getToken()) {
      try {
        await transport.acknowledgeSafety();
      } catch (_) {}
    }
    onToast?.('تم تسجيل اطلاعك على تنبيه الحماية', 'ok', 3000);
  }

  async function reenableTrippedOutlet(id) {
    const st = store.getState();
    const amps = Number(st.safety?.totalAmps || 0);
    if (!isDeviceReady(st)) {
      onShake?.(`outlet-${id}`);
      onToast?.('المشترك غير متصل — وصّل ESP32 أولاً', 'warn');
      return { ok: false, offline: true };
    }
    if (isContinuousWarning(st.safety) || amps >= 12.8) {
      const msg = `تعذر إعادة تشغيل مخرج ${id}: الحمل الإجمالي لا يزال مرتفعاً (${amps.toFixed(1)} A ≥ 12.8 A).`;
      onShake?.(`outlet-${id}`);
      onToast?.(msg, 'bad', 5000);
      addLog(msg, { level: 'alert', category: 'alert', source: 'safety_engine' });
      return { ok: false, blocked: true, reason: msg };
    }
    const res = await setOutlet(id, true, { shakeTarget: `outlet-${id}` });
    if (res?.ok) {
      store.setState((prev) => {
        const trips = { ...(prev.diagnostics?.outletLastTrips || {}) };
        if (trips[id]) trips[id] = { ...trips[id], tripped: false };
        return {
          ...prev,
          diagnostics: { ...(prev.diagnostics || {}), outletLastTrips: trips }
        };
      });
    }
    return res;
  }

  async function sequentialRestore() {
    if (!requireOnlineDevice().ok) return;
    if (!transport?.isBackend) return;
    if (!ensureAuthIfBackend()) return;
    try {
      await transport.sequentialRestore(3000);
      addLog('بدء التشغيل المتسلسل للمخارج (كل 3 ثوانٍ)', { level: 'cmd', category: 'cmd', source: 'web' });
    } catch (err) {
      addLog(`تعذر التشغيل المتسلسل: ${err.message}`, { level: 'error', category: 'error', source: 'web' });
    }
  }

  let wantListening = false;
  let pausedForSpeech = false;
  let speechResumeTimer = null;
  let voiceEngine = null;
  let liveSession = null;
  let lastLiveSignature = null;
  let lastUrgentTripId = null;
  let liveLangShort = 'ar';
  let mediaRecorder = null;
  let mediaStream = null;
  let audioChunks = [];
  let recordAutoStopTimer = null;

  function computeLiveStateSignature(st) {
    if (!st) return '';
    const s = st.safety || {};
    const outletsSig = (st.outlets || [])
      .map((o) => `${o.id}:${o.name || ''}:${o.state ? 1 : 0}`)
      .join('|');
    const safetySig = [
      st.isOnline ? 1 : 0,
      s.isOverheatLocked ? 1 : 0,
      s.isOverloadBlocked ? 1 : 0,
      s.isSensorFault ? 1 : 0,
      s.isOvercurrentLatched ? 1 : 0,
      s.alert || 'OK',
      s.activeTrip?.id || '',
      s.activeTrip?.level || ''
    ].join(':');
    return `${outletsSig}#${safetySig}`;
  }

  function formatLiveStateSummary(st, { urgent = false, trip = null } = {}) {
    const s = st.safety || {};
    const outletsStr = (st.outlets || [])
      .map((o) => `${o.id}(${o.name || `مخرج ${o.id}`})=${o.state ? 'ON' : 'OFF'}`)
      .join(', ');
    const locks = [
      s.isOverheatLocked ? 'overheat' : null,
      s.isOverloadBlocked ? 'overload' : null,
      s.isOvercurrentLatched ? 'overcurrent_latch' : null,
      s.isSensorFault ? 'sensor_fault' : null
    ].filter(Boolean);
    const activeTrip = trip || s.activeTrip;
    const safetyStr = locks.length ? locks.join('+') : (s.alert || 'OK');
    const temp = Number(s.temperatureC ?? 0).toFixed(1);
    const amps = Number(s.totalAmps ?? 0).toFixed(2);

    if (urgent) {
      const reason = activeTrip?.reasonText || s.lastTripReason || safetyStr;
      const promptNote = liveLangShort === 'en'
        ? 'Urgent safety trip occurred. Alert the user briefly now.'
        : 'حصل فصل أمان طارئ دلوقتي. نبّه المستخدم باختصار فوراً.';
      return `[URGENT PROTECTION_TRIP] ${reason}. Online=${Boolean(st.isOnline)}; Temp=${temp}C; Total=${amps}A; Safety=${safetyStr}; Outlets: ${outletsStr}. ${promptNote}`;
    }
    return `[LIVE STATE UPDATE - DO NOT SPEAK] Online=${Boolean(st.isOnline)}; Temp=${temp}C; Total=${amps}A; Safety=${safetyStr}${activeTrip ? `; Trip=${activeTrip.reasonText || activeTrip.level}` : ''}; Outlets: ${outletsStr}.`;
  }

  function maybePushLiveStateUpdate({ urgent = false, trip = null, syncOnly = false } = {}) {
    if (!liveSession?.isActive?.()) return false;
    const st = store.getState();
    const sig = computeLiveStateSignature(st);
    if (syncOnly) {
      lastLiveSignature = sig;
      return false;
    }
    const tripId = trip?.id || st.safety?.activeTrip?.id || null;
    if (sig === lastLiveSignature && !(urgent && tripId && tripId !== lastUrgentTripId)) {
      return false;
    }
    lastLiveSignature = sig;
    if (urgent && tripId) {
      lastUrgentTripId = tripId;
    }
    const summary = formatLiveStateSummary(st, { urgent, trip });
    return liveSession.pushStateUpdate(summary, { urgent });
  }

  function patchAssistantBar(partial) {
    store.setState((prev) => ({
      ...prev,
      assistantBar: { ...prev.assistantBar, ...partial }
    }));
  }

  function formatLocalStatusFallback(rawText, lang = 'ar') {
    const lower = String(rawText || '').toLowerCase();
    const st = store.getState();
    const isEn = String(lang).startsWith('en');
    const temp = Number(st.safety?.temperatureC ?? 25).toFixed(1);
    const amps = Number(st.safety?.totalAmps ?? 0).toFixed(2);
    const watts = Math.round(st.safety?.totalWatts ?? 0);
    const kwh = Number(st.safety?.totalKwh ?? 0).toFixed(3);
    const cost = Number(st.safety?.costEgp ?? 0).toFixed(2);
    if (/(?:حرارة|درجة|سخونية|temp|heat)/.test(lower)) {
      return isEn
        ? `Strip temperature is ${temp} degrees Celsius.`
        : `درجة حرارة المشترك دلوقتي ${temp} درجة مئوية.`;
    }
    if (/(?:امبير|أمبير|تيار|واط|قدرة|استهلاك|فاتورة|amp|watt|power|kwh|cost|bill)/.test(lower)) {
      return isEn
        ? `Current draw is ${amps}A (${watts}W), energy is ${kwh} kWh costing ${cost} EGP.`
        : `السحب الحالي ${amps} أمبير (${watts} واط)، والاستهلاك ${kwh} كيلوواط ساعة بتكلفة ${cost} جنيه.`;
    }
    if (/(?:حالة|اخبار|أخبار|شغال|وضع|status|online|which)/.test(lower)) {
      const onIds = st.outlets.filter((o) => o.state).map((o) => (isEn ? `Outlet ${o.id}` : `مخرج ${o.id}`));
      if (isEn) {
        return `Power strip is ${st.isOnline ? 'online' : 'offline'}. ${onIds.length ? `Active: ${onIds.join(', ')}` : 'All outlets are OFF'}. Temp ${temp}°C, ${amps}A.`;
      }
      return `المشترك ${st.isOnline ? 'متصل' : 'غير متصل'}. ${onIds.length ? `الشغال: ${onIds.join(' و ')}` : 'كل المخارج مطفية'}. الحرارة ${temp}°C والتيار ${amps}A.`;
    }
    if (/(?:^|\s)(?:اهلا|أهلا|اهلين|أهلين|مرحبا|السلام عليكم|سلام عليكم|ازيك|إزيك|عامل ايه|صباح الخير|مساء الخير|شكرا|متشكر|hi|hello|hey|thanks|thank you)(?:\s|$)/.test(lower)) {
      return isEn
        ? 'Hello! I am ready. Ask me to turn outlets ON/OFF or check strip status.'
        : 'أهلاً بيك! أنا جاهز، قولي أشغل أو أفصل أي مخرج أو اسألني عن الحرارة والاستهلاك.';
    }
    return null;
  }

  let tts429ToastShown = false;
  let speechReqSeq = 0;

  async function fetchTtsAudioForLocalReply(text, lang = 'ar-EG') {
    if (typeof fetch !== 'function') return null;
    if (typeof window !== 'undefined' && window.location?.protocol === 'file:') return null;
    let tok = null;
    try {
      tok = localStorage.getItem('electronova_token') || null;
    } catch (_) {}
    if (!tok) return null;

    const ac = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ac ? setTimeout(() => ac.abort(), 4500) : null;
    try {
      const res = await fetch('/api/voice/tts', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tok}`
        },
        body: JSON.stringify({
          text: String(text),
          language: String(lang).startsWith('en') ? 'en' : 'ar'
        }),
        ...(ac ? { signal: ac.signal } : {})
      });
      if (res.status === 429) {
        return { ttsError: '429 rate_limit' };
      }
      if (!res.ok) return null;
      const data = await res.json().catch(() => null);
      if (!data) return null;
      return {
        audioBase64: data.audioBase64 || null,
        mimeType: data.mimeType || null,
        ttsError: data.ttsError || null
      };
    } catch (_) {
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function speakReply(text, { audioBase64 = null, mimeType = null, ttsError = null, aiError = null } = {}) {
    const bar = store.getState().assistantBar;
    if (!bar.voiceReplyEnabled || !text) return;

    const seq = ++speechReqSeq;
    clearTimeout(speechResumeTimer);
    const shouldResumeMic = wantListening && voiceEngine;
    pausedForSpeech = true;
    if (voiceEngine) {
      try {
        if (typeof voiceEngine.setMuted === 'function') voiceEngine.setMuted(true);
        voiceEngine.stop();
      } catch (_) {}
    }

    if (aiError) {
      console.warn('[Voice AI] Backend aiError:', aiError);
    }

    const isNonBackend = !transport?.isBackend;
    if (!audioBase64 && isNonBackend) {
      const fetched = await fetchTtsAudioForLocalReply(text, bar.lang || 'ar-EG');
      if (seq !== speechReqSeq) return;
      if (!store.getState().assistantBar.voiceReplyEnabled) {
        pausedForSpeech = false;
        return;
      }
      if (fetched?.audioBase64) {
        audioBase64 = fetched.audioBase64;
        mimeType = fetched.mimeType || 'audio/wav';
      }
      if (fetched?.ttsError && !ttsError) {
        ttsError = fetched.ttsError;
      }
    }

    const isRateLimited = /429|rate_limit/i.test(String(ttsError || ''));
    const allowBrowserTts = Boolean(config.browserTtsFallback) || isRateLimited || isNonBackend;
    if (!audioBase64 && isRateLimited && !tts429ToastShown) {
      tts429ToastShown = true;
      onToast?.('تم تجاوز حد الصوت المتاح مؤقتاً — تم التحويل لصوت المتصفح', 'warn');
    }
    if (!audioBase64 && bar.voiceReplyEnabled && !allowBrowserTts) {
      console.warn('[Voice TTS] Missing audioBase64 for reply with browserTtsFallback=false:', text, ttsError ? `| ttsError: ${ttsError}` : '');
    }

    playSpokenReply({
      audioBase64,
      mimeType,
      text,
      lang: bar.lang || 'ar-EG',
      allowBrowserTts,
      onStart() {
        patchAssistantBar({ speaking: true, statusMode: 'working' });
      },
      onEnd() {
        patchAssistantBar({ speaking: false });
        if (shouldResumeMic && wantListening && voiceEngine) {
          clearTimeout(speechResumeTimer);
          speechResumeTimer = setTimeout(() => {
            pausedForSpeech = false;
            if (wantListening && voiceEngine) {
              if (typeof voiceEngine.setMuted === 'function') voiceEngine.setMuted(false);
              try { voiceEngine.start(); } catch (_) {}
            }
          }, 450);
        } else {
          pausedForSpeech = false;
        }
      }
    });
  }

  function ensureSpeechEngine() {
    if (voiceEngine) return voiceEngine;
    if (!isSpeechSupported()) return null;

    const voiceRouter = createVoiceRouter({
      getMode: () => config.voiceMode || 'instant',
      getOutlets: () => store.getState().outlets,
      onTranscript(txt, isFinal, alreadyHandled) {
        if (pausedForSpeech || isSpeaking()) return;
        if (!isFinal) {
          patchAssistantBar({ statusText: `🎙️ ${txt}`, statusMode: 'listening' });
          return;
        }
        if (!alreadyHandled) {
          executeSmartCommand(txt, { conversational: true });
        }
      },
      async onExecute(actions, heard) {
        if (pausedForSpeech || isSpeaking()) return;
        const isEn = (store.getState().assistantBar?.lang || 'ar-EG').startsWith('en');
        let okCount = 0;
        let lastErr = '';
        let blockedOffline = false;
        for (const act of actions) {
          const r = act.type === 'all'
            ? await setAll(act.state)
            : await setOutlet(act.id, act.state, { skipConfirm: true });
          if (r.ok) okCount++;
          else {
            blockedOffline = blockedOffline || Boolean(r.offline);
            lastErr = r.reason || r.error || (isEn ? 'Could not execute' : 'تعذر التنفيذ');
          }
        }
        const reply = okCount > 0
          ? (isEn
              ? (actions[0].type === 'all'
                  ? `Turned ${actions[0].state ? 'ON' : 'OFF'} all outlets`
                  : `Turned ${actions[0].state ? 'ON' : 'OFF'} ${actions.map((a) => `outlet ${a.id}`).join(', ')}`)
              : (actions[0].type === 'all'
                  ? `تم ${actions[0].state ? 'تشغيل' : 'فصل'} جميع المخارج`
                  : `تم ${actions[0].state ? 'تشغيل' : 'فصل'} ${actions.map((a) => `مخرج ${a.id}`).join(' و ')}`))
          : (blockedOffline ? (isEn ? 'Not sent — device is offline.' : 'لم يُرسل — الجهاز غير متصل') : lastErr);

        patchAssistantBar({
          statusText: okCount > 0 ? `⚡ ${reply}` : reply,
          statusMode: okCount > 0 ? 'ok' : (blockedOffline ? 'idle' : 'bad')
        });
        addLog(`"${heard}" ⬅ ${reply}`, {
          level: okCount > 0 ? 'cmd' : (blockedOffline ? 'info' : 'error'),
          category: okCount > 0 ? 'cmd' : 'sys',
          source: 'voice'
        });
        speakReply(reply);
      }
    });

    voiceEngine = createVoiceEngine({
      lang: config.voiceLang || 'ar-EG',
      onState(isListening) {
        if (pausedForSpeech) return;
        const isEn = (store.getState().assistantBar?.lang || 'ar-EG').startsWith('en');
        patchAssistantBar({
          listening: Boolean(isListening),
          ...(isListening
            ? {
                statusText: isEn ? 'Listening... speak your command' : 'أستمع الآن... تحدث بأمرك',
                statusMode: 'listening'
              }
            : {})
        });
      },
      onResult: voiceRouter,
      onError(err) {
        if (err === 'denied') {
          wantListening = false;
          patchAssistantBar({
            listening: false,
            statusText: '🚫 تم رفض إذن الميكروفون — فعّل الصلاحية من المتصفح',
            statusMode: 'bad'
          });
          onToast?.('يرجى السماح بصلاحية الميكروفون من إعدادات المتصفح', 'bad');
        }
      }
    });
    return voiceEngine;
  }

  async function toggleAudioClipRecording() {
    if (mediaRecorder && mediaRecorder.state === 'recording') {
      clearTimeout(recordAutoStopTimer);
      try { mediaRecorder.stop(); } catch (_) {}
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      onToast?.('المتصفح لا يدعم تسجيل الصوت — استخدم Chrome أو اكتب الأمر مباشرة.', 'warn');
      return;
    }

    try {
      stopSpeaking();
      mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : (MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : 'audio/mp4');
      mediaRecorder = new MediaRecorder(mediaStream, mime ? { mimeType: mime } : undefined);
      audioChunks = [];

      mediaRecorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) audioChunks.push(e.data);
      };

      mediaRecorder.onstop = () => {
        clearTimeout(recordAutoStopTimer);
        mediaStream?.getTracks().forEach((t) => t.stop());
        mediaStream = null;
        patchAssistantBar({ recordingAudio: false, listening: false });

        const blob = new Blob(audioChunks, { type: mediaRecorder.mimeType || 'audio/webm' });
        if (blob.size < 256) return;
        const reader = new FileReader();
        reader.onloadend = () => {
          const res = String(reader.result || '');
          const base64 = res.includes(',') ? res.split(',')[1] : '';
          const mimeType = (blob.type || 'audio/webm').split(';')[0];
          if (base64) {
            executeSmartCommand('', { audioBase64: base64, audioMimeType: mimeType, conversational: true });
          }
        };
        reader.readAsDataURL(blob);
      };

      mediaRecorder.start();
      patchAssistantBar({
        recordingAudio: true,
        listening: true,
        statusText: '🔴 جاري تسجيل الصوت... اضغط مرة أخرى للإرسال',
        statusMode: 'listening'
      });
      recordAutoStopTimer = setTimeout(() => {
        if (mediaRecorder && mediaRecorder.state === 'recording') {
          mediaRecorder.stop();
        }
      }, 7000);
    } catch (_) {
      patchAssistantBar({ recordingAudio: false, listening: false, statusText: '🚫 تعذر الوصول للميكروفون', statusMode: 'bad' });
      onToast?.('تعذر تشغيل الميكروفون', 'bad');
    }
  }

  async function startLiveVoiceSession(preUnlockedOutputCtx) {
    let liveUserText = '';
    let liveModelText = '';
    const langShort = (store.getState().assistantBar?.lang || 'ar-EG').startsWith('en') ? 'en' : 'ar';
    liveLangShort = langShort;

    patchAssistantBar({
      listening: true,
      speaking: false,
      statusText: langShort === 'en' ? 'Connecting Voice Assistant...' : 'جاري توصيل المساعد الصوتي...',
      statusMode: 'working'
    });

    try {
      const tokRes = await transport.createLiveVoiceToken(langShort);
      if (!tokRes?.token) {
        throw new Error(tokRes?.message || 'تعذر الحصول على جلسة الصوت المباشر');
      }

      const client = createLiveVoiceClient({
        token: tokRes.token,
        model: tokRes.model || 'gemini-3.8-live',
        wsUrl: tokRes.wsUrl,
        outputAudioCtx: preUnlockedOutputCtx,
        mutedOutput: store.getState().assistantBar?.voiceReplyEnabled === false,
        onState(st) {
          const next = {};
          if (st.listening !== undefined) next.listening = Boolean(st.listening);
          if (st.speaking !== undefined) next.speaking = Boolean(st.speaking);
          if (st.connected && st.listening && !st.speaking) {
            next.statusText = langShort === 'en' ? 'Live connected — speak naturally' : 'متصل — تكلّم بالعامية المصرية';
            next.statusMode = 'listening';
          }
          patchAssistantBar(next);
        },
        onTranscript(role, chunk) {
          const rawChunk = String(chunk || '');
          if (!rawChunk.trim() && !(role === 'model' && liveModelText)) return;
          if (role === 'user') {
            if (rawChunk.trim().length < 2 && liveModelText) return;
            liveModelText = '';
            liveUserText = `${liveUserText}${rawChunk}`.trimStart();
            patchAssistantBar({ statusText: liveUserText.trim(), statusMode: 'listening' });
          } else if (role === 'model') {
            liveUserText = '';
            liveModelText = `${liveModelText}${rawChunk}`.trimStart();
            patchAssistantBar({ statusText: liveModelText.trim(), statusMode: 'ok' });
          }
        },
        async onToolCall({ name, args }) {
          const result = await transport.executeLiveVoiceAction(name, args, langShort);
          if (result?.deviceState) {
            handleTelemetryPayload(result.deviceState, true, { syncLiveOnly: true });
          }
          if ((name === 'get_device_status' || name === 'get_strip_status') && !result?.outlets) {
            const st = store.getState();
            return {
              ok: true,
              isOnline: Boolean(st.isOnline),
              connectionMode: st.connectionMode,
              outlets: (st.outlets || []).map((o) => ({
                id: o.id,
                name: o.name,
                state: Boolean(o.state),
                status: o.state ? 'ON' : 'OFF',
                currentAmps: Number(o.currentAmps || 0),
                priority: o.priority,
                isProtected: Boolean(o.isProtected)
              })),
              safety: st.safety,
              ...(result || {})
            };
          }
          if (name === 'control_outlet') {
            const label = args?.target === 'all' ? 'كل المخارج' : `مخرج ${args?.target}`;
            const verb = args?.state ? 'تشغيل' : 'فصل';
            const msg = result?.ok
              ? `${verb} ${label}`
              : (result?.deviceOffline ? `لم يُرسل — الجهاز غير متصل (${label})` : `لم يُرسل (${label})`);
            addLog(msg, {
              level: result?.ok ? 'cmd' : 'info',
              category: result?.ok ? 'cmd' : 'sys',
              source: 'gemini_live'
            });
          } else if (name === 'rename_outlet' && result?.ok) {
            addLog(`تسمية مخرج ${args?.outlet_id} ⬅ ${args?.name}`, {
              level: 'cmd',
              category: 'cmd',
              source: 'gemini_live'
            });
          }
          return result;
        },
        onError(err) {
          onToast?.(err.message || 'حدث خطأ في المحادثة المباشرة', 'warn');
        },
        onClose() {
          if (liveSession === client) {
            liveSession = null;
            lastLiveSignature = null;
            lastUrgentTripId = null;
          }
          patchAssistantBar({
            listening: false,
            speaking: false,
            ...(liveModelText ? {} : { statusText: langShort === 'en' ? 'Voice session ended' : 'انتهت المحادثة الصوتية', statusMode: 'idle' })
          });
        }
      });

      liveSession = client;
      await client.start();
      lastLiveSignature = computeLiveStateSignature(store.getState());
      lastUrgentTripId = store.getState().safety?.activeTrip?.id || null;
      addLog('بدء محادثة عبر المساعد الصوتي', { level: 'info', category: 'sys', source: 'gemini_live' });
      return true;
    } catch (err) {
      try { preUnlockedOutputCtx?.close(); } catch (_) {}
      liveSession = null;
      lastLiveSignature = null;
      lastUrgentTripId = null;
      patchAssistantBar({ listening: false, speaking: false });
      if (navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined') {
        addLog(`تحويل تسجيل الصوت عبر المساعد الصوتي (${err.message})`, { level: 'info', category: 'sys', source: 'gemini_live' });
        await toggleAudioClipRecording();
        return false;
      }
      if (isSpeechSupported()) {
        const eng = ensureSpeechEngine();
        if (eng) {
          stopSpeaking();
          wantListening = true;
          eng.start();
          addLog(`التحويل للاستماع السريع (${err.message})`, { level: 'info', category: 'info', source: 'voice' });
          return false;
        }
      }
      return false;
    }
  }

  function toggleMic() {
    if (liveSession) {
      liveSession.stop();
      liveSession = null;
      lastLiveSignature = null;
      lastUrgentTripId = null;
      patchAssistantBar({
        listening: false,
        speaking: false,
        statusText: '🎙️ تم إيقاف المحادثة الصوتية',
        statusMode: 'idle'
      });
      return;
    }

    if (mediaRecorder && mediaRecorder.state === 'recording') {
      toggleAudioClipRecording();
      return;
    }

    if (transport?.isBackend && !ensureAuthIfBackend()) {
      const langShort = (store.getState().assistantBar?.lang || 'ar-EG').startsWith('en') ? 'en' : 'ar';
      patchAssistantBar({
        listening: false,
        speaking: false,
        statusText: langShort === 'en' ? 'Sign in first to use voice control' : 'سجّل الدخول أولاً لتشغيل الأوامر الصوتية',
        statusMode: 'bad'
      });
      return;
    }

    const voiceInfo = store.getState().voiceStatus || {};
    const canTryGeminiLive = Boolean(
      transport?.isBackend &&
      voiceInfo.geminiConfigured !== false &&
      typeof WebSocket !== 'undefined' &&
      navigator.mediaDevices?.getUserMedia
    );

    if (canTryGeminiLive) {
      stopSpeaking();
      unlockAudioPlayback();
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      let preUnlockedCtx = null;
      if (AudioCtx) {
        try {
          preUnlockedCtx = new AudioCtx({ sampleRate: 24000 });
        } catch (_) {
          try { preUnlockedCtx = new AudioCtx(); } catch (_) {}
        }
        preUnlockedCtx?.resume?.().catch(() => {});
      }
      startLiveVoiceSession(preUnlockedCtx);
      return;
    }

    if (isSpeechSupported()) {
      const eng = ensureSpeechEngine();
      if (wantListening) {
        wantListening = false;
        pausedForSpeech = false;
        clearTimeout(speechResumeTimer);
        stopSpeaking();
        eng?.stop();
        patchAssistantBar({
          listening: false,
          speaking: false,
          statusText: '🎙️ تم إيقاف المحادثة الصوتية',
          statusMode: 'idle'
        });
      } else {
        stopSpeaking();
        unlockAudioPlayback();
        wantListening = true;
        eng?.start();
      }
      return;
    }

    if (!isSpeechSupported()) {
      const msg = 'متصفحك (مثل Firefox) لا يدعم الاستماع المستمر المباشر — يمكنك تسجيل مقطع صوتي أو الكتابة، أو استخدام Chrome.';
      onToast?.(msg, 'warn');
      patchAssistantBar({ statusText: '🎙️ اضغط للتسجيل الصوتي (المتصفح لا يدعم الاستماع المباشر)', statusMode: 'working' });
    }
    unlockAudioPlayback();
    toggleAudioClipRecording();
  }

  function toggleVoiceReply() {
    const nextVal = !store.getState().assistantBar.voiceReplyEnabled;
    config.voiceReply = nextVal;
    saveConfig(config);
    liveSession?.setMutedOutput(!nextVal);
    if (!nextVal) stopSpeaking();
    patchAssistantBar({ voiceReplyEnabled: nextVal, ...(nextVal ? {} : { speaking: false }) });
    onToast?.(nextVal ? '🔊 تم تفعيل الرد الصوتي' : '🔇 تم كتم الرد الصوتي', 'info');
  }

  function toggleVoiceLang() {
    const curr = store.getState().assistantBar.lang || 'ar-EG';
    const next = curr.startsWith('ar') ? 'en-US' : 'ar-EG';
    const nextIdle = next === 'ar-EG' ? 'جاهز — تكلّم أو اكتب' : 'Ready — speak or type';
    config.voiceLang = next;
    saveConfig(config);
    voiceEngine?.setLang(next);
    patchAssistantBar({
      lang: next,
      interactionId: null,
      statusText: nextIdle,
      statusMode: 'idle'
    });
    onToast?.(next === 'ar-EG' ? 'لغة الصوت: العربية (مصر)' : 'Voice Language: English (US)', 'info');
  }

  /**
   * Conversational Voice + Smart AI Command Runner
   * Uses Gemini Interactions API (/api/voice/converse) when configured,
   * and falls back instantaneously to the built-in NLP + local status analyzer when GEMINI_API_KEY is missing or network is slow.
   */
  async function executeSmartCommand(rawText, { audioBase64 = '', audioMimeType = '', conversational = false } = {}) {
    const clean = String(rawText || '').trim();
    const hasAudio = Boolean(audioBase64 && audioMimeType);
    if (!clean && !hasAudio) return false;

    const barState = store.getState().assistantBar;
    if (barState.voiceReplyEnabled) unlockAudioPlayback();
    const langShort = (barState.lang || 'ar-EG').startsWith('en') ? 'en' : 'ar';
    const detectedLang = langShort === 'en' && !/[\u0600-\u06FF]/.test(clean)
      ? 'en'
      : (clean && /[\u0600-\u06FF]/.test(clean) ? 'ar' : langShort);

    patchAssistantBar({
      busy: true,
      statusText: langShort === 'en'
        ? (hasAudio ? 'Processing audio...' : 'Analyzing...')
        : (hasAudio ? 'جاري فهم الصوت...' : 'جاري التحليل...'),
      statusMode: 'working'
    });

    if (transport?.isBackend) {
      if (!ensureAuthIfBackend()) {
        if (wantListening) {
          wantListening = false;
          pausedForSpeech = false;
          try { voiceEngine?.stop(); } catch (_) {}
        }
        patchAssistantBar({
          busy: false,
          listening: false,
          statusText: langShort === 'en' ? 'Sign in first to run AI commands' : 'سجّل الدخول أولاً',
          statusMode: 'bad'
        });
        return false;
      }

      try {
        const useConverse = conversational || hasAudio || barState.voiceReplyEnabled;
        const res = useConverse
          ? await transport.converseVoice({
              transcript: clean,
              audioBase64: hasAudio ? audioBase64 : undefined,
              audioMimeType: hasAudio ? audioMimeType : undefined,
              previousInteractionId: barState.interactionId || undefined,
              language: detectedLang,
              speak: Boolean(barState.voiceReplyEnabled),
              fastFirst: !hasAudio
            })
          : await transport.sendVoiceCommand(clean, detectedLang);

        const defaultOk = detectedLang === 'en' ? 'Done' : 'تم التنفيذ';
        const reply = res.feedbackSpeech || res.message || defaultOk;

        patchAssistantBar({
          busy: false,
          interactionId: res.resetInteraction ? null : (res.interactionId || barState.interactionId || null),
          statusText: reply,
          statusMode: 'ok'
        });
        addLog(`"${res.spoken || clean || 'صوت'}" ⬅ ${reply}`, {
          level: 'cmd',
          category: 'cmd',
          source: res.aiPowered ? 'ai_voice' : 'voice_fast'
        });

        if (res.fallbackUsed || store.getState().voiceStatus?.circuitOpen) {
          transport.fetchVoiceStatus().then((v) => v?.voice && store.patch({ voiceStatus: v.voice })).catch(() => {});
        }

        speakReply(reply, {
          audioBase64: res.replyAudioBase64,
          mimeType: res.replyAudioMimeType,
          ttsError: res.ttsError || null,
          aiError: res.aiError || null
        });
        return true;
      } catch (err) {
        const fallbackErr = detectedLang === 'en' ? 'Could not execute command' : 'تعذر تنفيذ الأمر';
        const rawErr = err.data?.feedbackSpeech || err.message || fallbackErr;
        const cleanReply = String(rawErr).replace(/^[🚫🚨🔒⚡\s]+/, '').trim() || fallbackErr;
        const isOfflineErr = err.status === 503 || /offline|غير متصل|غير متاح/i.test(cleanReply);
        patchAssistantBar({ busy: false, statusText: cleanReply, statusMode: isOfflineErr ? 'idle' : 'bad' });
        addLog(`أمر صوتي (${clean || 'صوت'}): ${isOfflineErr ? 'لم يُرسل — الجهاز غير متصل' : cleanReply}`, {
          level: isOfflineErr ? 'info' : 'error',
          category: 'sys',
          source: 'ai_voice'
        });
        speakReply(cleanReply, {
          audioBase64: err.data?.replyAudioBase64 || null,
          mimeType: err.data?.replyAudioMimeType || null,
          ttsError: err.data?.ttsError || null,
          aiError: err.data?.aiError || null
        });
        return false;
      }
    }

    // Local fallback when testing in Mock / MQTT direct mode
    const localStatus = formatLocalStatusFallback(clean, detectedLang);
    if (localStatus) {
      patchAssistantBar({ busy: false, statusText: localStatus, statusMode: 'ok' });
      addLog(`"${clean}" ⬅ ${localStatus}`, { level: 'cmd', category: 'cmd', source: 'voice_fast' });
      speakReply(localStatus);
      return true;
    }

    const parsed = parseCommand(clean, { allowFuzzy: true, outlets: store.getState().outlets });
    if (!parsed.actions.length) {
      const hint = detectedLang === 'en'
        ? 'Command not recognized — try: "turn on router"'
        : 'لم أفهم الأمر — جرّب: شغل الراوتر';
      patchAssistantBar({ busy: false, statusText: hint, statusMode: 'bad' });
      speakReply(detectedLang === 'en' ? 'Sorry, I did not catch that. Try turning on an outlet or asking for temperature.' : 'لم أفهم الأمر، جرب شغل الراوتر أو اسأل عن الحرارة');
      return false;
    }

    let okCount = 0;
    let lastErr = '';
    for (const act of parsed.actions) {
      const r = act.type === 'all' ? await setAll(act.state) : await setOutlet(act.id, act.state, { skipConfirm: true });
      if (r.ok) okCount++;
      else lastErr = r.reason || r.error || (detectedLang === 'en' ? 'Could not execute' : 'تعذر التنفيذ');
    }

    const reply = okCount > 0
      ? (detectedLang === 'en' ? `Executed "${clean}"` : `تم تنفيذ "${clean}"`)
      : lastErr;
    patchAssistantBar({
      busy: false,
      statusText: reply,
      statusMode: okCount > 0 ? 'ok' : 'bad'
    });
    speakReply(reply);
    return okCount > 0;
  }

  async function testVoiceAi() {
    if (!transport?.isBackend) {
      onToast?.('اختبار المساعد الصوتي متاح في وضع Backend فقط (أزل ?mock=1).', 'warn');
      return null;
    }
    if (!ensureAuthIfBackend()) return null;

    const bar = store.getState().assistantBar || {};
    const speak = Boolean(bar.voiceReplyEnabled);
    const langShort = (bar.lang || 'ar-EG').startsWith('en') ? 'en' : 'ar';
    try {
      const res = await transport.testVoiceAi(speak, langShort);
      if (res?.voice) store.patch({ voiceStatus: res.voice });
      const msg = `المساعد الصوتي متصل (${res.latencyMs}ms${res.ttsOk ? ' + صوت WAV' : ''})`;
      addLog(msg, { level: 'ok', category: 'sys', source: 'ai_voice' });
      onToast?.(msg, 'ok');
      if (res.replyText) {
        speakReply(res.replyText, { audioBase64: res.audioBase64, mimeType: res.mimeType });
      }
      return res;
    } catch (err) {
      transport.fetchVoiceStatus().then((v) => v?.voice && store.patch({ voiceStatus: v.voice })).catch(() => {});
      onToast?.(err.message || 'تعذر الاتصال بالمساعد الصوتي', 'bad');
      return null;
    }
  }

  async function simulateAssistant(platform) {
    if (!transport?.isBackend) {
      onToast?.('اختبار Google/Alexa المباشر متاح في وضع Backend فقط.', 'warn');
      return null;
    }
    if (!ensureAuthIfBackend()) return null;
    try {
      const res = await transport.simulateAssistant(platform);
      const summary = platform === 'google'
        ? `Google SYNC/QUERY OK (${Object.keys(res.response?.payload?.devices || {}).length} جهاز)`
        : `Alexa Discovery OK (${res.response?.event?.payload?.endpoints?.length || 0} أجهزة)`;
      onToast?.(summary, 'ok');
      return res;
    } catch (err) {
      onToast?.(err.message, 'bad');
      return null;
    }
  }

  async function fetchAuthConfig() {
    if (!transport?.isBackend || !transport.fetchAuthConfig) {
      return { googleEnabled: false, googleWebClientId: null, allowRegistration: false };
    }
    try {
      const cfg = await transport.fetchAuthConfig();
      const normalized = {
        googleEnabled: Boolean(cfg?.googleEnabled),
        googleWebClientId: cfg?.googleWebClientId || null,
        allowRegistration: Boolean(cfg?.allowRegistration)
      };
      store.patch({ authConfig: normalized });
      return normalized;
    } catch (_) {
      return store.getState().authConfig;
    }
  }

  async function login(email, password) {
    if (!transport?.isBackend) throw new Error('تسجيل الدخول متاح في وضع Backend فقط.');
    const res = await transport.login(email, password);
    transport.setToken(res.token);
    try { localStorage.setItem('electronova_user', JSON.stringify(res.user)); } catch (_) {}
    store.patch({ user: res.user, token: res.token });
    addLog(`تسجيل الدخول: ${res.user.name}`, { level: 'ok', category: 'info', source: 'system', userName: res.user.name });
    loadBackendLogsAndAnalytics();
    if (isCurrentUserAdmin(res.user)) {
      refreshAdminUsers({ silent: true });
    }
    return res;
  }

  async function googleLogin(idToken) {
    if (!transport?.isBackend) throw new Error('تسجيل الدخول بـ Google متاح في وضع Backend فقط.');
    const res = await transport.googleLogin(idToken);
    transport.setToken(res.token);
    try { localStorage.setItem('electronova_user', JSON.stringify(res.user)); } catch (_) {}
    store.patch({ user: res.user, token: res.token });
    addLog(`تسجيل الدخول عبر Google: ${res.user.name}`, { level: 'ok', category: 'info', source: 'system', userName: res.user.name });
    loadBackendLogsAndAnalytics();
    if (isCurrentUserAdmin(res.user)) {
      refreshAdminUsers({ silent: true });
    }
    return res;
  }

  async function triggerOtaUpdate(payload = {}) {
    if (!transport?.isBackend) {
      onToast?.('تحديث OTA متاح في وضع Backend فقط.', 'warn');
      return null;
    }
    if (!ensureAuthIfBackend()) return null;
    try {
      const res = await transport.triggerOtaUpdate(payload);
      onToast?.(res?.message || 'تم إرسال أمر تحديث الفيرموير OTA للمشترك', 'ok');
      addLog('إرسال أمر تحديث فيرموير OTA', { level: 'cmd', category: 'sys', source: 'web' });
      return res;
    } catch (err) {
      onToast?.(err.message || 'فشل إرسال تحديث OTA', 'bad');
      return null;
    }
  }

  function applyAccent(accentId) {
    const valid = ['amber', 'cobalt', 'cyan', 'emerald', 'coral', 'violet'];
    const resolved = valid.includes(accentId) ? accentId : 'amber';
    try {
      localStorage.setItem('electronova_accent', resolved);
    } catch (_) {}
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-accent', resolved);
    }
    store.patch({ accent: resolved });
    return resolved;
  }

  function setLanguage(lang) {
    const resolved = lang === 'en' ? 'en' : 'ar';
    try {
      localStorage.setItem('electronova_lang', resolved);
    } catch (_) {}
    if (typeof document !== 'undefined') {
      document.documentElement.lang = resolved;
      document.documentElement.dir = resolved === 'en' ? 'ltr' : 'rtl';
    }
    store.patch({ lang: resolved });
    return resolved;
  }

  async function register(name, email, password) {
    if (!transport?.isBackend) throw new Error('إنشاء الحساب متاح في وضع Backend فقط.');
    const res = await transport.register(name, email, password);
    transport.setToken(res.token);
    try { localStorage.setItem('electronova_user', JSON.stringify(res.user)); } catch (_) {}
    store.patch({ user: res.user, token: res.token });
    addLog(`إنشاء حساب جديد: ${res.user.name}`, { level: 'ok', category: 'info', source: 'system', userName: res.user.name });
    loadBackendLogsAndAnalytics();
    return res;
  }

  function isCurrentUserAdmin(user = store.getState().user) {
    if (!user || typeof user !== 'object') return false;
    const role = String(user.role || '').trim().toLowerCase();
    return Boolean(
      user.isAdmin === true ||
      role === 'owner' ||
      role === 'admin'
    );
  }

  async function refreshAdminUsers({ silent = false } = {}) {
    if (!transport?.isBackend || !transport.getToken() || typeof transport.fetchAdminUsers !== 'function') {
      store.patch({ adminUsers: null, adminUsersLoading: false, adminUsersError: null });
      return null;
    }
    if (!isCurrentUserAdmin()) {
      store.patch({ adminUsers: null, adminUsersLoading: false, adminUsersError: null });
      return null;
    }
    store.patch({ adminUsersLoading: true, adminUsersError: null });
    try {
      const data = await transport.fetchAdminUsers();
      store.patch({ adminUsers: data, adminUsersLoading: false, adminUsersError: null });
      return data;
    } catch (err) {
      const msg = err?.message || 'تعذر تحميل قائمة المستخدمين';
      store.patch({ adminUsersLoading: false, adminUsersError: msg });
      if (!silent) onToast?.(msg, 'bad');
      return null;
    }
  }

  function logout() {
    const prevName = store.getState().user?.name || null;
    if (transport?.setToken) transport.setToken(null);
    try { localStorage.removeItem('electronova_user'); } catch (_) {}
    store.patch({ user: null, token: null, adminUsers: null, adminUsersLoading: false, adminUsersError: null });
    addLog('تم تسجيل الخروج', { level: 'info', category: 'info', source: 'system', userName: prevName });
  }

  async function updateBillingConfig({ tariffEgp, billingMode }) {
    if (transport?.isBackend) {
      if (!ensureAuthIfBackend()) return false;
      try {
        const res = await transport.updateTariff({ tariffEgp, billingMode });
        store.patch({
          tariffEgp: res.tariffEgp ?? store.getState().tariffEgp,
          billingMode: res.billingMode || store.getState().billingMode
        });
        await refreshAnalytics();
        addLog(`تحديث التعريفة: ${res.billingMode === 'egypt_tiers' ? 'شرائح مصر' : `${res.tariffEgp} EGP/kWh`}`, {
          level: 'cmd',
          category: 'cmd',
          source: 'web'
        });
        return true;
      } catch (err) {
        onToast?.(err.message, 'bad');
        return false;
      }
    }
    store.patch({
      ...(tariffEgp ? { tariffEgp: Number(tariffEgp) } : {}),
      ...(billingMode ? { billingMode } : {})
    });
    onToast?.('تم تحديث نظام التعريفة محلياً', 'ok');
    return true;
  }

  function setChartRange(range) {
    store.patch({ chartRange: ['30', 'hour', 'all'].includes(range) ? range : '30' });
  }

  function exportEnergyCsv() {
    const st = store.getState();
    const lines = [
      'Type,Name,Amps,Watts,Total_kWh,Cost_EGP',
      ...st.outlets.map((o) => `Outlet_${o.id},"${String(o.name || '').replace(/"/g, '""')}",${o.currentAmps || 0},${o.currentWatts || 0},${Number(o.totalKwh || 0).toFixed(4)},${((o.totalKwh || 0) * (st.tariffEgp || 1.25)).toFixed(2)}`),
      '',
      'Timestamp,Total_Watts,Total_Amps',
      ...st.history.map((h) => `"${h.label || ''}",${h.watts || 0},${h.amps ?? ''}`)
    ];
    const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `electronova-energy-${st.deviceId || 'EN_SIM1'}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    onToast?.('تم تصدير تقرير الطاقة (CSV)', 'ok');
  }

  async function clearLogs() {
    if (transport?.isBackend && transport.getToken() && typeof transport.clearLogs === 'function') {
      try {
        await transport.clearLogs();
      } catch (err) {
        onToast?.(err.message || 'تعذر مسح السجل من السيرفر', 'bad');
        return false;
      }
    }
    store.patch({ logs: [], unreadLogs: 0 });
    return true;
  }

  function setActivityFilter(filter) {
    const valid = ['all', 'cmd', 'alert', 'sys'];
    store.patch({ activityFilter: valid.includes(filter) ? filter : 'all' });
  }

  function setActivityDrawerOpen(open) {
    const next = Boolean(open);
    store.setState((prev) => ({
      ...prev,
      activityDrawerOpen: next,
      unreadLogs: next ? 0 : prev.unreadLogs
    }));
  }

  async function applyScene(sceneId) {
    const st = store.getState();
    const scene = (st.scenes || []).find((s) => s.id === sceneId);
    if (!scene) return false;

    if (!isDeviceReady(st)) {
      addLog(`لم يُرسل — الجهاز غير متصل (مشهد ${scene.name})`, { level: 'info', category: 'sys', source: 'web' });
      return false;
    }
    if (!ensureAuthIfBackend()) return false;

    const entries = Object.entries(scene.states || {});
    let okCount = 0;
    for (const [idStr, targetState] of entries) {
      const id = Number(idStr);
      const curr = st.outlets.find((o) => o.id === id);
      if (curr && Boolean(curr.state) === Boolean(targetState)) {
        okCount++;
        continue;
      }
      const res = await setOutlet(id, Boolean(targetState), { skipConfirm: true });
      if (res.ok) okCount++;
    }
    if (okCount > 0) {
      addLog(`تفعيل مشهد: ${scene.name}`, { level: 'ok', category: 'cmd', source: 'web' });
    }
    return okCount > 0;
  }

  function addCustomScene({ name, states }) {
    const cleanName = String(name || '').trim().slice(0, 28);
    if (!cleanName) return false;
    const onNums = [1, 2, 3, 4].filter((id) => states[id]);
    const desc = onNums.length > 0 ? `يشغّل المخرج ${onNums.join(' و')}` : 'يفصل جميع المخارج';
    const newScene = {
      id: `custom_${Date.now()}`,
      name: cleanName,
      desc,
      icon: 'fa-sliders',
      builtIn: false,
      states
    };
    const nextCustom = [...(config.customScenes || []), newScene];
    config = { ...config, customScenes: nextCustom };
    saveConfig(config);
    store.setState((prev) => ({
      ...prev,
      scenes: [...prev.scenes.filter((s) => s.builtIn), ...nextCustom]
    }));
    onToast?.(`تم حفظ المشهد "${cleanName}"`, 'ok');
    return true;
  }

  function refreshAnalytics() {
    if (transport?.isBackend && transport.getToken()) {
      loadBackendLogsAndAnalytics();
    }
  }

  function updateConfigAndReconnect(nextCfg) {
    config = {
      ...config,
      ...nextCfg,
      mqtt: { ...config.mqtt, ...(nextCfg.mqtt || {}) },
      ws: { ...config.ws, ...(nextCfg.ws || {}) }
    };
    saveConfig(config);
    connectTransport();
  }

  function resetToDefaults() {
    config = resetConfig();
    connectTransport();
  }

  function setVoiceConfig(partialVoice) {
    config = { ...config, ...partialVoice };
    saveConfig(config);
  }

  function updateUiPrefs(partial) {
    uiPrefs = {
      ...uiPrefs,
      ...partial
    };
    uiPrefs.homeName = String(uiPrefs.homeName || DEFAULT_UI_PREFS.homeName).trim().slice(0, 48) || DEFAULT_UI_PREFS.homeName;
    uiPrefs.homeDesc = String(uiPrefs.homeDesc || DEFAULT_UI_PREFS.homeDesc).trim().slice(0, 80) || DEFAULT_UI_PREFS.homeDesc;
    uiPrefs.confirmMasterOff = uiPrefs.confirmMasterOff !== false;
    uiPrefs.confirmSingleOff = Boolean(uiPrefs.confirmSingleOff);
    uiPrefs.autoReconnect = uiPrefs.autoReconnect !== false;
    saveUiPrefs(uiPrefs);
    return { ...uiPrefs };
  }

  function setConfirmHandler(fn) {
    confirmHandler = typeof fn === 'function' ? fn : null;
  }

  async function checkCloudConnection() {
    if (transport?.isBackend && typeof transport.fetchLive === 'function') {
      try {
        const live = await transport.fetchLive();
        if (live?.device) handleTelemetryPayload(live.device, true);
      } catch (_) {}
    } else {
      await requestSync({ silent: true });
    }
    const st = store.getState();
    return {
      isOnline: Boolean(st.isOnline),
      cloudStatus: st.cloudStatus,
      deviceId: st.deviceId,
      connectionMode: st.connectionMode
    };
  }

  function start() {
    applyTheme(config.theme);
    try {
      applyAccent(localStorage.getItem('electronova_accent') || 'amber');
      setLanguage(localStorage.getItem('electronova_lang') || 'ar');
    } catch (_) {
      applyAccent('amber');
      setLanguage('ar');
    }
    const initLang = config.voiceLang || 'ar-EG';
    if (Array.isArray(config.customScenes) && config.customScenes.length > 0) {
      store.setState((prev) => ({
        ...prev,
        scenes: [...prev.scenes.filter((s) => s.builtIn), ...config.customScenes]
      }));
    }
    patchAssistantBar({
      voiceReplyEnabled: config.voiceReply !== false,
      lang: initLang,
      statusText: initLang.startsWith('en') ? 'Ready' : 'جاهز'
    });
    connectTransport();
    fetchAuthConfig();

    clearInterval(watchdogTimer);
    watchdogTimer = setInterval(() => {
      const st = store.getState();
      if (st.isOnline && st.lastHeartbeatMs > 0 && Date.now() - st.lastHeartbeatMs > 20000) {
        store.patch({ isOnline: false, connectionMode: 'offline' });
        addLog('انتهى نبض الـ ESP32 (> 20 ثانية)', { level: 'info', category: 'info', source: 'heartbeat_watchdog' });
      }
      if (uiPrefs.autoReconnect && st.cloudStatus === 'disconnected' && Date.now() - lastAutoReconnectMs > 12000) {
        lastAutoReconnectMs = Date.now();
        connectTransport();
      }
    }, 2000);

    clearInterval(clockTimer);
    clockTimer = setInterval(() => {
      const st = store.getState();
      if (!st.isOnline || st.espTime === '--:--:--') {
        store.patch({ espTime: cairoTimeNow() });
      }
    }, 1000);

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        if (transport?.isConnected()) {
          requestSync({ silent: true });
        } else if (uiPrefs.autoReconnect && Date.now() - lastAutoReconnectMs > 5000) {
          lastAutoReconnectMs = Date.now();
          connectTransport();
        }
      }
    });
  }

  return {
    start,
    ensureAuth: ensureAuthIfBackend,
    getConfig: () => config,
    getUiPrefs: () => ({ ...uiPrefs }),
    updateUiPrefs,
    setConfirmHandler,
    checkCloudConnection,
    applyTheme,
    toggleTheme,
    reconnect: connectTransport,
    updateConfigAndReconnect,
    resetToDefaults,
    setVoiceConfig,
    setOutlet,
    setAll,
    updateDeviceName,
    updateOutletMeta,
    setSchedule,
    setTimer,
    resetEnergy,
    requestSync,
    switchDevice,
    unlockSafety,
    acknowledgeTrip,
    reenableTrippedOutlet,
    sequentialRestore,
    executeSmartCommand,
    toggleMic,
    toggleLiveVoice: toggleMic,
    toggleVoiceReply,
    toggleVoiceLang,
    testVoiceAi,
    simulateAssistant,
    login,
    googleLogin,
    fetchAuthConfig,
    triggerOtaUpdate,
    applyAccent,
    setLanguage,
    register,
    logout,
    clearLogs,
    setActivityFilter,
    setActivityDrawerOpen,
    applyScene,
    addCustomScene,
    refreshAnalytics,
    refreshAdminUsers,
    updateBillingConfig,
    setChartRange,
    exportEnergyCsv,
    addLog
  };
}
