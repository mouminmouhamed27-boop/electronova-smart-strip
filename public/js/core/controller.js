/**
 * Application Controller (wires Store <-> Transport <-> Safety <-> Smart Assistant Hub)
 * Zero direct DOM manipulation inside this module.
 */

import { store, createInitialState } from './store.js';
import { parseTelemetry, buildCommand } from './protocol.js';
import { evaluateCommandSafety, isDeviceReady } from './safety.js';
import { parseCommand } from '../voice/parser.js';
import { createVoiceEngine, isSpeechSupported } from '../voice/engine.js';
import { createVoiceRouter } from '../voice/router.js';
import { playSpokenReply, stopSpeaking, isSpeaking } from '../voice/speechOut.js';
import { createLiveVoiceClient } from '../voice/liveClient.js';
import { loadConfig, saveConfig, resetConfig } from '../config.js';
import { STRINGS } from '../strings.js';
import { playConfirmBeep, playErrorBeep } from '../voice/beep.js';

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

export function createController({ createTransport, onToast, onShake, onAuthRequired }) {
  let config = loadConfig();
  let transport = null;
  let watchdogTimer = null;
  let clockTimer = null;
  const timerIntervals = new Map();

  function addLog(text, level = 'info', time = null) {
    const entry = {
      text: String(text),
      level,
      time: time || cairoTimeNow()
    };
    store.setState((prev) => {
      const nextLogs = [...prev.logs, entry];
      if (nextLogs.length > 100) nextLogs.splice(0, nextLogs.length - 100);
      return { ...prev, logs: nextLogs };
    });
  }

  function applyTheme(theme) {
    const clean = theme === 'light' ? 'light' : 'dark';
    config.theme = clean;
    saveConfig(config);
    store.patch({ theme: clean });
  }

  function toggleTheme() {
    applyTheme(store.getState().theme === 'dark' ? 'light' : 'dark');
  }

  function formatServerLog(evt) {
    const d = evt.details || {};
    const map = {
      outlet_on: [`🔌 تشغيل مخرج ${d.outletId || ''} (${evt.source === 'smartnest_voice' ? 'Smartnest' : evt.source === 'google_direct' ? 'Google مباشر' : (evt.source === 'alexa_direct' || evt.source === 'alexa_custom') ? 'Alexa مباشر' : evt.source === 'ai_voice' ? 'Gemini AI' : evt.source === 'voice_fast' ? 'محلل صوتي' : 'ويب'})`, 'ok'],
      outlet_off: [`🔌 فصل مخرج ${d.outletId || ''} (${evt.source === 'google_direct' ? 'Google مباشر' : (evt.source === 'alexa_direct' || evt.source === 'alexa_custom') ? 'Alexa مباشر' : evt.source === 'smartnest_voice' ? 'Smartnest' : 'ويب'})`, 'info'],
      master_on: ['⚡ تشغيل جميع المخارج', 'ok'],
      master_off: ['🛑 فصل جميع المخارج', 'warn'],
      schedule_update: [`📅 تحديث جدول مخرج ${d.outletId || ''}`, 'info'],
      schedule_on: [`📅 تشغيل مجدول لمخرج ${d.outletId || ''}`, 'ok'],
      schedule_off: [`📅 فصل مجدول لمخرج ${d.outletId || ''}`, 'info'],
      timer_set: [`⏰ ضبط مؤقت لمخرج ${d.outletId || ''} (${d.delaySec || ''}ث)`, 'info'],
      reset_energy: ['🔄 تصفير عداد الطاقة', 'warn'],
      device_switched: [`📡 تحويل الجهاز إلى ${d.deviceId || ''}`, 'info'],
      outlet_meta_updated: [`🏷️ تحديث اسم/حماية مخرج ${d.outletId || ''}`, 'info'],
      overheat_shutdown: [`🚨 إيقاف طوارئ للحرارة (${d.temperature || ''}°C)`, 'bad'],
      overheat_lock_released: [`✅ تبريد وفك قفل الحرارة (${d.temperature || ''}°C)`, 'ok'],
      sensor_fault_shutdown: ['🚨 فصل طوارئ: عطل حساس الحرارة/التيار', 'bad'],
      outlet_overcurrent_trip: [`⚡ فصل مخرج ${d.outletId || ''} (> 10A): ${d.amps || ''}A`, 'bad'],
      load_shedding: [`⚡ تخفيف حمل: فصل مخرج ${d.outletId || ''}`, 'warn'],
      safety_unlocked: ['🔓 فك قفل الأمان يدوياً', 'ok'],
      sequential_restore_complete: ['🔄 اكتمال التشغيل المتسلسل للمخارج', 'ok'],
      voice_command_blocked: [`🚫 رفض أمر أليكسا/جوجل: ${d.reason || ''}`, 'warn'],
      online: ['🟢 ESP32 متصل', 'ok'],
      offline: ['🔴 ESP32 منقطع', 'bad']
    };
    return map[evt.action] || [`• ${evt.action}`, 'info'];
  }

  function formatHistoryTime(iso) {
    try {
      return new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Africa/Cairo',
        hourCycle: 'h23',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
      }).format(new Date(iso));
    } catch (_) {
      return cairoTimeNow();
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
      try {
        const me = await transport.getMe();
        store.patch({ user: me.user, token: tok });
        addLog(`👤 مرحباً بك، ${me.user.name}`, 'ok');
        loadBackendLogsAndAnalytics();
      } catch (_) {
        transport.setToken(null);
        store.patch({ user: null, token: null });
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
        const recent = logsRes.logs.slice(0, 25).reverse();
        recent.forEach((evt) => {
          const [txt, lvl] = formatServerLog(evt);
          addLog(txt, lvl, formatHistoryTime(evt.timestamp));
        });
      }
      if (analyticsRes?.data) {
        store.patch({ analytics: analyticsRes.data });
      }
    } catch (_) {}
  }

  function handleTelemetryPayload(raw, retained = false) {
    const prev = store.getState();
    const parsed = parseTelemetry(raw, prev, { retained });
    if (!parsed) return;

    const wasOverheat = prev.safety.isOverheatLocked;
    const isOverheat = parsed.safety.isOverheatLocked;
    const wasOverload = prev.safety.isOverloadBlocked;
    const isOverload = parsed.safety.isOverloadBlocked;
    const wasSensorFault = prev.safety.isSensorFault;
    const isSensorFault = parsed.safety.isSensorFault;
    const wasLatched = prev.safety.isOvercurrentLatched;
    const isLatched = parsed.safety.isOvercurrentLatched;

    const shouldSkipHistory = retained && prev.history.length > 0;
    const nextHistory = shouldSkipHistory
      ? prev.history
      : [
          ...prev.history.slice(-499),
          {
            ts: Date.now(),
            label: parsed.espTime && parsed.espTime !== '--:--:--' ? parsed.espTime : cairoTimeNow(),
            watts: parsed.safety.totalWatts,
            amps: parsed.safety.totalAmps
          }
        ];

    store.setState((curr) => ({
      ...curr,
      ...parsed,
      history: nextHistory
    }));

    if (!wasSensorFault && isSensorFault) {
      addLog(`🚨 ${STRINGS.sensorFaultBanner}`, 'bad');
      onToast?.('🚨 عطل في الحساسات — تم فصل المشترك لحين الفحص', 'bad');
    }
    if (!wasLatched && isLatched) {
      addLog(`🔒 ${STRINGS.latchedBanner}`, 'bad');
      onToast?.('🔒 قفل دائم بعد 3 فصلات تيار زائد', 'bad');
    }
    if (!wasOverheat && isOverheat) {
      addLog(`🚨 ${STRINGS.overheatBanner}`, 'bad');
      onToast?.('🚨 قفل حماية الحرارة (>= 65°C)!', 'bad');
    } else if (wasOverheat && !isOverheat) {
      addLog('✅ انخفضت الحرارة (< 60°C) وتم فك قفل الأمان', 'ok');
      onToast?.('✅ تم فك قفل الحرارة بأمان', 'ok');
    }

    if (!wasOverload && isOverload && !isLatched) {
      addLog(`⚡ ${STRINGS.overloadBanner(parsed.safety.alert)}`, 'warn');
      onToast?.('⚡ تم تخفيف الحمل لحماية المشترك (> 16A)', 'warn');
    }
  }

  function handleTransportMessage({ kind, data, text, retained }) {
    if (kind === 'lwt') {
      const statusText = String(text || '').trim().toLowerCase();
      if (statusText === 'offline') {
        store.patch({ isOnline: false, connectionMode: 'offline' });
        addLog('🔴 انقطاع اتصال المشترك (LWT Offline)', 'bad');
      } else if (statusText === 'online' && !retained) {
        store.patch({ isOnline: true, lastHeartbeatMs: Date.now() });
        addLog('🟢 المشترك متصل (LWT Online)', 'ok');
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

    transport = createTransport(config, {
      onStatus(status) {
        store.patch({ cloudStatus: status });
        if (status === 'connected') {
          addLog(`⚡ تم الاتصال عبر (${config.transport})`, 'ok');
          Promise.resolve(transport.publish(buildCommand({ type: 'sync' }))).catch(() => {});
        } else if (status === 'disconnected') {
          addLog(`⚠️ انقطع الاتصال بـ (${config.transport})`, 'warn');
        }
      },
      onMessage: handleTransportMessage,
      onAuthRequired() {
        store.patch({ user: null, token: null });
        onAuthRequired?.(STRINGS.authRequired);
      }
    });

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

  function requireOnlineDevice(shakeTarget = null, { silentToast = false } = {}) {
    const st = store.getState();
    if (!isDeviceReady(st)) {
      const reason = st.cloudStatus !== 'connected'
        ? 'السحابة غير متصلة — لا يمكن التحكم حالياً.'
        : 'المشترك غير متصل بـ ESP32 حقيقي — لا يتغير أي شيء حتى يتصل الجهاز الفعلي.';
      playErrorBeep(Boolean(config.voiceBeeps));
      if (shakeTarget) onShake?.(shakeTarget);
      addLog(`🚫 مرفوض: ${reason}`, 'bad');
      if (!silentToast) onToast?.(reason, 'bad');
      return { ok: false, reason };
    }
    return { ok: true };
  }

  async function setOutlet(id, targetState, { shakeTarget = null, silentToast = false } = {}) {
    const st = store.getState();
    const safetyCheck = evaluateCommandSafety(st.safety, Boolean(targetState), st);
    if (!safetyCheck.allowed) {
      playErrorBeep(Boolean(config.voiceBeeps));
      onShake?.(shakeTarget || `outlet-${id}`);
      addLog(`🚫 مرفوض (مخرج ${id}): ${safetyCheck.reason}`, 'bad');
      if (!silentToast) onToast?.(safetyCheck.offline ? safetyCheck.reason : STRINGS.blockedToast(safetyCheck.reason), 'bad');
      return { ok: false, blocked: true, offline: safetyCheck.offline, reason: safetyCheck.reason };
    }

    if (!ensureAuthIfBackend()) return { ok: false, auth: true };

    const prevStates = new Map(st.outlets.map((o) => [o.id, o.state]));
    applyOptimisticOutlet(id, targetState);
    try {
      await transport.publish(buildCommand({ type: 'outlet', id, state: targetState }));
      playConfirmBeep(targetState, Boolean(config.voiceBeeps));
      addLog(`🔌 مخرج ${id} ← ${targetState ? 'ON' : 'OFF'}`, targetState ? 'ok' : 'info');
      return { ok: true };
    } catch (err) {
      clearPending([id]);
      store.setState((prev) => ({
        ...prev,
        outlets: prev.outlets.map((o) => (o.id === id ? { ...o, state: prevStates.get(id) } : o))
      }));
      playErrorBeep(Boolean(config.voiceBeeps));
      addLog(`❌ فشل تبديل مخرج ${id}: ${err.message}`, 'bad');
      onToast?.(err.message, 'bad');
      return { ok: false, error: err.message };
    }
  }

  async function setAll(targetState, { shakeTarget = 'master-on', silentToast = false } = {}) {
    const st = store.getState();
    const safetyCheck = evaluateCommandSafety(st.safety, Boolean(targetState), st);
    if (!safetyCheck.allowed) {
      playErrorBeep(Boolean(config.voiceBeeps));
      onShake?.(targetState ? shakeTarget : 'master-off');
      addLog(`🚫 مرفوض (الكل): ${safetyCheck.reason}`, 'bad');
      if (!silentToast) onToast?.(safetyCheck.offline ? safetyCheck.reason : STRINGS.blockedToast(safetyCheck.reason), 'bad');
      return { ok: false, blocked: true, offline: safetyCheck.offline, reason: safetyCheck.reason };
    }

    if (!ensureAuthIfBackend()) return { ok: false, auth: true };

    const prevOutlets = st.outlets;
    applyOptimisticAll(targetState);
    try {
      await transport.publish(buildCommand({ type: 'all', state: targetState }));
      playConfirmBeep(targetState, Boolean(config.voiceBeeps));
      addLog(targetState ? '⚡ تشغيل جميع المخارج' : '🛑 فصل جميع المخارج', targetState ? 'ok' : 'warn');
      return { ok: true };
    } catch (err) {
      clearPending([1, 2, 3, 4]);
      store.patch({ outlets: prevOutlets });
      playErrorBeep(Boolean(config.voiceBeeps));
      addLog(`❌ فشل أمر الكل: ${err.message}`, 'bad');
      onToast?.(err.message, 'bad');
      return { ok: false, error: err.message };
    }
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
        }
        onToast?.(`✅ تم تحديث إعدادات مخرج ${id} ومزامنتها`, 'ok');
        addLog(`🏷️ تحديث بيانات مخرج ${id}`, 'info');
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
    onToast?.(`✅ تم تحديث بيانات مخرج ${id} محلياً`, 'ok');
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
      addLog(`📅 تم حفظ جدول مخرج ${id} (${onTime}–${offTime})`, 'ok');
      onToast?.(`📅 تم حفظ جدول مخرج ${id}`, 'ok');
      return true;
    } catch (err) {
      addLog(`❌ فشل حفظ الجدول: ${err.message}`, 'bad');
      onToast?.(err.message, 'bad');
      return false;
    }
  }

  async function setTimer(id, delaySec) {
    const st = store.getState();
    const outlet = st.outlets.find((o) => o.id === id);
    const targetState = outlet ? !outlet.state : false;

    const safetyCheck = evaluateCommandSafety(st.safety, targetState, st);
    if (!safetyCheck.allowed) {
      playErrorBeep(Boolean(config.voiceBeeps));
      onShake?.(`outlet-${id}`);
      addLog(`🚫 مرفوض (مؤقت مخرج ${id}): ${safetyCheck.reason}`, 'bad');
      onToast?.(safetyCheck.offline ? safetyCheck.reason : STRINGS.blockedToast(safetyCheck.reason), 'bad');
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

      playConfirmBeep(true, Boolean(config.voiceBeeps));
      addLog(`⏰ مؤقت لمخرج ${id}: ${sec} ثانية`, 'info');
      onToast?.(`⏰ تم ضبط مؤقت لمخرج ${id}`, 'ok');
      return true;
    } catch (err) {
      playErrorBeep(Boolean(config.voiceBeeps));
      addLog(`❌ فشل ضبط المؤقت: ${err.message}`, 'bad');
      onToast?.(err.message, 'bad');
      return false;
    }
  }

  async function resetEnergy() {
    if (!requireOnlineDevice().ok) return false;
    if (!ensureAuthIfBackend()) return false;
    try {
      await transport.publish(buildCommand({ type: 'resetEnergy' }));
      addLog('🔄 تم تصفير عداد الطاقة التراكمية', 'warn');
      onToast?.('🔄 تم تصفير عداد الطاقة', 'ok');
      return true;
    } catch (err) {
      addLog(`❌ تعذر تصفير الطاقة: ${err.message}`, 'bad');
      onToast?.(err.message, 'bad');
      return false;
    }
  }

  async function requestSync() {
    if (!transport) return;
    if (transport.isBackend && !transport.getToken()) {
      try {
        const live = await transport.fetchLive();
        if (live?.device) handleTelemetryPayload(live.device, true);
        onToast?.('🔄 تم تحديث القراءات من السيرفر', 'ok');
      } catch (_) {}
      return;
    }
    try {
      await transport.publish(buildCommand({ type: 'sync' }));
      addLog('🔄 تم إرسال طلب مزامنة فورية للـ ESP32', 'info');
      onToast?.('🔄 تم طلب مزامنة الحالة', 'ok');
    } catch (err) {
      addLog(`❌ تعذر المزامنة: ${err.message}`, 'bad');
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
      addLog(`📡 تم التحويل إلى الجهاز: ${res.deviceId}`, 'ok');
      onToast?.(`📡 تم الربط مع ${res.deviceId}`, 'ok');
      return true;
    }

    config.deviceId = clean;
    config.mqtt.topicState = `electronova/${clean}/state`;
    config.mqtt.topicCmd = `electronova/${clean}/cmd`;
    config.mqtt.topicLwt = `electronova/${clean}/status`;
    saveConfig(config);
    connectTransport();
    onToast?.(`📡 تم التحويل إلى ${clean}`, 'ok');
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
      addLog('🔓 تم فك قفل الأمان واللاتش يدوياً', 'ok');
      onToast?.('🔓 تم فك قفل الأمان بنجاح', 'ok');
    } catch (err) {
      onToast?.(err.message, 'bad');
      addLog(`🚫 تعذر فك القفل: ${err.message}`, 'bad');
    }
  }

  async function sequentialRestore() {
    if (!requireOnlineDevice().ok) return;
    if (!transport?.isBackend) return;
    if (!ensureAuthIfBackend()) return;
    try {
      await transport.sequentialRestore(3000);
      addLog('🔄 بدأ التشغيل المتسلسل للمخارج (كل 3 ثوانٍ)', 'ok');
      onToast?.('🔄 بدأ التشغيل المتسلسل التدريجي', 'ok');
    } catch (err) {
      onToast?.(err.message, 'bad');
      addLog(`❌ تعذر التشغيل المتسلسل: ${err.message}`, 'bad');
    }
  }

  let wantListening = false;
  let pausedForSpeech = false;
  let speechResumeTimer = null;
  let voiceEngine = null;
  let liveSession = null;
  let mediaRecorder = null;
  let mediaStream = null;
  let audioChunks = [];
  let recordAutoStopTimer = null;

  function patchAssistantBar(partial) {
    store.setState((prev) => ({
      ...prev,
      assistantBar: { ...prev.assistantBar, ...partial }
    }));
  }

  function formatLocalStatusFallback(rawText) {
    const lower = String(rawText || '').toLowerCase();
    const st = store.getState();
    const temp = Number(st.safety?.temperatureC ?? 25).toFixed(1);
    const amps = Number(st.safety?.totalAmps ?? 0).toFixed(2);
    const watts = Math.round(st.safety?.totalWatts ?? 0);
    const kwh = Number(st.safety?.totalKwh ?? 0).toFixed(3);
    const cost = Number(st.safety?.costEgp ?? 0).toFixed(2);
    if (/(?:حرارة|درجة|سخونية|temp|heat)/.test(lower)) {
      return `درجة حرارة المشترك دلوقتي ${temp} درجة مئوية.`;
    }
    if (/(?:امبير|أمبير|تيار|واط|قدرة|استهلاك|فاتورة|amp|watt|power|kwh|cost|bill)/.test(lower)) {
      return `السحب الحالي ${amps} أمبير (${watts} واط)، والاستهلاك ${kwh} كيلوواط ساعة بتكلفة ${cost} جنيه.`;
    }
    if (/(?:حالة|اخبار|أخبار|شغال|وضع|status|online|which)/.test(lower)) {
      const onIds = st.outlets.filter((o) => o.state).map((o) => `مخرج ${o.id}`);
      return `المشترك ${st.isOnline ? 'متصل' : 'غير متصل'}. ${onIds.length ? `الشغال: ${onIds.join(' و ')}` : 'كل المخارج مطفية'}. الحرارة ${temp}°C والتيار ${amps}A.`;
    }
    return null;
  }

  function speakReply(text, { audioBase64 = null, mimeType = null } = {}) {
    const bar = store.getState().assistantBar;
    if (!bar.voiceReplyEnabled || !text) return;

    clearTimeout(speechResumeTimer);
    const shouldResumeMic = wantListening && voiceEngine;
    pausedForSpeech = true;
    if (voiceEngine) {
      try {
        if (typeof voiceEngine.setMuted === 'function') voiceEngine.setMuted(true);
        voiceEngine.stop();
      } catch (_) {}
    }

    playSpokenReply({
      audioBase64,
      mimeType,
      text,
      lang: bar.lang || 'ar-EG',
      allowBrowserTts: Boolean(config.browserTtsFallback),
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

    let handledByRouterInTurn = false;
    const voiceRouter = createVoiceRouter({
      getMode: () => config.voiceMode || 'instant',
      getOutlets: () => store.getState().outlets,
      onTranscript(txt, isFinal) {
        if (pausedForSpeech || isSpeaking()) return;
        if (!isFinal) {
          handledByRouterInTurn = false;
          patchAssistantBar({ statusText: `🎙️ ${txt}`, statusMode: 'listening' });
          return;
        }
        // On final transcript: if deterministic router didn't already fire, send to conversational AI / status analyzer
        queueMicrotask(() => {
          if (pausedForSpeech || isSpeaking()) return;
          if (!handledByRouterInTurn) {
            executeSmartCommand(txt, { conversational: true });
          }
          handledByRouterInTurn = false;
        });
      },
      async onExecute(actions, heard) {
        if (pausedForSpeech || isSpeaking()) return;
        handledByRouterInTurn = true;
        let okCount = 0;
        let lastErr = '';
        for (const act of actions) {
          const r = act.type === 'all'
            ? await setAll(act.state, { silentToast: true })
            : await setOutlet(act.id, act.state, { silentToast: true });
          if (r.ok) okCount++;
          else lastErr = r.reason || r.error || 'تعذر التنفيذ';
        }
        const reply = okCount > 0
          ? (actions[0].type === 'all'
              ? `تم ${actions[0].state ? 'تشغيل' : 'فصل'} جميع المخارج`
              : `تم ${actions[0].state ? 'تشغيل' : 'فصل'} ${actions.map((a) => `مخرج ${a.id}`).join(' و ')}`)
          : lastErr;

        patchAssistantBar({
          statusText: okCount > 0 ? `⚡ ${reply}` : `🚫 ${reply}`,
          statusMode: okCount > 0 ? 'ok' : 'bad'
        });
        addLog(`🎙️ "${heard}" ⬅ ${reply}`, okCount > 0 ? 'ok' : 'bad');
        speakReply(reply);
      }
    });

    voiceEngine = createVoiceEngine({
      lang: config.voiceLang || 'ar-EG',
      onState(isListening) {
        if (pausedForSpeech) return;
        patchAssistantBar({
          listening: Boolean(isListening),
          ...(isListening
            ? { statusText: '🎙️ أستمع الآن... تحدث بأمرك أو سؤالك', statusMode: 'listening' }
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

    patchAssistantBar({
      listening: true,
      speaking: false,
      statusText: '🤖 جاري توصيل Gemini Live (صوت مصري مباشر)...',
      statusMode: 'working'
    });

    try {
      const tokRes = await transport.createLiveVoiceToken();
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
            next.statusText = '🎙️ Gemini Live متصل — اتكلم بالعامية المصرية مباشرة';
            next.statusMode = 'listening';
          }
          patchAssistantBar(next);
        },
        onTranscript(role, chunk) {
          if (role === 'user') {
            liveModelText = '';
            liveUserText = `${liveUserText}${chunk}`.trim();
            patchAssistantBar({ statusText: `🎙️ ${liveUserText}`, statusMode: 'listening' });
          } else if (role === 'model') {
            liveUserText = '';
            liveModelText = `${liveModelText}${chunk}`.trim();
            patchAssistantBar({ statusText: `🤖 Gemini: ${liveModelText}`, statusMode: 'ok' });
          }
        },
        async onToolCall({ name, args }) {
          const result = await transport.executeLiveVoiceAction(name, args);
          if (result?.deviceState) {
            handleTelemetryPayload(result.deviceState, true);
          }
          if (name === 'control_outlet') {
            const label = args?.target === 'all' ? 'كل المخارج' : `مخرج ${args?.target}`;
            const verb = args?.state ? 'تشغيل' : 'فصل';
            addLog(`🤖 Gemini Live: ${verb} ${label}`, result?.ok ? 'ok' : 'bad');
            if (result?.ok) onToast?.(`🤖 تم ${verb} ${label}`, 'ok');
          } else if (name === 'rename_outlet' && result?.ok) {
            addLog(`🤖 Gemini Live: تسمية مخرج ${args?.outlet_id} ⬅ ${args?.name}`, 'ok');
            onToast?.(`✏️ تم حفظ اسم مخرج ${args?.outlet_id}: ${args?.name}`, 'ok');
          }
          return result;
        },
        onError(err) {
          onToast?.(err.message || 'حدث خطأ في المحادثة المباشرة', 'warn');
        },
        onClose() {
          if (liveSession === client) {
            liveSession = null;
          }
          patchAssistantBar({
            listening: false,
            speaking: false,
            ...(liveModelText ? {} : { statusText: '🎙️ تم إنهاء المحادثة المباشرة', statusMode: 'idle' })
          });
        }
      });

      liveSession = client;
      await client.start();
      playConfirmBeep(true, Boolean(config.voiceBeeps));
      addLog('🎙️ بدء محادثة صوتية مباشرة مع Gemini 3.8 Live', 'info');
      return true;
    } catch (err) {
      try { preUnlockedOutputCtx?.close(); } catch (_) {}
      liveSession = null;
      patchAssistantBar({ listening: false, speaking: false });
      addLog(`⚠️ تعذر البث المباشر (${err.message}) — التحويل لتسجيل Gemini الصوتي`, 'warn');
      // Fallback gracefully to tap-to-send Gemini audio recording (without Windows robot speech!)
      await toggleAudioClipRecording();
      return false;
    }
  }

  function toggleMic() {
    if (liveSession) {
      liveSession.stop();
      liveSession = null;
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

    const voiceInfo = store.getState().voiceStatus || {};
    const canTryGeminiLive = Boolean(
      transport?.isBackend &&
      voiceInfo.geminiConfigured !== false &&
      typeof WebSocket !== 'undefined' &&
      navigator.mediaDevices?.getUserMedia
    );

    if (canTryGeminiLive) {
      if (!ensureAuthIfBackend()) return;
      stopSpeaking();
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
    config.voiceLang = next;
    saveConfig(config);
    voiceEngine?.setLang(next);
    patchAssistantBar({ lang: next });
    onToast?.(next === 'ar-EG' ? '🌐 لغة الصوت: العربية (مصر)' : '🌐 Voice Language: English', 'info');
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
    const langShort = (barState.lang || 'ar-EG').startsWith('ar') ? 'ar' : 'en';
    const detectedLang = clean ? (/[\u0600-\u06FF]/.test(clean) ? 'ar' : 'en') : langShort;

    patchAssistantBar({
      busy: true,
      statusText: hasAudio ? '⏳ جاري فهم المقطع الصوتي...' : '⏳ جاري التحليل...',
      statusMode: 'working'
    });

    if (transport?.isBackend) {
      if (!ensureAuthIfBackend()) {
        if (wantListening) {
          wantListening = false;
          pausedForSpeech = false;
          try { voiceEngine?.stop(); } catch (_) {}
        }
        patchAssistantBar({ busy: false, listening: false, statusText: '🔐 سجل الدخول أولاً لإرسال الأوامر الذكية', statusMode: 'bad' });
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

        playConfirmBeep(true, Boolean(config.voiceBeeps));
        const prefix = res.aiPowered
          ? '🤖 Gemini AI'
          : (res.replyAudioBase64 ? '🤖 الصوت الذكي' : '⚡ المحلل السريع');
        const reply = res.feedbackSpeech || res.message || 'تم التنفيذ';

        patchAssistantBar({
          busy: false,
          interactionId: res.resetInteraction ? null : (res.interactionId || barState.interactionId || null),
          statusText: `${prefix}: ${reply}`,
          statusMode: 'ok'
        });
        addLog(`${prefix}: "${res.spoken || clean || '🎤 صوت'}" ⬅ ${reply}`, 'ok');
        onToast?.(reply, 'ok');

        if (res.fallbackUsed || store.getState().voiceStatus?.circuitOpen) {
          transport.fetchVoiceStatus().then((v) => v?.voice && store.patch({ voiceStatus: v.voice })).catch(() => {});
        }

        speakReply(reply, {
          audioBase64: res.replyAudioBase64,
          mimeType: res.replyAudioMimeType
        });
        return true;
      } catch (err) {
        playErrorBeep(Boolean(config.voiceBeeps));
        const rawErr = err.data?.feedbackSpeech || err.message || 'تعذر تنفيذ الأمر';
        const cleanReply = String(rawErr).replace(/^[🚫🚨🔒⚡\s]+/, '').trim() || 'تعذر تنفيذ الأمر';
        patchAssistantBar({ busy: false, statusText: `🚫 ${cleanReply}`, statusMode: 'bad' });
        addLog(`🚫 رفض الأمر الذكي: ${cleanReply}`, 'bad');
        onToast?.(cleanReply, 'bad');
        speakReply(cleanReply, {
          audioBase64: err.data?.replyAudioBase64 || null,
          mimeType: err.data?.replyAudioMimeType || null
        });
        return false;
      }
    }

    // Local fallback when testing in Mock / MQTT direct mode
    const localStatus = formatLocalStatusFallback(clean);
    if (localStatus) {
      playConfirmBeep(true, Boolean(config.voiceBeeps));
      patchAssistantBar({ busy: false, statusText: `⚡ ${localStatus}`, statusMode: 'ok' });
      addLog(`⚡ "${clean}" ⬅ ${localStatus}`, 'ok');
      speakReply(localStatus);
      return true;
    }

    const parsed = parseCommand(clean, { allowFuzzy: true, outlets: store.getState().outlets });
    if (!parsed.actions.length) {
      playErrorBeep(Boolean(config.voiceBeeps));
      const hint = '❓ لم يتم فهم الأمر — جرّب: شغل الراوتر أو الحرارة كام؟';
      patchAssistantBar({ busy: false, statusText: hint, statusMode: 'bad' });
      speakReply('لم أفهم الأمر، جرب شغل الراوتر أو اسأل عن الحرارة');
      return false;
    }

    let okCount = 0;
    let lastErr = '';
    for (const act of parsed.actions) {
      const r = act.type === 'all' ? await setAll(act.state, { silentToast: true }) : await setOutlet(act.id, act.state, { silentToast: true });
      if (r.ok) okCount++;
      else lastErr = r.reason || r.error || 'تعذر التنفيذ';
    }

    const reply = okCount > 0 ? `تم تنفيذ "${clean}"` : lastErr;
    patchAssistantBar({
      busy: false,
      statusText: okCount > 0 ? `✅ ${reply}` : `🚫 ${reply}`,
      statusMode: okCount > 0 ? 'ok' : 'bad'
    });
    speakReply(reply);
    return okCount > 0;
  }

  async function testVoiceAi() {
    if (!transport?.isBackend) {
      onToast?.('اختبار Gemini متاح في وضع Backend فقط (أزل ?mock=1).', 'warn');
      return null;
    }
    if (!ensureAuthIfBackend()) return null;

    const speak = Boolean(store.getState().assistantBar?.voiceReplyEnabled);
    try {
      const res = await transport.testVoiceAi(speak);
      if (res?.voice) store.patch({ voiceStatus: res.voice });
      const msg = `✅ Gemini متصل (${res.model} • ${res.latencyMs}ms${res.ttsOk ? ' + صوت WAV' : ''})`;
      onToast?.(msg, 'ok');
      addLog(`🤖 ${msg}: "${res.replyText}"`, 'ok');
      if (res.replyText) {
        speakReply(res.replyText, { audioBase64: res.audioBase64, mimeType: res.mimeType });
      }
      return res;
    } catch (err) {
      transport.fetchVoiceStatus().then((v) => v?.voice && store.patch({ voiceStatus: v.voice })).catch(() => {});
      const errMsg = err.message || 'تعذر الاتصال بـ Gemini';
      onToast?.(`⚠️ ${errMsg}`, 'bad');
      addLog(`⚠️ اختبار Gemini: ${errMsg}`, 'warn');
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
      onToast?.(`✅ ${summary}`, 'ok');
      addLog(`🤖 اختبار ${platform}: ${summary}`, 'ok');
      return res;
    } catch (err) {
      onToast?.(err.message, 'bad');
      return null;
    }
  }

  async function login(email, password) {
    if (!transport?.isBackend) throw new Error('تسجيل الدخول متاح في وضع Backend فقط.');
    const res = await transport.login(email, password);
    transport.setToken(res.token);
    store.patch({ user: res.user, token: res.token });
    addLog(`✅ تم تسجيل الدخول: ${res.user.name}`, 'ok');
    onToast?.(`مرحباً بك، ${res.user.name}`, 'ok');
    loadBackendLogsAndAnalytics();
    return res;
  }

  async function register(name, email, password) {
    if (!transport?.isBackend) throw new Error('إنشاء الحساب متاح في وضع Backend فقط.');
    const res = await transport.register(name, email, password);
    transport.setToken(res.token);
    store.patch({ user: res.user, token: res.token });
    addLog(`✅ تم إنشاء الحساب: ${res.user.name}`, 'ok');
    onToast?.('تم إنشاء الحساب بنجاح', 'ok');
    loadBackendLogsAndAnalytics();
    return res;
  }

  function logout() {
    if (transport?.setToken) transport.setToken(null);
    store.patch({ user: null, token: null });
    addLog('🔒 تم تسجيل الخروج', 'info');
    onToast?.('🔒 تم تسجيل الخروج', 'info');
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
        onToast?.('✅ تم تحديث نظام التعريفة والحساب بنجاح', 'ok');
        addLog(`💰 تحديث التعريفة: ${res.billingMode === 'egypt_tiers' ? 'شرائح مصر' : `${res.tariffEgp} EGP/kWh`}`, 'info');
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
    onToast?.('✅ تم تحديث نظام التعريفة محلياً', 'ok');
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
    onToast?.('📥 تم تصدير تقرير الطاقة (CSV)', 'ok');
  }

  function clearLogs() {
    store.patch({ logs: [] });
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

  function start() {
    applyTheme(config.theme);
    patchAssistantBar({
      voiceReplyEnabled: config.voiceReply !== false,
      lang: config.voiceLang || 'ar-EG'
    });
    connectTransport();

    clearInterval(watchdogTimer);
    watchdogTimer = setInterval(() => {
      const st = store.getState();
      if (st.isOnline && st.lastHeartbeatMs > 0 && Date.now() - st.lastHeartbeatMs > 20000) {
        store.patch({ isOnline: false, connectionMode: 'offline' });
        addLog('⚠️ انتهى نبض الـ ESP32 (> 20 ثانية)', 'warn');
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
      if (document.visibilityState === 'visible' && transport?.isConnected()) {
        requestSync();
      }
    });
  }

  return {
    start,
    getConfig: () => config,
    applyTheme,
    toggleTheme,
    reconnect: connectTransport,
    updateConfigAndReconnect,
    resetToDefaults,
    setVoiceConfig,
    setOutlet,
    setAll,
    updateOutletMeta,
    setSchedule,
    setTimer,
    resetEnergy,
    requestSync,
    switchDevice,
    unlockSafety,
    sequentialRestore,
    executeSmartCommand,
    toggleMic,
    toggleVoiceReply,
    toggleVoiceLang,
    testVoiceAi,
    simulateAssistant,
    login,
    register,
    logout,
    clearLogs,
    refreshAnalytics,
    updateBillingConfig,
    setChartRange,
    exportEnergyCsv,
    addLog
  };
}
