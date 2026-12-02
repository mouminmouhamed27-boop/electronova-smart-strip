/**
 * Reactive UI Renderer (subscribes to Store and updates DOM safely via textContent)
 */

import { store } from '../core/store.js';
import { STRINGS } from '../strings.js';
import {
  isOverheatLocked,
  isOverloadLocked,
  isSensorFaultLocked,
  isOvercurrentLatched,
  isDeviceReady
} from '../core/safety.js';
import { renderPowerChart } from './chart.js';
import { patchOutletCards } from './outletCards.js';
import { renderEnergyView } from './energyView.js';

const RING_CIRCUMFERENCE = 2 * Math.PI * 24;

function initQuickTiles(controller) {
  const wrap = document.getElementById('quickTiles');
  if (!wrap) return;
  wrap.innerHTML = [1, 2, 3, 4].map((id) => `
    <button id="quickTile${id}" class="quick-tile" type="button" aria-label="تبديل سريع لمخرج ${id}">
      <div>
        <div id="quickTileTitle${id}" class="quick-tile-title">مخرج ${id}</div>
        <div id="quickTileMeta${id}" class="quick-tile-meta num">0 W</div>
      </div>
      <span id="quickTileDot${id}" class="dot"></span>
    </button>
  `).join('');

  [1, 2, 3, 4].forEach((id) => {
    const btn = document.getElementById(`quickTile${id}`);
    btn?.addEventListener('click', () => {
      const o = store.getState().outlets.find((item) => item.id === id);
      controller.setOutlet(id, !(o?.state), { shakeTarget: `quick-${id}` });
    });
  });
}

function renderLogs(logs) {
  const box = document.getElementById('logConsole');
  if (!box) return;
  box.innerHTML = '';

  if (logs.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'log-info';
    empty.textContent = '> في انتظار أحداث النظام...';
    box.appendChild(empty);
    return;
  }

  logs.forEach((entry) => {
    const row = document.createElement('div');
    row.className = 'log-row';

    const msgSpan = document.createElement('span');
    msgSpan.className = `log-${entry.level || 'info'}`;
    msgSpan.textContent = entry.text;

    const timeSpan = document.createElement('span');
    timeSpan.className = 'num';
    timeSpan.style.fontSize = '0.68rem';
    timeSpan.style.color = 'var(--mute)';
    timeSpan.style.flexShrink = '0';
    timeSpan.textContent = entry.time || '';

    row.appendChild(msgSpan);
    row.appendChild(timeSpan);
    box.appendChild(row);
  });

  box.scrollTop = box.scrollHeight;
}

export function triggerShake(targetKey) {
  let el = null;
  if (targetKey === 'master-on') el = document.getElementById('btnMasterOn');
  else if (String(targetKey).startsWith('outlet-')) el = document.getElementById(`cardOutlet${targetKey.split('-')[1]}`);
  else if (String(targetKey).startsWith('quick-')) el = document.getElementById(`quickTile${targetKey.split('-')[1]}`);
  if (!el) return;
  el.classList.remove('shake-lock');
  void el.offsetWidth;
  el.classList.add('shake-lock');
}

export function initRenderer(controller) {
  initQuickTiles(controller);

  document.getElementById('espChip')?.addEventListener('click', () => controller.requestSync());
  document.getElementById('btnRetrySyncBanner')?.addEventListener('click', () => controller.requestSync());
  document.getElementById('cloudChip')?.addEventListener('click', () => controller.reconnect());
  document.getElementById('btnMasterOn')?.addEventListener('click', () => controller.setAll(true));
  document.getElementById('btnClearLogs')?.addEventListener('click', () => controller.clearLogs());
  document.getElementById('btnSequentialRestore')?.addEventListener('click', () => controller.sequentialRestore());
  document.getElementById('btnRefreshAnalytics')?.addEventListener('click', () => controller.refreshAnalytics());
  document.getElementById('btnExportEnergyCsv')?.addEventListener('click', () => controller.exportEnergyCsv());

  document.querySelectorAll('.range-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      controller.setChartRange(btn.dataset.range || '30');
    });
  });

  let lastLogsRef = null;
  let lastHistoryRef = null;
  let lastChartRange = '30';

  function render(state) {
    // 1. Theme Sync
    const isLight = state.theme === 'light';
    document.documentElement.setAttribute('data-theme', state.theme);
    const metaTheme = document.getElementById('metaThemeColor');
    if (metaTheme) metaTheme.setAttribute('content', isLight ? '#f1f5f9' : '#07101f');
    const themeIcon = document.getElementById('iconThemeTopbar');
    if (themeIcon) themeIcon.className = isLight ? 'fa-solid fa-moon' : 'fa-solid fa-sun';
    const settingsThemeTxt = document.getElementById('settingsThemeText');
    if (settingsThemeTxt) settingsThemeTxt.textContent = isLight ? 'فاتح (Light)' : 'داكن (Dark)';

    // 2. Topbar Badges & Chips
    const transportBadge = document.getElementById('activeTransportBadge');
    if (transportBadge) transportBadge.textContent = state.transportType.toUpperCase();

    const clockEl = document.getElementById('espClock');
    if (clockEl) clockEl.textContent = state.espTime || '--:--:--';
    const ntpBadge = document.getElementById('ntpBadge');
    if (ntpBadge) ntpBadge.classList.toggle('hidden', !state.ntpSynced);

    const devEl = document.getElementById('activeDeviceId');
    if (devEl) devEl.textContent = state.deviceId || 'EN_SIM1';

    const espChip = document.getElementById('espChip');
    const espText = document.getElementById('espStatusText');
    if (espChip && espText) {
      espChip.className = state.isOnline ? 'chip chip-ok' : 'chip chip-bad';
      const modeTag = state.connectionMode === 'ws' ? ' (WSS 443)' : state.connectionMode === 'mqtt' ? ' (MQTT)' : '';
      espText.textContent = state.isOnline
        ? `${STRINGS.espOnline}${modeTag}`
        : state.lastHeartbeatMs === 0
          ? STRINGS.espWaiting
          : STRINGS.espOffline;
    }

    const cloudChip = document.getElementById('cloudChip');
    const cloudText = document.getElementById('cloudStatusText');
    if (cloudChip && cloudText) {
      const clsMap = { connected: 'chip chip-ok', connecting: 'chip chip-warn', disconnected: 'chip chip-bad' };
      const txtMap = { connected: STRINGS.cloudConnected, connecting: STRINGS.cloudConnecting, disconnected: STRINGS.cloudDisconnected };
      cloudChip.className = clsMap[state.cloudStatus] || 'chip';
      cloudText.textContent = txtMap[state.cloudStatus] || state.cloudStatus;
    }

    // 3. Auth UI Sync
    const authLabel = document.getElementById('authLabelTopbar');
    const authIcon = document.getElementById('authIconTopbar');
    const btnAuthTopbar = document.getElementById('btnAuthTopbar');
    const accName = document.getElementById('settingsAccountName');
    const accEmail = document.getElementById('settingsAccountEmail');
    const btnAuthSettings = document.getElementById('btnAuthSettings');
    if (state.user) {
      if (authLabel) authLabel.textContent = state.user.name;
      if (authIcon) authIcon.className = 'fa-solid fa-user-check';
      if (btnAuthTopbar) {
        btnAuthTopbar.className = 'chip chip-ok';
        btnAuthTopbar.title = `بيانات الحساب (${state.user.name})`;
      }
      if (accName) accName.textContent = state.user.name;
      if (accEmail) accEmail.textContent = state.user.email;
      if (btnAuthSettings) btnAuthSettings.textContent = 'تسجيل خروج';
    } else {
      if (authLabel) authLabel.textContent = 'دخول';
      if (authIcon) authIcon.className = 'fa-solid fa-user-lock';
      if (btnAuthTopbar) {
        btnAuthTopbar.className = 'chip';
        btnAuthTopbar.title = 'تسجيل الدخول أو إنشاء حساب';
      }
      if (accName) accName.textContent = 'زائر (غير مسجل)';
      if (accEmail) accEmail.textContent = state.transportType === 'backend' ? 'سجل دخولك للتحكم عبر الـ Backend' : `تعمل بوضع ${state.transportType}`;
      if (btnAuthSettings) btnAuthSettings.textContent = 'تسجيل دخول';
    }

    // 4. Safety Banner & Offline Status Banner
    const sensorFault = isSensorFaultLocked(state.safety);
    const overheat = isOverheatLocked(state.safety);
    const latched = isOvercurrentLatched(state.safety);
    const overload = isOverloadLocked(state.safety);
    const banner = document.getElementById('alertBanner');
    const bannerMsg = document.getElementById('alertBannerMsg');
    const bannerIcon = document.getElementById('alertBannerIcon');
    const bannerActions = document.getElementById('alertBannerActions');
    if (banner && bannerMsg) {
      banner.classList.remove('hidden', 'banner-warn');
      let bannerVisible = true;
      if (sensorFault) {
        if (bannerIcon) bannerIcon.className = 'fa-solid fa-plug-circle-exclamation';
        bannerMsg.textContent = STRINGS.sensorFaultBanner;
      } else if (overheat) {
        if (bannerIcon) bannerIcon.className = 'fa-solid fa-temperature-high';
        bannerMsg.textContent = STRINGS.overheatBanner;
      } else if (latched) {
        if (bannerIcon) bannerIcon.className = 'fa-solid fa-lock';
        bannerMsg.textContent = STRINGS.latchedBanner;
      } else if (overload) {
        if (bannerIcon) bannerIcon.className = 'fa-solid fa-bolt';
        bannerMsg.textContent = STRINGS.overloadBanner(state.safety.alert);
      } else if (state.safety.isVoltageFault) {
        banner.classList.add('banner-warn');
        if (bannerIcon) bannerIcon.className = 'fa-solid fa-wave-square';
        bannerMsg.textContent = STRINGS.voltageBanner(Number(state.safety.volts || 0));
      } else {
        banner.classList.add('hidden');
        bannerVisible = false;
      }
      banner.setAttribute('aria-hidden', String(!bannerVisible));
      if (bannerActions) {
        bannerActions.classList.toggle('hidden', state.transportType !== 'backend');
      }
    }

    const ready = isDeviceReady(state);
    const offlineBanner = document.getElementById('offlineBanner');
    const offlineBannerText = document.getElementById('offlineBannerText');
    if (offlineBanner && offlineBannerText) {
      offlineBanner.classList.toggle('hidden', ready);
      offlineBanner.setAttribute('aria-hidden', String(ready));
      if (!ready) {
        const hb = Number(state.lastHeartbeatMs || 0);
        if (hb > 0) {
          const mins = Math.max(0, Math.floor((Date.now() - hb) / 60000));
          const ago = mins === 0 ? 'أقل من دقيقة' : `منذ ${mins} دقيقة`;
          offlineBannerText.textContent = `المشترك غير متصل — آخر تحديث ${ago} (تم تعطيل أزرار التشغيل لحمايتك)`;
        } else if (state.cloudStatus !== 'connected') {
          offlineBannerText.textContent = 'جاري الاتصال بخادم ElectroNova — في انتظار استلام حالة المشترك...';
        } else {
          offlineBannerText.textContent = 'المشترك غير متصل حالياً — قم بتوصيل ESP32 بالكهرباء والإنترنت لتفعيل التحكم.';
        }
      }
    }

    // 5. KPI Cards
    const hasTempData = state.isOnline || state.lastHeartbeatMs > 0;
    const temp = Number(state.safety.temperatureC ?? 25);
    const tempPct = hasTempData ? Math.min(100, Math.max(0, (temp / 65) * 100)) : 0;
    const tempColor = !hasTempData
      ? 'var(--mute)'
      : (temp >= 65 ? 'var(--danger)' : temp >= 55 ? 'var(--warn)' : 'var(--accent-2)');
    const kpiTemp = document.getElementById('kpiTemp');
    const kpiTempUnit = document.getElementById('kpiTempUnit');
    if (kpiTemp) {
      if (!hasTempData) {
        kpiTemp.textContent = 'غير متصل';
        kpiTemp.style.fontSize = '1.05rem';
        kpiTemp.style.color = 'var(--mute)';
        kpiTempUnit?.classList.add('hidden');
      } else {
        kpiTemp.textContent = sensorFault && state.safety.isTempSensorFault ? 'ERR' : temp.toFixed(1);
        kpiTemp.style.fontSize = '';
        kpiTemp.style.color = '';
        kpiTempUnit?.classList.remove('hidden');
      }
    }
    const barTemp = document.getElementById('barTemp');
    barTemp.style.width = `${tempPct}%`;
    barTemp.style.background = tempColor;
    const ringTemp = document.getElementById('ringTemp');
    if (ringTemp) {
      ringTemp.style.strokeDashoffset = (RING_CIRCUMFERENCE * (1 - tempPct / 100)).toFixed(1);
      ringTemp.style.stroke = tempColor;
    }

    const amps = Number(state.safety.totalAmps || 0);
    const ampsColor = amps > 15.0 ? 'var(--danger)' : amps >= 12.8 ? 'var(--warn)' : 'var(--accent)';
    const kpiAmps = document.getElementById('kpiAmps');
    kpiAmps.textContent = sensorFault && state.safety.isCurrentSensorFault ? 'ERR' : amps.toFixed(1);
    kpiAmps.style.color = ampsColor;
    const barAmps = document.getElementById('barAmps');
    barAmps.style.width = `${Math.min(100, (amps / 16) * 100)}%`;
    barAmps.style.background = ampsColor;

    document.getElementById('kpiWatts').textContent = Math.round(state.safety.totalWatts || 0);
    const volts = Number(state.safety.volts ?? 220);
    const voltsEl = document.getElementById('kpiVolts');
    voltsEl.textContent = `${volts.toFixed(1)}V AC`;
    voltsEl.style.color = state.safety.isVoltageFault ? 'var(--danger)' : 'var(--accent)';

    document.getElementById('kpiKwh').textContent = Number(state.safety.totalKwh || 0).toFixed(3);
    document.getElementById('kpiCost').textContent = Number(state.safety.costEgp || 0).toFixed(2);
    document.getElementById('kpiTariff').textContent = `${Number(state.tariffEgp || 1.25).toFixed(2)} EGP/kWh`;

    // 6. Master ON / OFF lock UI
    const btnMasterOn = document.getElementById('btnMasterOn');
    const btnMasterOff = document.getElementById('btnMasterOff');
    const iconMasterOn = document.getElementById('iconMasterOn');
    const labelMasterOn = document.getElementById('labelMasterOn');
    if (btnMasterOn && btnMasterOff) {
      btnMasterOn.disabled = !ready || sensorFault || overheat || latched || overload;
      btnMasterOff.disabled = !ready;
    }

    if (!ready) {
      btnMasterOn.className = 'btn btn-locked';
      iconMasterOn.className = 'fa-solid fa-plug-circle-xmark';
      labelMasterOn.textContent = 'بانتظار ESP32';
      btnMasterOff.className = 'btn btn-locked';
    } else if (sensorFault) {
      btnMasterOn.className = 'btn btn-locked';
      iconMasterOn.className = 'fa-solid fa-triangle-exclamation';
      labelMasterOn.textContent = STRINGS.masterOnSensorFault;
      btnMasterOff.className = 'btn btn-danger';
    } else if (overheat) {
      btnMasterOn.className = 'btn btn-locked';
      iconMasterOn.className = 'fa-solid fa-lock';
      labelMasterOn.textContent = STRINGS.masterOnOverheat;
      btnMasterOff.className = 'btn btn-danger';
    } else if (latched) {
      btnMasterOn.className = 'btn btn-locked';
      iconMasterOn.className = 'fa-solid fa-lock';
      labelMasterOn.textContent = STRINGS.masterOnLatched;
      btnMasterOff.className = 'btn btn-danger';
    } else if (overload) {
      btnMasterOn.className = 'btn btn-locked';
      iconMasterOn.className = 'fa-solid fa-bolt';
      labelMasterOn.textContent = STRINGS.masterOnOverload;
      btnMasterOff.className = 'btn btn-danger';
    } else {
      btnMasterOn.className = 'btn btn-success';
      iconMasterOn.className = 'fa-solid fa-power-off';
      labelMasterOn.textContent = STRINGS.masterOnNormal;
      btnMasterOff.className = 'btn btn-danger';
    }

    // 7. Quick Outlet Tiles
    state.outlets.forEach((o) => {
      const tile = document.getElementById(`quickTile${o.id}`);
      const title = document.getElementById(`quickTileTitle${o.id}`);
      const meta = document.getElementById(`quickTileMeta${o.id}`);
      const dot = document.getElementById(`quickTileDot${o.id}`);
      if (!tile) return;
      tile.disabled = !ready;
      if (title) title.textContent = o.name ? o.name.split('/')[0].trim() : `مخرج ${o.id}`;
      tile.classList.remove('tile-on', 'tile-locked');
      if (!ready) {
        tile.classList.add('tile-locked');
        dot.style.background = 'var(--mute)';
        if (meta) meta.textContent = 'غير متصل';
      } else if (o.state) {
        tile.classList.add('tile-on');
        dot.style.background = 'var(--accent-2)';
        if (meta) meta.textContent = `${Math.round(o.currentWatts || 0)}W`;
      } else if (sensorFault || overheat || latched || overload) {
        tile.classList.add('tile-locked');
        dot.style.background = 'var(--danger)';
        if (meta) meta.textContent = 'محظور';
      } else {
        dot.style.background = 'var(--mute)';
        if (meta) meta.textContent = 'OFF';
      }
    });

    // 8. SVG Chart & Logs
    const activeRange = state.chartRange || '30';
    document.querySelectorAll('.range-pill').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.range === activeRange);
    });
    if (state.history !== lastHistoryRef || activeRange !== lastChartRange) {
      lastHistoryRef = state.history;
      lastChartRange = activeRange;
      renderPowerChart(state.history, activeRange);
    }
    if (state.logs !== lastLogsRef) {
      lastLogsRef = state.logs;
      renderLogs(state.logs);
    }

    // 9. Outlets & Energy screens
    patchOutletCards(state);
    renderEnergyView(state);

    // 10. Floating Voice Conversation Dock & Gemini AI Status
    const micBtn = document.getElementById('btnVoiceMic');
    const micIcon = document.getElementById('iconVoiceMic');
    const micLabel = document.getElementById('labelVoiceMic');
    const speakBtn = document.getElementById('btnVoiceSpeakToggle');
    const speakIcon = document.getElementById('iconVoiceSpeak');
    const langLabel = document.getElementById('labelVoiceLang');
    const statusHint = document.getElementById('assistantStatusHint');
    const bar = state.assistantBar || {};
    const voiceInfo = state.voiceStatus || {};

    if (micBtn && micIcon) {
      micBtn.className = bar.listening ? 'voice-mic-btn live' : (bar.speaking ? 'voice-mic-btn live-ok' : 'voice-mic-btn');
      micIcon.className = bar.listening ? 'fa-solid fa-stop' : (bar.speaking ? 'fa-solid fa-waveform-lines fa-beat' : 'fa-solid fa-microphone');
      if (micLabel) {
        micLabel.textContent = bar.listening ? 'إيقاف' : (bar.speaking ? 'يتحدث' : 'تحدّث');
      }
    }
    if (speakBtn && speakIcon) {
      const spOn = bar.voiceReplyEnabled !== false;
      speakBtn.className = spOn ? 'chip chip-icon chip-ok' : 'chip chip-icon';
      speakIcon.className = spOn ? 'fa-solid fa-volume-high' : 'fa-solid fa-volume-xmark';
    }
    if (langLabel) {
      langLabel.textContent = (bar.lang || 'ar-EG').startsWith('ar') ? 'ع' : 'EN';
    }

    if (statusHint && bar.statusText) {
      statusHint.textContent = bar.statusText;
      statusHint.className = `assistant-status ${bar.statusMode || ''}`;
    }

    const notifyBadge = document.getElementById('settingsNotifyBadge');
    if (notifyBadge) {
      const n = state.notifications || {};
      notifyBadge.className = n.anyEnabled ? 'badge badge-p1' : 'badge badge-p2';
      notifyBadge.textContent = n.telegramEnabled ? 'Telegram مفعّل' : (n.webhookEnabled ? 'Webhook مفعّل' : 'اختياري عبر السيرفر');
    }

    const voiceAiBadge = document.getElementById('settingsVoiceAiBadge');
    const voiceAiHint = document.getElementById('settingsVoiceAiHint');
    if (voiceAiBadge) {
      if (voiceInfo.geminiConfigured && !voiceInfo.circuitOpen) {
        voiceAiBadge.className = 'badge badge-p1';
        voiceAiBadge.textContent = 'المساعد الذكي المتقدم مفعّل (صوت مصري)';
        if (voiceAiHint) {
          voiceAiHint.textContent = voiceInfo.lastError
            ? `تنبيه مؤقت في الاتصال: جارٍ التبديل للمحلل المدمج تلقائياً.`
            : `متصل وجاهز للفهم السياقي والنطق باللهجة المصرية الطبيعية.`;
        }
      } else if (voiceInfo.circuitOpen) {
        voiceAiBadge.className = 'badge badge-p3';
        voiceAiBadge.textContent = 'تباطؤ شبكة ⬅ المحلل المدمج نشط فوراً';
        if (voiceAiHint) {
          const sec = Math.ceil((voiceInfo.cooldownRemainingMs || 0) / 1000);
          voiceAiHint.textContent = `سيتم إعادة محاولة الاتصال بالمساعد المتقدم بعد ${sec} ثانية.`;
        }
      } else {
        voiceAiBadge.className = 'badge badge-p2';
        voiceAiBadge.textContent = 'المحلل الصوتي المدمج';
        if (voiceAiHint) {
          voiceAiHint.textContent = 'المساعد الصوتي المتقدم غير مفعّل حالياً على السيرفر — المحلل الصوتي المدمج يعمل بكفاءة للأوامر الأساسية.';
        }
      }
    }

    const diagConn = document.getElementById('diagConnMode');
    const diagIp = document.getElementById('diagIp');
    const diagRssi = document.getElementById('diagRssi');
    const diagFw = document.getElementById('diagFw');
    const diagLastTrip = document.getElementById('diagLastTrip');
    const d = state.diagnostics || {};
    if (diagConn) diagConn.textContent = state.isOnline ? (state.connectionMode === 'ws' ? 'WSS Port 443 (/ws/device)' : 'EMQX MQTT TLS') : 'Offline';
    if (diagIp) diagIp.textContent = d.ip || '--';
    if (diagRssi) diagRssi.textContent = d.rssi !== null && d.rssi !== undefined ? `${d.rssi} dBm` : '--';
    if (diagFw) diagFw.textContent = d.firmwareVersion || '--';
    if (diagLastTrip) diagLastTrip.textContent = d.lastTripReason || state.safety.lastTripReason || 'لا يوجد فصل أمان';
  }

  store.subscribe(render);
  render(store.getState());
}
