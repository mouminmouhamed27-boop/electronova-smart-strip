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

const ACTIVITY_META = {
  cmd: { cls: 'act-cmd', icon: 'fa-bolt' },
  alert: { cls: 'act-alert', icon: 'fa-triangle-exclamation' },
  error: { cls: 'act-error', icon: 'fa-circle-xmark' },
  ok: { cls: 'act-ok', icon: 'fa-circle-check' },
  info: { cls: 'act-info', icon: 'fa-circle-info' }
};

function formatRelativeTime(ts, fallbackTime = '') {
  if (!ts || !Number.isFinite(ts)) return fallbackTime || 'غير متاح';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 5) return 'الآن';
  if (diffSec < 60) return `منذ ${diffSec} ث`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `منذ ${mins} د`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `منذ ${hours} س`;
  return `منذ ${Math.floor(hours / 24)} ي`;
}

function formatDuration(sec) {
  const n = Math.max(0, Math.floor(Number(sec) || 0));
  if (!n) return '--';
  const h = String(Math.floor(n / 3600)).padStart(2, '0');
  const m = String(Math.floor((n % 3600) / 60)).padStart(2, '0');
  const s = String(n % 60).padStart(2, '0');
  return `${h}:${m}:${s}`;
}

function initQuickTiles(controller) {
  const wrap = document.getElementById('quickTiles');
  if (!wrap) return;
  wrap.innerHTML = [1, 2, 3, 4].map((id) => `
    <button id="quickTile${id}" class="quick-tile" type="button" aria-label="تبديل سريع لمخرج ${id}">
      <div>
        <div id="quickTileTitle${id}" class="quick-tile-title">مخرج ${id}</div>
        <div id="quickTileMeta${id}" class="quick-tile-meta num">0 W</div>
      </div>
      <div style="display:flex;align-items:center;gap:6px">
        <i id="quickTileLock${id}" class="fa-solid fa-lock hidden" style="font-size:.7rem;color:var(--mute)" aria-hidden="true"></i>
        <span id="quickTileDot${id}" class="dot"></span>
      </div>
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

function renderSystemHealthCard(state, ready, safetyFlags) {
  const d = state.diagnostics || {};
  const cloudEl = document.getElementById('sysHealthCloud');
  const espEl = document.getElementById('sysHealthEsp');
  const lastSeenEl = document.getElementById('sysHealthLastSeen');
  const rssiEl = document.getElementById('sysHealthRssi');
  const fwEl = document.getElementById('sysHealthFw');
  const uptimeEl = document.getElementById('sysHealthUptime');

  if (cloudEl) {
    cloudEl.textContent = state.cloudStatus === 'connected' ? 'متصل' : (state.cloudStatus === 'connecting' ? 'يتصل...' : 'منقطع');
    cloudEl.style.color = state.cloudStatus === 'connected' ? 'var(--accent-2)' : 'var(--warn)';
  }
  if (espEl) {
    espEl.textContent = state.isOnline ? `متصل (${(state.connectionMode || 'ws').toUpperCase()})` : (state.lastHeartbeatMs === 0 ? 'بانتظار التوصيل' : 'غير متصل');
    espEl.style.color = state.isOnline ? 'var(--accent-2)' : 'var(--warn)';
  }
  if (lastSeenEl) {
    lastSeenEl.textContent = state.isOnline
      ? 'متصل الآن'
      : (state.lastHeartbeatMs > 0 ? formatRelativeTime(state.lastHeartbeatMs) : 'لم يتصل بعد');
  }
  if (rssiEl) {
    if (d.rssi !== null && d.rssi !== undefined) {
      const quality = d.rssi >= -60 ? 'ممتازة' : (d.rssi >= -75 ? 'جيدة' : 'ضعيفة');
      rssiEl.textContent = `${quality} (${d.rssi} dBm)`;
    } else {
      rssiEl.textContent = '--';
    }
  }
  if (fwEl) fwEl.textContent = d.firmwareVersion || '--';
  if (uptimeEl) {
    let upSec = Number(d.uptimeSec || 0);
    if (!upSec && state.isOnline && d.connectedAt) {
      const started = Date.parse(d.connectedAt);
      if (Number.isFinite(started)) upSec = Math.max(1, Math.floor((Date.now() - started) / 1000));
    }
    uptimeEl.textContent = state.isOnline ? formatDuration(upSec) : '--';
  }

  // Part 2: Active real safety alerts only (max 3)
  const alerts = [];
  if (safetyFlags.sensorFault) alerts.push({ text: 'عطل في حساس الحرارة أو التيار (SENSOR_FAULT)', warn: false });
  if (safetyFlags.overheat) alerts.push({ text: `حماية الحرارة مفعّلة (${Number(state.safety.temperatureC || 0).toFixed(1)}°C ≥ 65°C)`, warn: false });
  if (safetyFlags.latched) alerts.push({ text: 'قفل دائم للتيار الزائد (3 فصلات متتالية)', warn: false });
  else if (safetyFlags.overload) alerts.push({ text: `تخفيف أحمال لزيادة التيار (${Number(state.safety.totalAmps || 0).toFixed(1)}A > 16A)`, warn: true });
  if (state.safety?.isVoltageFault) alerts.push({ text: `جهد الشبكة خارج النطاق (${Number(state.safety.volts || 0).toFixed(0)}V)`, warn: true });

  const countBadge = document.getElementById('sysActiveAlertsCount');
  const alertsWrap = document.getElementById('sysActiveAlertsList');
  if (countBadge) {
    countBadge.textContent = String(alerts.length);
    countBadge.className = alerts.length > 0 ? 'badge badge-p4 num' : 'badge badge-p1 num';
  }
  if (alertsWrap) {
    alertsWrap.innerHTML = '';
    if (alerts.length === 0) {
      const safe = document.createElement('div');
      safe.className = 'alert-safe-empty';
      safe.innerHTML = '<i class="fa-solid fa-circle-check"></i><span>الوضع آمن — لا توجد تنبيهات نشطة</span>';
      alertsWrap.appendChild(safe);
    } else {
      alerts.slice(0, 3).forEach((al) => {
        const item = document.createElement('div');
        item.className = `alert-mini-item${al.warn ? ' warn' : ''}`;
        const ic = document.createElement('i');
        ic.className = 'fa-solid fa-triangle-exclamation';
        const txt = document.createElement('span');
        txt.textContent = al.text;
        item.appendChild(ic);
        item.appendChild(txt);
        alertsWrap.appendChild(item);
      });
    }
  }

  // Part 3: Load Protection P1 -> P4
  const prioWrap = document.getElementById('sysLoadProtectionList');
  if (prioWrap) {
    prioWrap.innerHTML = '';
    const lastTrips = d.outletLastTrips || {};
    const sorted = [...(state.outlets || [])].sort((a, b) => (a.priority || a.id) - (b.priority || b.id));
    sorted.forEach((o) => {
      const row = document.createElement('div');
      row.className = 'prio-row';

      const top = document.createElement('div');
      top.className = 'prio-row-top';

      const left = document.createElement('span');
      const pNum = o.priority || o.id;
      const badgeCls = pNum === 1 ? 'badge-p1' : pNum === 2 ? 'badge-p2' : pNum === 3 ? 'badge-p3' : 'badge-p4';
      const prioTag = document.createElement('span');
      prioTag.className = `badge ${badgeCls} num`;
      prioTag.textContent = `P${pNum}`;
      const nameSpan = document.createElement('span');
      nameSpan.textContent = ` ${o.name ? o.name.split('/')[0].trim() : `مخرج ${o.id}`}`;
      left.appendChild(prioTag);
      left.appendChild(nameSpan);

      const stBadge = document.createElement('span');
      stBadge.className = 'num';
      stBadge.style.fontSize = '0.7rem';
      if (!ready) {
        stBadge.textContent = 'غير متصل';
        stBadge.style.color = 'var(--mute)';
      } else if (o.state) {
        stBadge.textContent = `يعمل (${Math.round(o.currentWatts || 0)}W)`;
        stBadge.style.color = 'var(--accent-2)';
      } else {
        stBadge.textContent = 'مغلق';
        stBadge.style.color = 'var(--dim)';
      }

      top.appendChild(left);
      top.appendChild(stBadge);
      row.appendChild(top);

      const trip = lastTrips[o.id];
      const tripNote = document.createElement('div');
      tripNote.className = 'prio-trip-note';
      if (trip?.reason) {
        const atMs = trip.at ? Date.parse(trip.at) : null;
        tripNote.textContent = `آخر فصل تلقائي: ${trip.reason}${atMs ? ` (${formatRelativeTime(atMs)})` : ''}`;
        tripNote.style.color = 'var(--warn)';
      } else {
        tripNote.textContent = o.isProtected || pNum === 1
          ? 'محمي من الفصل التلقائي للأحمال'
          : 'لا يوجد فصل تلقائي مسجل';
      }
      row.appendChild(tripNote);
      prioWrap.appendChild(row);
    });
  }
}

function renderActivityDrawer(state) {
  const bellBadge = document.getElementById('bellBadge');
  if (bellBadge) {
    const unread = Number(state.unreadLogs || 0);
    bellBadge.textContent = unread > 99 ? '99+' : String(unread);
    bellBadge.classList.toggle('hidden', unread <= 0);
  }

  const backdrop = document.getElementById('activityDrawerBackdrop');
  if (backdrop) {
    const isOpen = Boolean(state.activityDrawerOpen);
    backdrop.classList.toggle('hidden', !isOpen);
    backdrop.setAttribute('aria-hidden', String(!isOpen));
  }

  const activeFilter = state.activityFilter || 'all';
  document.querySelectorAll('#activityFilterBar [data-filter]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.filter === activeFilter);
  });

  const list = document.getElementById('activityDrawerList');
  if (!list) return;
  list.innerHTML = '';

  const filtered = (state.logs || [])
    .filter((entry) => activeFilter === 'all' || entry.category === activeFilter)
    .slice()
    .reverse();

  if (filtered.length === 0) {
    const empty = document.createElement('div');
    empty.style.padding = '24px 12px';
    empty.style.textAlign = 'center';
    empty.style.color = 'var(--mute)';
    empty.textContent = 'لا توجد أحداث ضمن هذا الفلتر حالياً.';
    list.appendChild(empty);
    return;
  }

  filtered.forEach((entry) => {
    const styleKey = entry.level === 'ok'
      ? 'ok'
      : entry.category === 'alert'
        ? 'alert'
        : entry.category === 'error'
          ? 'error'
          : entry.category === 'cmd'
            ? 'cmd'
            : 'info';
    const meta = ACTIVITY_META[styleKey] || ACTIVITY_META.info;

    const item = document.createElement('div');
    item.className = `act-item ${meta.cls}`;

    const iconWrap = document.createElement('div');
    iconWrap.className = 'act-icon';
    const ic = document.createElement('i');
    ic.className = `fa-solid ${meta.icon}`;
    iconWrap.appendChild(ic);

    const body = document.createElement('div');
    body.className = 'act-body';

    const top = document.createElement('div');
    top.className = 'act-top';

    const txt = document.createElement('span');
    txt.className = 'act-text';
    txt.textContent = entry.text;
    top.appendChild(txt);

    if ((entry.count || 1) > 1) {
      const cnt = document.createElement('span');
      cnt.className = 'act-badge-count num';
      cnt.textContent = `×${entry.count}`;
      top.appendChild(cnt);
    }

    const metaRow = document.createElement('div');
    metaRow.className = 'act-meta';

    const timeSpan = document.createElement('span');
    timeSpan.className = 'num';
    timeSpan.textContent = formatRelativeTime(entry.ts, entry.time);
    timeSpan.title = entry.time || '';
    metaRow.appendChild(timeSpan);

    if (entry.userName) {
      const userPill = document.createElement('span');
      userPill.className = 'act-pill';
      userPill.textContent = `👤 ${entry.userName}`;
      metaRow.appendChild(userPill);
    }

    if (entry.source) {
      const srcPill = document.createElement('span');
      srcPill.className = 'act-pill';
      srcPill.textContent = entry.source;
      metaRow.appendChild(srcPill);
    }

    body.appendChild(top);
    body.appendChild(metaRow);
    item.appendChild(iconWrap);
    item.appendChild(body);
    list.appendChild(item);
  });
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
  document.getElementById('btnBellLogs')?.addEventListener('click', () => controller.setActivityDrawerOpen(true));
  document.getElementById('btnOpenLogsFromHealth')?.addEventListener('click', () => controller.setActivityDrawerOpen(true));
  document.getElementById('btnCloseActivityDrawer')?.addEventListener('click', () => controller.setActivityDrawerOpen(false));
  document.getElementById('activityDrawerBackdrop')?.addEventListener('click', (e) => {
    if (e.target === e.currentTarget) controller.setActivityDrawerOpen(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && store.getState().activityDrawerOpen) {
      controller.setActivityDrawerOpen(false);
    }
  });
  document.querySelectorAll('#activityFilterBar [data-filter]').forEach((btn) => {
    btn.addEventListener('click', () => controller.setActivityFilter(btn.dataset.filter || 'all'));
  });
  document.getElementById('btnSequentialRestore')?.addEventListener('click', () => controller.sequentialRestore());
  document.getElementById('btnRefreshAnalytics')?.addEventListener('click', () => controller.refreshAnalytics());
  document.getElementById('btnExportEnergyCsv')?.addEventListener('click', () => controller.exportEnergyCsv());

  document.querySelectorAll('.range-pill[data-range]').forEach((btn) => {
    btn.addEventListener('click', () => {
      controller.setChartRange(btn.dataset.range || '30');
    });
  });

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
    const sensorFault = isSensorFaultLocked(state.safety);
    const overheat = isOverheatLocked(state.safety);
    const latched = isOvercurrentLatched(state.safety);
    const overload = isOverloadLocked(state.safety);
    const hasFault = sensorFault || overheat || latched;

    if (espChip && espText) {
      espChip.className = state.isOnline
        ? (hasFault ? 'chip chip-bad' : 'chip chip-ok')
        : (hasFault ? 'chip chip-bad' : 'chip chip-warn');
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
      btnMasterOn.className = 'btn btn-offline';
      btnMasterOn.title = 'غير متصل — يتاح التشغيل عند اتصال ESP32';
      iconMasterOn.className = 'fa-solid fa-lock';
      labelMasterOn.textContent = STRINGS.masterOnNormal;
      btnMasterOff.className = 'btn btn-offline';
      btnMasterOff.title = 'غير متصل';
    } else if (sensorFault) {
      btnMasterOn.title = 'محظور بسبب عطل الحساس';
      btnMasterOff.title = '';
      btnMasterOn.className = 'btn btn-locked';
      iconMasterOn.className = 'fa-solid fa-triangle-exclamation';
      labelMasterOn.textContent = STRINGS.masterOnSensorFault;
      btnMasterOff.className = 'btn btn-danger';
    } else if (overheat) {
      btnMasterOn.title = 'محظور بسبب ارتفاع الحرارة';
      btnMasterOff.title = '';
      btnMasterOn.className = 'btn btn-locked';
      iconMasterOn.className = 'fa-solid fa-lock';
      labelMasterOn.textContent = STRINGS.masterOnOverheat;
      btnMasterOff.className = 'btn btn-danger';
    } else if (latched) {
      btnMasterOn.title = 'قفل دائم للتيار الزائد';
      btnMasterOff.title = '';
      btnMasterOn.className = 'btn btn-locked';
      iconMasterOn.className = 'fa-solid fa-lock';
      labelMasterOn.textContent = STRINGS.masterOnLatched;
      btnMasterOff.className = 'btn btn-danger';
    } else if (overload) {
      btnMasterOn.title = 'محظور بسبب زيادة الحمل';
      btnMasterOff.title = '';
      btnMasterOn.className = 'btn btn-locked';
      iconMasterOn.className = 'fa-solid fa-bolt';
      labelMasterOn.textContent = STRINGS.masterOnOverload;
      btnMasterOff.className = 'btn btn-danger';
    } else {
      btnMasterOn.title = '';
      btnMasterOff.title = '';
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
      const lockIcon = document.getElementById(`quickTileLock${o.id}`);
      if (!tile) return;
      tile.disabled = !ready;
      if (title) title.textContent = o.name ? o.name.split('/')[0].trim() : `مخرج ${o.id}`;
      tile.classList.remove('tile-on', 'tile-locked', 'tile-offline');
      if (!ready) {
        tile.classList.add('tile-offline');
        tile.title = 'غير متصل';
        lockIcon?.classList.remove('hidden');
        dot.style.background = 'var(--mute)';
        if (meta) meta.textContent = 'غير متصل';
      } else if (o.state) {
        tile.title = `فصل مخرج ${o.id}`;
        lockIcon?.classList.add('hidden');
        tile.classList.add('tile-on');
        dot.style.background = 'var(--accent-2)';
        if (meta) meta.textContent = `${Math.round(o.currentWatts || 0)}W`;
      } else if (sensorFault || overheat || latched || overload) {
        tile.title = 'محظور للأمان';
        lockIcon?.classList.remove('hidden');
        tile.classList.add('tile-locked');
        dot.style.background = 'var(--danger)';
        if (meta) meta.textContent = 'محظور';
      } else {
        tile.title = `تشغيل مخرج ${o.id}`;
        lockIcon?.classList.add('hidden');
        dot.style.background = 'var(--mute)';
        if (meta) meta.textContent = 'OFF';
      }
    });

    // 8. SVG Chart, System Health Card & Slide-over Activity Drawer
    const activeRange = state.chartRange || '30';
    document.querySelectorAll('.range-pill[data-range]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.range === activeRange);
    });
    if (state.history !== lastHistoryRef || activeRange !== lastChartRange) {
      lastHistoryRef = state.history;
      lastChartRange = activeRange;
      renderPowerChart(state.history, activeRange);
    }
    renderSystemHealthCard(state, ready, { sensorFault, overheat, latched, overload });
    renderActivityDrawer(state);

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
      const isEn = (bar.lang || 'ar-EG').startsWith('en');
      langLabel.textContent = isEn ? 'EN' : 'ع';
      const cmdInput = document.getElementById('assistantCommandInput');
      if (cmdInput) {
        cmdInput.placeholder = isEn
          ? 'Speak or type command (turn on router / temp?)...'
          : 'تكلّم أو اكتب أمرك (شغل الراوتر / الحرارة كام؟)...';
      }
      if (micLabel && !bar.listening && !bar.speaking) {
        micLabel.textContent = isEn ? 'Speak' : 'تحدّث';
      }
    }

    if (statusHint && bar.statusText) {
      statusHint.textContent = bar.statusText;
      statusHint.title = bar.statusText;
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
