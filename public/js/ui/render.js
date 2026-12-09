/**
 * Quiet Instrument Reactive UI Renderer (subscribes to Store and updates DOM safely via textContent)
 */

import { store } from '../core/store.js';
import { STRINGS, PRIORITY_LABELS } from '../strings.js';
import {
  getSafetyThresholds,
  isOverheatLocked,
  isOverloadLocked,
  isSensorFaultLocked,
  isOvercurrentLatched,
  isContinuousWarning,
  isDeviceReady,
  getOutletTripInfo
} from '../core/safety.js';
import { renderPowerChart } from './chart.js';
import { patchOutletCards, resolveDeviceIconKey } from './outletCards.js';
import { renderEnergyView } from './energyView.js';

const PAGE_TITLES = {
  home: 'نظرة عامة',
  outlets: 'المخارج الذكية',
  energy: 'الطاقة والفاتورة',
  settings: 'الإعدادات'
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

function formatDurationAr(sec) {
  const n = Math.max(0, Math.floor(Number(sec) || 0));
  if (!n) return '--';
  const h = Math.floor(n / 3600);
  const m = Math.floor((n % 3600) / 60);
  if (h > 0) return `${h} س ${m} د`;
  if (m > 0) return `${m} د ${n % 60} ث`;
  return `${n} ث`;
}

function renderMiniSparkline(history = [], hasData = false) {
  const svg = document.getElementById('powerMiniSpark');
  if (!svg) return;
  const ns = 'http://www.w3.org/2000/svg';
  svg.innerHTML = '';

  if (!hasData || !Array.isArray(history) || history.length < 2) {
    const line = document.createElementNS(ns, 'line');
    line.setAttribute('x1', '0');
    line.setAttribute('y1', '22');
    line.setAttribute('x2', '180');
    line.setAttribute('y2', '22');
    line.setAttribute('stroke', 'rgba(138, 158, 169, 0.2)');
    line.setAttribute('stroke-width', '1');
    line.setAttribute('stroke-dasharray', '3,3');
    svg.appendChild(line);
    return;
  }

  const pts = history.slice(-16);
  const maxW = Math.max(100, ...pts.map((p) => p.watts || 0));
  const minW = Math.min(...pts.map((p) => p.watts || 0));
  const span = Math.max(40, maxW - minW);

  const coords = pts.map((p, i) => {
    const x = (i / (pts.length - 1)) * 180;
    const y = 24 - (((p.watts || 0) - minW) / span) * 18;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(' ');

  const poly = document.createElementNS(ns, 'polyline');
  poly.setAttribute('fill', 'none');
  poly.setAttribute('stroke', '#2dd4bf');
  poly.setAttribute('stroke-width', '1.8');
  poly.setAttribute('stroke-linejoin', 'round');
  poly.setAttribute('stroke-linecap', 'round');
  poly.setAttribute('points', coords);
  svg.appendChild(poly);
}

function initQuickOutletsStrip(controller, openConfirmModal) {
  const wrap = document.getElementById('quickTiles');
  if (!wrap) return;
  wrap.innerHTML = [1, 2, 3, 4].map((id) => `
    <div id="quickTile${id}" class="o-cell">
      <div class="o-top">
        <div class="o-title-wrap">
          <div class="o-3d-mini" aria-hidden="true">
            <img id="quickTileImg${id}" class="o-3d-img" src="/assets/svg/devices-3d/${resolveDeviceIconKey(id)}-off.svg" alt="مخرج ${id}" width="21" height="21" loading="lazy">
          </div>
          <div style="min-width:0">
            <div id="quickTileTitle${id}" class="o-name">مخرج ${id}</div>
            <span id="quickTilePrio${id}" class="o-prio">${PRIORITY_LABELS[id] || `أولوية ${id}`}</span>
          </div>
        </div>
        <button id="quickTileSwitch${id}" class="switch" type="button" role="switch" aria-checked="false" aria-label="تبديل مخرج ${id}">
          <span class="switch-track"><span class="switch-thumb"></span></span>
        </button>
      </div>
      <div class="o-mid">
        <span id="quickTileWatts${id}" class="o-watts num offline">--</span>
        <span id="quickTileAmps${id}" class="o-amps num"></span>
      </div>
      <div id="quickTileTripBox${id}" class="o-trip-actions hidden">
        <span id="quickTileTripReason${id}" class="o-trip-reason"></span>
        <button id="btnQuickReenable${id}" type="button" class="btn-reenable">إعادة التشغيل</button>
      </div>
      <div class="o-track"><div id="quickTileBar${id}" class="o-track-fill"></div></div>
    </div>
  `).join('');

  [1, 2, 3, 4].forEach((id) => {
    const sw = document.getElementById(`quickTileSwitch${id}`);
    const reenableBtn = document.getElementById(`btnQuickReenable${id}`);

    const confirmReenable = () => {
      if (controller.ensureAuth && !controller.ensureAuth()) return;
      const st = store.getState();
      const o = st.outlets.find((item) => item.id === id);
      const name = o?.name || `مخرج ${id}`;
      const trip = getOutletTripInfo(st, id);
      if (openConfirmModal) {
        openConfirmModal({
          heading: `تأكيد إعادة تشغيل ${name}`,
          message: `تم فصل هذا المخرج للحماية: ${trip?.fullReason || trip?.reason || 'زيادة حمل'}. تأكد من خفض الحمل وفحص الجهاز المتصل أولاً.`,
          confirmText: 'نعم، أعد التشغيل',
          onConfirm: () => controller.reenableTrippedOutlet(id)
        });
      } else {
        controller.reenableTrippedOutlet(id);
      }
    };

    sw?.addEventListener('click', () => {
      const st = store.getState();
      const o = st.outlets.find((item) => item.id === id);
      if (!o?.state && getOutletTripInfo(st, id)) {
        confirmReenable();
        return;
      }
      controller.setOutlet(id, !(o?.state), { shakeTarget: `quick-${id}` });
    });

    reenableBtn?.addEventListener('click', confirmReenable);
  });
}

function renderLoadProtectionLadder(state, ready) {
  const ladder = document.getElementById('sysLoadProtectionList');
  const scaleFill = document.getElementById('loadScaleFill');
  const remEl = document.getElementById('loadRemainingCap');
  const warnBadge = document.getElementById('loadWarnBadge');
  const th = getSafetyThresholds(state.safety);
  const amps = Number(state.safety?.totalAmps || 0);
  const pct = state.isOnline ? Math.min(100, Math.max(0, (amps / th.maxRatedAmps) * 100)) : 0;

  if (warnBadge) {
    warnBadge.classList.toggle('hidden', !(ready && isContinuousWarning(state.safety)));
  }

  const shedSub = document.getElementById('loadShedSub');
  if (shedSub) {
    shedSub.innerHTML = `تخفيف تلقائي للأحمال: يُفصل أولاً المخرج 4 ثم 3 ثم 2 (المخرج 1 محمي) حتى حد <bdi dir="ltr" class="num">${th.maxRatedAmps.toFixed(1)} A</bdi>`;
  }
  const safeLbl = document.getElementById('loadScaleSafeLabel');
  if (safeLbl) safeLbl.innerHTML = `<bdi dir="ltr" class="num">${th.safeContinuousAmps.toFixed(1)} A</bdi> حد آمن`;
  const maxLbl = document.getElementById('loadScaleMaxLabel');
  if (maxLbl) maxLbl.innerHTML = `<bdi dir="ltr" class="num">${th.maxRatedAmps.toFixed(1)} A</bdi> فصل الحماية`;

  if (scaleFill) {
    scaleFill.style.width = `${pct}%`;
    scaleFill.style.background = amps >= th.maxRatedAmps ? 'var(--danger)' : amps >= th.safeContinuousAmps ? 'var(--warn)' : 'var(--accent)';
  }
  if (remEl) {
    const remVal = state.isOnline ? `${Math.max(0, th.safeContinuousAmps - amps).toFixed(2)} A` : '--';
    remEl.innerHTML = `<span>السعة قبل الفصل التدريجي <bdi dir="ltr" class="num">${remVal}</bdi></span><span style="font-size:.7rem;font-weight:500;color:var(--mute)">الفصل التدريجي عند <bdi dir="ltr" class="num">${th.safeContinuousAmps.toFixed(1)} A</bdi> • الفصل الكلي عند <bdi dir="ltr" class="num">${th.maxRatedAmps.toFixed(1)} A</bdi></span>`;
  }
  if (!ladder) return;

  const orderLabels = { 4: 'يُفصل أولاً', 3: 'يُفصل ثانياً', 2: 'يُفصل ثالثاً', 1: 'لا يُفصل' };
  const lastTrips = state.diagnostics?.outletLastTrips || {};
  // Display P4 -> P3 -> P2 -> P1 from right to left cleanly
  const ordered = [...(state.outlets || [])].sort((a, b) => (b.priority || b.id) - (a.priority || a.id));

  ladder.innerHTML = '';
  ordered.forEach((o) => {
    const pNum = o.priority || o.id;
    const trip = lastTrips[o.id];
    const step = document.createElement('div');
    step.className = `shed-step${trip?.reason ? ' shed' : (ready && o.state ? ' active' : '')}`;

    const node = document.createElement('span');
    node.className = 'shed-node';

    const orderSpan = document.createElement('span');
    orderSpan.className = 'shed-order';
    orderSpan.textContent = orderLabels[pNum] || `أولوية ${pNum}`;

    const prioSpan = document.createElement('span');
    prioSpan.className = 'shed-prio';
    prioSpan.textContent = PRIORITY_LABELS[pNum] || `أولوية ${pNum}`;

    const nameSpan = document.createElement('span');
    nameSpan.className = 'shed-name';
    nameSpan.textContent = o.name ? o.name.split('/')[0].trim() : `مخرج ${o.id}`;

    const metaSpan = document.createElement('span');
    metaSpan.className = 'shed-meta';
    if (!ready) {
      metaSpan.textContent = '--';
    } else if (o.isProtected || pNum === 1) {
      metaSpan.textContent = 'محمي دائماً';
      metaSpan.style.color = 'var(--accent)';
    } else if (o.state) {
      metaSpan.innerHTML = `يحرر <bdi dir="ltr" class="num">${Number(o.currentAmps || 0).toFixed(2)} A</bdi>`;
    } else {
      metaSpan.textContent = trip?.reason ? trip.reason : 'مفصول بالفعل';
    }

    step.appendChild(node);
    step.appendChild(orderSpan);
    step.appendChild(prioSpan);
    step.appendChild(nameSpan);
    step.appendChild(metaSpan);
    ladder.appendChild(step);
  });
}

function isSimulatedDevice(state) {
  return state.transportType === 'mock' || /(?:^EN_SIM|SIM)/i.test(state.deviceId || '');
}

function renderSystemHealthAndFeed(state, ready, safetyFlags) {
  const d = state.diagnostics || {};
  const isSim = isSimulatedDevice(state);
  const dot = document.getElementById('sysHealthMainDot');
  const txt = document.getElementById('sysHealthMainText');
  const sub = document.getElementById('sysHealthSub');

  if (dot && txt && sub) {
    if (ready) {
      dot.style.background = 'var(--ok)';
      txt.textContent = 'متصل';
      txt.style.color = 'var(--text)';
      sub.textContent = `آخر قراءة ${state.lastHeartbeatMs ? formatRelativeTime(state.lastHeartbeatMs) : 'الآن'}`;
    } else {
      dot.style.background = 'var(--warn)';
      txt.textContent = 'الجهاز: غير متصل';
      txt.style.color = 'var(--warn-text)';
      if (state.lastHeartbeatMs > 0) {
        sub.textContent = `آخر قراءة ${formatRelativeTime(state.lastHeartbeatMs)} — وصّل المشترك`;
      } else if (isSim) {
        sub.textContent = 'المحاكي غير متصل — شغّل Wokwi أو وصّل المشترك';
      } else {
        sub.textContent = 'غير متصل — وصّل المشترك';
      }
    }
  }

  const cloudEl = document.getElementById('sysHealthCloud');
  const espEl = document.getElementById('sysHealthEsp');
  const simBadge = document.getElementById('sysHealthSimBadge');
  const lastSeenEl = document.getElementById('sysHealthLastSeen');
  const rssiEl = document.getElementById('sysHealthRssi');
  const fwEl = document.getElementById('sysHealthFw');
  const uptimeEl = document.getElementById('sysHealthUptime');

  if (cloudEl) {
    cloudEl.textContent = state.transportType === 'mock' ? 'بيانات تجريبية' : state.transportType.toUpperCase();
  }
  if (espEl) {
    espEl.textContent = state.deviceId || 'EN_SIM1';
  }
  if (simBadge) {
    simBadge.textContent = state.transportType === 'mock' ? 'بيانات تجريبية' : 'محاكاة';
    simBadge.classList.toggle('hidden', !isSim);
  }
  if (lastSeenEl) {
    if (state.isOnline) {
      const hasClock = state.espTime && state.espTime !== '--:--:--';
      lastSeenEl.innerHTML = hasClock ? `<bdi dir="ltr" class="num">${state.espTime}</bdi>` : 'الآن';
    } else {
      lastSeenEl.textContent = state.lastHeartbeatMs > 0 ? formatRelativeTime(state.lastHeartbeatMs) : 'غير متاح';
    }
  }
  const rssiVal = d.rssi ?? d.wifiRssi ?? d.signal ?? null;
  const fwVal = d.firmwareVersion || d.firmware || d.fw || d.fwVersion || null;
  if (rssiEl) {
    rssiEl.textContent = state.isOnline && rssiVal !== null && rssiVal !== undefined ? `${rssiVal} dBm` : '--';
  }
  if (fwEl) {
    fwEl.textContent = state.isOnline && fwVal ? fwVal : '--';
  }
  if (uptimeEl) {
    let upSec = Number(d.uptimeSec ?? d.uptime ?? 0);
    if (!upSec && state.isOnline && d.connectedAt) {
      const started = Date.parse(d.connectedAt);
      if (Number.isFinite(started)) upSec = Math.max(1, Math.floor((Date.now() - started) / 1000));
    }
    uptimeEl.textContent = state.isOnline ? (upSec > 0 ? formatDurationAr(upSec) : 'أقل من دقيقة') : '--';
  }

  const lastTripEl = document.getElementById('sysHealthLastTrip');
  if (lastTripEl) {
    const ltText = state.safety?.lastTripReason || d.lastTripReason || '';
    lastTripEl.textContent = ltText || 'لا يوجد';
    lastTripEl.style.color = ltText ? 'var(--danger)' : 'var(--mute)';
  }

  // Inline Alerts Status inside Alerts & Activity card
  const notice = document.getElementById('homeSafetyNotice');
  if (notice) {
    const activeTrip = state.safety?.activeTrip;
    notice.classList.remove('warn', 'ok', 'danger');
    if (safetyFlags.sensorFault) {
      notice.classList.add('danger');
      notice.innerHTML = '<i class="fa-solid fa-triangle-exclamation"></i><span>عطل في الحساس — التشغيل محظور للأمان</span>';
    } else if (safetyFlags.overheat) {
      notice.classList.add('danger');
      notice.innerHTML = '<i class="fa-solid fa-temperature-high"></i><span>حماية الحرارة مفعّلة (<bdi dir="ltr" class="num">&ge; 65°C</bdi>)</span>';
    } else if (safetyFlags.latched || safetyFlags.overload) {
      notice.classList.add('danger');
      notice.innerHTML = '<i class="fa-solid fa-bolt"></i><span>تجاوز الحد الأقصى للتيار (<bdi dir="ltr" class="num">16 A</bdi>)</span>';
    } else if (activeTrip && !activeTrip.acknowledged) {
      notice.classList.add('danger');
      const icon = document.createElement('i');
      icon.className = 'fa-solid fa-shield-halved';
      const span = document.createElement('span');
      span.textContent = activeTrip.shortReason || activeTrip.reasonText || 'فصل حماية كهربائية';
      notice.innerHTML = '';
      notice.appendChild(icon);
      notice.appendChild(span);
    } else if (ready && isContinuousWarning(state.safety)) {
      notice.classList.add('warn');
      notice.innerHTML = `<i class="fa-solid fa-triangle-exclamation"></i><span>اقتراب من الحد المستمر (<bdi dir="ltr" class="num">${Number(state.safety?.totalAmps || 0).toFixed(1)} A &ge; 12.8 A</bdi>)</span>`;
    } else if (!ready) {
      notice.classList.add('warn');
      notice.innerHTML = '<i class="fa-solid fa-power-off"></i><span>التحكم متوقف حتى يتصل الجهاز</span>';
    } else if (state.transportType === 'backend' && !state.token) {
      notice.classList.add('warn');
      notice.innerHTML = '<i class="fa-solid fa-user-lock"></i><span>سجّل الدخول للتحكم بالمخارج</span>';
    } else {
      notice.classList.add('ok');
      notice.innerHTML = '<i class="fa-solid fa-check"></i><span>لا توجد تنبيهات أمان نشطة</span>';
    }
  }

  // Mini feed (latest 3 events)
  const miniList = document.getElementById('homeMiniActivityList');
  if (miniList) {
    miniList.innerHTML = '';
    const recent = (state.logs || []).slice(-3).reverse();
    if (recent.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'mini-feed-sub';
      empty.style.padding = '10px 0';
      empty.textContent = 'في انتظار نشاط النظام...';
      miniList.appendChild(empty);
    } else {
      recent.forEach((entry) => {
        const row = document.createElement('div');
        row.className = 'mini-feed-row';

        const main = document.createElement('div');
        main.className = 'mini-feed-main';

        const dotEl = document.createElement('span');
        const dotCls = entry.category === 'alert' && entry.level !== 'ok'
          ? 'coral'
          : (entry.level === 'ok' ? 'ok' : (entry.text.includes('مرفوض') || entry.text.includes('انقطاع') ? 'amber' : ''));
        dotEl.className = `ring-dot ${dotCls}`;

        const copy = document.createElement('div');
        const titleRow = document.createElement('div');
        titleRow.style.display = 'flex';
        titleRow.style.alignItems = 'center';
        titleRow.style.gap = '6px';
        titleRow.style.flexWrap = 'wrap';

        const titleSpan = document.createElement('span');
        titleSpan.className = 'mini-feed-title';
        titleSpan.textContent = entry.text;
        titleRow.appendChild(titleSpan);

        if ((entry.count || 1) > 1) {
          const rep = document.createElement('span');
          rep.className = 'act-badge-count num';
          rep.textContent = `${entry.count} مرات`;
          titleRow.appendChild(rep);
        }

        const subSpan = document.createElement('div');
        subSpan.className = 'mini-feed-sub';
        subSpan.textContent = [entry.userName, entry.source].filter(Boolean).join('، ') || 'النظام';

        copy.appendChild(titleRow);
        copy.appendChild(subSpan);
        main.appendChild(dotEl);
        main.appendChild(copy);

        const timeSpan = document.createElement('span');
        timeSpan.className = 'mini-feed-time num';
        timeSpan.textContent = (entry.time || '').slice(0, 5);
        timeSpan.title = entry.time || '';

        row.appendChild(main);
        row.appendChild(timeSpan);
        miniList.appendChild(row);
      });
    }
  }
}

function renderScenes(state, ready, controller) {
  const wrap = document.getElementById('scenesContainer');
  if (!wrap) return;
  wrap.innerHTML = '';

  (state.scenes || []).forEach((sc) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'scene-tile';
    btn.disabled = !ready;
    btn.title = ready ? `تشغيل مشهد ${sc.name}` : 'متاح عند اتصال ESP32';

    const icon = document.createElement('i');
    icon.className = `fa-solid ${sc.icon || 'fa-sliders'}`;
    icon.style.color = 'var(--dim)';

    const title = document.createElement('div');
    title.className = 'scene-tile-title';
    title.textContent = sc.name;

    const desc = document.createElement('div');
    desc.className = 'scene-tile-desc';
    desc.textContent = sc.desc;

    btn.appendChild(icon);
    btn.appendChild(title);
    btn.appendChild(desc);
    btn.addEventListener('click', () => controller.applyScene(sc.id));
    wrap.appendChild(btn);
  });
}

function renderActivityDrawer(state) {
  const bellBadge = document.getElementById('bellBadge');
  if (bellBadge) {
    const activeTrip = state.safety?.activeTrip;
    const hasUnackedTrip = Boolean(activeTrip && !activeTrip.acknowledged);
    const unread = Math.max(Number(state.unreadLogs || 0), hasUnackedTrip ? 1 : 0);
    bellBadge.textContent = unread > 99 ? '99+' : String(unread);
    bellBadge.classList.toggle('hidden', unread <= 0);
  }

  const backdrop = document.getElementById('activityDrawerBackdrop');
  if (backdrop) {
    const isOpen = Boolean(state.activityDrawerOpen);
    backdrop.classList.toggle('hidden', !isOpen);
    backdrop.setAttribute('aria-hidden', String(!isOpen));
  }

  const normLogCategory = (e) => {
    if (e?.category === 'cmd' || e?.category === 'alert' || e?.category === 'sys') return e.category;
    if (e?.level === 'cmd') return 'cmd';
    if (e?.level === 'alert' || e?.level === 'bad') return 'alert';
    return 'sys';
  };

  const logs = state.logs || [];
  const counts = {
    all: logs.length,
    cmd: logs.filter((e) => normLogCategory(e) === 'cmd').length,
    alert: logs.filter((e) => normLogCategory(e) === 'alert').length,
    sys: logs.filter((e) => normLogCategory(e) === 'sys').length
  };
  const cntMap = { all: 'cntFilterAll', cmd: 'cntFilterCmd', alert: 'cntFilterAlert', sys: 'cntFilterSys' };
  Object.entries(cntMap).forEach(([k, id]) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(counts[k] || 0);
  });

  const activeFilter = state.activityFilter || 'all';
  document.querySelectorAll('#activityFilterBar [data-filter]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.filter === activeFilter);
  });

  const list = document.getElementById('activityDrawerList');
  if (!list) return;
  list.innerHTML = '';

  const filtered = logs
    .filter((entry) => activeFilter === 'all' || normLogCategory(entry) === activeFilter)
    .slice()
    .reverse();

  if (filtered.length === 0) {
    const empty = document.createElement('div');
    empty.style.padding = '28px 12px';
    empty.style.textAlign = 'center';
    empty.style.color = 'var(--mute)';
    empty.textContent = 'لا توجد أحداث ضمن هذا الفلتر حالياً.';
    list.appendChild(empty);
    return;
  }

  filtered.forEach((entry) => {
    const item = document.createElement('div');
    item.className = 'act-item';

    const ring = document.createElement('span');
    const isWarnLike = entry.level === 'info' && (entry.text.includes('مرفوض') || entry.text.includes('انقطاع'));
    const ringCls = entry.category === 'alert' && entry.level !== 'ok'
      ? 'coral'
      : (isWarnLike ? 'amber' : (entry.level === 'ok' ? 'ok' : ''));
    ring.className = `ring-dot ${ringCls}`;

    const body = document.createElement('div');
    body.className = 'act-body';

    const txt = document.createElement('div');
    txt.className = 'act-text';
    txt.textContent = entry.text;
    body.appendChild(txt);

    const metaRow = document.createElement('div');
    metaRow.className = 'act-meta';

    const timeSpan = document.createElement('span');
    timeSpan.className = 'num';
    timeSpan.textContent = (entry.time || '').slice(0, 5) || formatRelativeTime(entry.ts);
    timeSpan.title = entry.time || '';
    metaRow.appendChild(timeSpan);

    if (entry.userName) {
      const userPill = document.createElement('span');
      userPill.className = 'act-pill';
      userPill.textContent = entry.userName;
      metaRow.appendChild(userPill);
    }

    if (entry.source) {
      const srcPill = document.createElement('span');
      srcPill.className = 'act-pill';
      srcPill.textContent = entry.source;
      metaRow.appendChild(srcPill);
    }

    if ((entry.count || 1) > 1) {
      const rep = document.createElement('span');
      rep.className = 'act-badge-count';
      rep.textContent = `تكرر ${entry.count} مرات، آخرها ${formatRelativeTime(entry.ts, entry.time)}`;
      metaRow.appendChild(rep);
    }

    body.appendChild(metaRow);
    item.appendChild(ring);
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

export function initRenderer(controller, { openConfirmModal } = {}) {
  initQuickOutletsStrip(controller, openConfirmModal);

  document.getElementById('espChip')?.addEventListener('click', () => controller.requestSync());
  document.getElementById('btnRetrySyncBanner')?.addEventListener('click', () => controller.requestSync());
  document.getElementById('btnOfflineRetry')?.addEventListener('click', () => {
    if (store.getState().cloudStatus !== 'connected') {
      controller.reconnect();
    } else {
      controller.requestSync();
    }
  });
  document.getElementById('btnExitMockMode')?.addEventListener('click', () => {
    controller.updateConfigAndReconnect({ transport: 'backend' });
  });
  document.getElementById('cloudChip')?.addEventListener('click', () => controller.reconnect());
  document.getElementById('btnMasterOn')?.addEventListener('click', () => controller.setAll(true));

  const btnClearLogs = document.getElementById('btnClearLogs');
  if (btnClearLogs) {
    let clearTimer = null;
    const span = btnClearLogs.querySelector('span');
    const defaultLabel = span ? span.textContent : 'مسح السجل';
    const resetClearBtn = () => {
      clearTimeout(clearTimer);
      clearTimer = null;
      delete btnClearLogs.dataset.confirming;
      btnClearLogs.classList.remove('btn-confirming');
      if (span) span.textContent = defaultLabel;
    };
    btnClearLogs.addEventListener('click', () => {
      if (btnClearLogs.dataset.confirming !== 'true') {
        btnClearLogs.dataset.confirming = 'true';
        btnClearLogs.classList.add('btn-confirming');
        if (span) span.textContent = 'تأكيد المسح؟';
        clearTimer = setTimeout(resetClearBtn, 4000);
        return;
      }
      resetClearBtn();
      controller.clearLogs();
    });
  }
  const btnClearLogsSettings = document.getElementById('btnClearLogsSettings');
  if (btnClearLogsSettings) {
    btnClearLogsSettings.addEventListener('click', () => {
      if (openConfirmModal) {
        openConfirmModal({
          heading: 'تأكيد مسح سجل النشاط',
          message: 'سيتم حذف سجل النشاط والأحداث من السيرفر نهائياً. هل تريد المتابعة؟',
          confirmText: 'نعم، امسح السجل',
          onConfirm: () => controller.clearLogs()
        });
      } else {
        controller.clearLogs();
      }
    });
  }
  document.getElementById('btnDrawerExportCsv')?.addEventListener('click', () => controller.exportEnergyCsv());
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
  let lastLogsRef = null;
  let lastScenesRef = null;
  let lastScenesReady = null;
  let lastChartRange = '30';

  function render(state) {
    // 1. Theme Sync
    const isLight = state.theme === 'light';
    document.documentElement.setAttribute('data-theme', state.theme);
    const metaTheme = document.getElementById('metaThemeColor');
    if (metaTheme) metaTheme.setAttribute('content', isLight ? '#f2f5f7' : '#071014');
    const sunIcon = document.getElementById('iconThemeSun');
    const moonIcon = document.getElementById('iconThemeMoon');
    if (sunIcon) sunIcon.classList.toggle('hidden', isLight);
    if (moonIcon) moonIcon.classList.toggle('hidden', !isLight);
    const settingsThemeTxt = document.getElementById('settingsThemeText');
    if (settingsThemeTxt) settingsThemeTxt.textContent = isLight ? 'فاتح (Light)' : 'داكن (Dark)';

    const topPageTitle = document.getElementById('topPageTitle');
    if (topPageTitle) topPageTitle.textContent = PAGE_TITLES[state.route] || 'نظرة عامة';

    // 2. Topbar Capsules & Device Badge
    const isSim = isSimulatedDevice(state);
    const transportBadge = document.getElementById('activeTransportBadge');
    if (transportBadge) {
      transportBadge.textContent = state.transportType === 'mock' ? 'بيانات تجريبية' : (isSim ? 'محاكاة' : state.transportType.toUpperCase());
      transportBadge.className = isSim ? 'badge badge-p3' : 'badge badge-p1 num';
      transportBadge.title = isSim ? `وضع المحاكاة — بيانات تجريبية (${state.deviceId})` : state.transportType;
    }

    const clockEl = document.getElementById('espClock');
    if (clockEl) clockEl.textContent = state.espTime || '--:--:--';
    const ntpBadge = document.getElementById('ntpBadge');
    if (ntpBadge) ntpBadge.classList.toggle('hidden', !state.ntpSynced);

    const devEl = document.getElementById('activeDeviceId');
    if (devEl) devEl.textContent = state.deviceId || 'EN_SIM1';

    const sensorFault = isSensorFaultLocked(state.safety);
    const overheat = isOverheatLocked(state.safety);
    const latched = isOvercurrentLatched(state.safety);
    const overload = isOverloadLocked(state.safety);
    const hasFault = sensorFault || overheat || latched;

    const espChip = document.getElementById('espChip');
    const espText = document.getElementById('espStatusText');
    if (espChip && espText) {
      espChip.className = state.isOnline
        ? (hasFault ? 'conn-seg bad' : 'conn-seg ok')
        : (hasFault ? 'conn-seg bad' : 'conn-seg warn');
      espText.textContent = state.isOnline
        ? 'الجهاز: متصل'
        : 'الجهاز: غير متصل';
    }

    const cloudChip = document.getElementById('cloudChip');
    const cloudText = document.getElementById('cloudStatusText');
    if (cloudChip && cloudText) {
      const clsMap = { connected: 'conn-seg ok', connecting: 'conn-seg warn', disconnected: 'conn-seg bad' };
      const txtMap = { connected: 'السحابة: متصلة', connecting: 'السحابة: جاري الاتصال...', disconnected: 'السحابة: غير متصل' };
      cloudChip.className = clsMap[state.cloudStatus] || 'conn-seg';
      cloudText.textContent = txtMap[state.cloudStatus] || state.cloudStatus;
    }

    // 3. Auth UI Sync (Keep topbar compact: avatar initial only when signed in; full name lives in Account modal)
    const authLabel = document.getElementById('authLabelTopbar');
    const authIcon = document.getElementById('authIconTopbar');
    const authInitial = document.getElementById('authInitialTopbar');
    const btnAuthTopbar = document.getElementById('btnAuthTopbar');
    const accName = document.getElementById('settingsAccountName');
    const accEmail = document.getElementById('settingsAccountEmail');
    const btnAuthSettings = document.getElementById('btnAuthSettings');
    if (state.user) {
      const initial = String(state.user.name || 'م').trim().charAt(0);
      if (authLabel) {
        authLabel.textContent = '';
        authLabel.classList.add('hidden');
      }
      if (authIcon) authIcon.classList.add('hidden');
      if (authInitial) {
        authInitial.textContent = initial;
        authInitial.classList.remove('hidden');
      }
      if (btnAuthTopbar) {
        btnAuthTopbar.classList.add('avatar-only');
        btnAuthTopbar.title = `بيانات الحساب (${state.user.name})`;
        btnAuthTopbar.setAttribute('aria-label', `بيانات الحساب (${state.user.name})`);
      }
      if (accName) accName.textContent = state.user.name;
      if (accEmail) accEmail.textContent = state.user.email;
      if (btnAuthSettings) btnAuthSettings.textContent = 'تسجيل خروج';
    } else {
      if (authLabel) {
        authLabel.textContent = 'دخول';
        authLabel.classList.remove('hidden');
      }
      if (authIcon) authIcon.classList.remove('hidden');
      if (authInitial) authInitial.classList.add('hidden');
      if (btnAuthTopbar) {
        btnAuthTopbar.classList.remove('avatar-only');
        btnAuthTopbar.title = 'تسجيل الدخول أو إنشاء حساب';
        btnAuthTopbar.setAttribute('aria-label', 'الحساب وتسجيل الدخول');
      }
      if (accName) accName.textContent = 'زائر (غير مسجل)';
      if (accEmail) accEmail.textContent = state.transportType === 'backend' ? 'سجل دخولك للتحكم عبر الـ Backend' : (state.transportType === 'mock' ? 'وضع المحاكاة — بيانات تجريبية' : `تعمل بوضع ${state.transportType}`);
      if (btnAuthSettings) btnAuthSettings.textContent = 'تسجيل دخول';
    }

    // 4. Emergency Safety Banner (Persistent unacknowledged trip banner + >12.8A early warning)
    const banner = document.getElementById('alertBanner');
    const bannerMsg = document.getElementById('alertBannerMsg');
    const bannerIcon = document.getElementById('alertBannerIcon');
    const bannerActions = document.getElementById('alertBannerActions');
    const btnAckTrip = document.getElementById('btnAckTrip');
    const btnSafetyUnlock = document.getElementById('btnSafetyUnlock');
    const btnSeqRestore = document.getElementById('btnSequentialRestore');
    const ready = isDeviceReady(state);
    const activeTrip = state.safety?.activeTrip || null;
    const hasUnackedTrip = Boolean(activeTrip && !activeTrip.acknowledged);
    const continuousWarn = ready && isContinuousWarning(state.safety);

    if (banner && bannerMsg) {
      banner.classList.remove('hidden', 'banner-warn');
      let bannerVisible = true;
      let isAmberWarn = false;

      if (sensorFault) {
        if (bannerIcon) bannerIcon.className = 'fa-solid fa-plug-circle-exclamation';
        bannerMsg.textContent = (hasUnackedTrip && activeTrip.reasonText) ? activeTrip.reasonText : STRINGS.sensorFaultBanner;
      } else if (overheat) {
        if (bannerIcon) bannerIcon.className = 'fa-solid fa-temperature-high';
        bannerMsg.textContent = (hasUnackedTrip && activeTrip.reasonText) ? activeTrip.reasonText : STRINGS.overheatBanner;
      } else if (latched) {
        if (bannerIcon) bannerIcon.className = 'fa-solid fa-lock';
        bannerMsg.textContent = (hasUnackedTrip && activeTrip.reasonText) ? activeTrip.reasonText : STRINGS.latchedBanner;
      } else if (hasUnackedTrip) {
        if (bannerIcon) bannerIcon.className = 'fa-solid fa-shield-halved';
        bannerMsg.textContent = activeTrip.reasonText || STRINGS.overloadBanner(state.safety.alert);
      } else if (overload) {
        if (bannerIcon) bannerIcon.className = 'fa-solid fa-bolt';
        bannerMsg.textContent = STRINGS.overloadBanner(state.safety.alert);
      } else if (continuousWarn) {
        isAmberWarn = true;
        banner.classList.add('banner-warn');
        if (bannerIcon) bannerIcon.className = 'fa-solid fa-triangle-exclamation';
        bannerMsg.textContent = STRINGS.continuousWarnBanner(Number(state.safety?.totalAmps || 0));
      } else if (ready && state.safety.isVoltageFault) {
        isAmberWarn = true;
        banner.classList.add('banner-warn');
        if (bannerIcon) bannerIcon.className = 'fa-solid fa-wave-square';
        bannerMsg.textContent = STRINGS.voltageBanner(Number(state.safety.volts || 0));
      } else {
        banner.classList.add('hidden');
        bannerVisible = false;
      }

      banner.setAttribute('aria-hidden', String(!bannerVisible));
      const isBackend = state.transportType === 'backend';
      const showUnlock = isBackend && (sensorFault || overheat || latched || overload);
      const showAck = hasUnackedTrip && !isAmberWarn;
      const showSeq = isBackend && hasUnackedTrip && !showUnlock && ready;
      if (btnAckTrip) btnAckTrip.classList.toggle('hidden', !showAck);
      if (btnSafetyUnlock) btnSafetyUnlock.classList.toggle('hidden', !showUnlock);
      if (btnSeqRestore) btnSeqRestore.classList.toggle('hidden', !showSeq);
      if (bannerActions) bannerActions.classList.toggle('hidden', !(showAck || showUnlock || showSeq));
    }

    // 5. Row 1 Continuous Telemetry Strip (Never show deceptive 0.00 when offline/unknown!)
    const isOnline = Boolean(state.isOnline);
    const hasPrior = Number(state.lastHeartbeatMs || 0) > 0;
    const staleAgo = hasPrior ? formatRelativeTime(state.lastHeartbeatMs) : '';

    // Unified single Offline Banner at top of workspace
    const offlineBanner = document.getElementById('deviceOfflineBanner');
    const offlineMsg = document.getElementById('deviceOfflineMsg');
    if (offlineBanner && offlineMsg) {
      offlineBanner.classList.toggle('hidden', isOnline);
      offlineMsg.textContent = hasPrior
        ? `الجهاز غير متصل • آخر اتصال ${staleAgo}`
        : 'الجهاز غير متصل';
    }
    const mockBanner = document.getElementById('mockModeBanner');
    if (mockBanner) {
      mockBanner.classList.toggle('hidden', state.transportType !== 'mock');
    }

    const temp = Number(state.safety.temperatureC ?? 25);
    const tempPct = isOnline ? Math.min(100, Math.max(0, (temp / 65) * 100)) : 0;
    const tempColor = !isOnline ? 'var(--mute)' : (temp >= 65 ? 'var(--danger)' : temp >= 60 ? 'var(--warn)' : 'var(--accent)');
    const kpiTemp = document.getElementById('kpiTemp');
    const barTemp = document.getElementById('barTemp');
    const tempFoot = document.getElementById('tempFootNote');
    if (kpiTemp) {
      if (!isOnline && !hasPrior) {
        kpiTemp.textContent = '--.-';
        kpiTemp.classList.add('muted');
        kpiTemp.style.color = '';
        if (tempFoot) tempFoot.textContent = 'غير متاح';
      } else if (!isOnline && hasPrior) {
        kpiTemp.textContent = sensorFault && state.safety.isTempSensorFault ? 'ERR' : temp.toFixed(1);
        kpiTemp.classList.add('muted');
        kpiTemp.style.color = '';
        if (tempFoot) tempFoot.textContent = `آخر قراءة ${staleAgo}`;
      } else {
        kpiTemp.textContent = sensorFault && state.safety.isTempSensorFault ? 'ERR' : temp.toFixed(1);
        kpiTemp.classList.remove('muted');
        kpiTemp.style.color = temp >= 65 ? 'var(--danger)' : '';
        if (tempFoot) tempFoot.innerHTML = 'آمن حتى <bdi dir="ltr" class="num">60°C</bdi>، تحذير <bdi dir="ltr" class="num">65°C</bdi>، إيقاف بعدها';
      }
    }
    if (barTemp) {
      barTemp.style.width = `${tempPct}%`;
      barTemp.style.background = tempColor;
    }

    const canClearLogs = state.transportType !== 'backend' || Boolean(controller.isCurrentUserAdmin?.(state.user));
    document.getElementById('btnClearLogs')?.classList.toggle('hidden', !canClearLogs);
    document.getElementById('btnClearLogsSettings')?.classList.toggle('hidden', !canClearLogs);

    const th = getSafetyThresholds(state.safety);
    const totalLimBadge = document.getElementById('homeTotalLimitBadge');
    if (totalLimBadge) totalLimBadge.innerHTML = `الحد <bdi dir="ltr" class="num">${th.maxRatedAmps.toFixed(1)} A</bdi>`;
    const homeOutSub = document.getElementById('homeOutletsSub');
    if (homeOutSub) homeOutSub.innerHTML = `4 مخارج، حد مستمر <bdi dir="ltr" class="num">${th.perOutletSafeAmps.toFixed(1)} A</bdi> لكل مخرج`;
    const outletsSub = document.getElementById('outletsThresholdsSub');
    if (outletsSub) {
      outletsSub.innerHTML = `حد الأمان المستمر <bdi dir="ltr" class="num">${th.perOutletSafeAmps.toFixed(1)} A</bdi> للمخرج (قطع فوري عند <bdi dir="ltr" class="num">${th.perOutletMaxAmps.toFixed(1)} A</bdi>) — والحد الإجمالي للمشترك <bdi dir="ltr" class="num">${th.maxRatedAmps.toFixed(1)} A</bdi> (تحذير مستمر <bdi dir="ltr" class="num">${th.safeContinuousAmps.toFixed(1)} A</bdi>).`;
    }

    const amps = Number(state.safety.totalAmps || 0);
    const ampsPct = isOnline ? Math.min(100, Math.max(0, (amps / th.maxRatedAmps) * 100)) : 0;
    const ampsColor = !isOnline ? 'var(--mute)' : (amps >= th.maxRatedAmps ? 'var(--danger)' : amps >= th.safeContinuousAmps ? 'var(--warn)' : 'var(--accent)');
    const kpiAmps = document.getElementById('kpiAmps');
    const barAmps = document.getElementById('barAmps');
    const ampsFoot = document.getElementById('ampsFootNote');
    if (kpiAmps) {
      if (!isOnline && !hasPrior) {
        kpiAmps.textContent = '--';
        kpiAmps.classList.add('muted');
        kpiAmps.style.color = '';
        if (ampsFoot) ampsFoot.textContent = 'غير متاح';
      } else if (!isOnline && hasPrior) {
        kpiAmps.textContent = amps > 0 ? amps.toFixed(2) : '--';
        kpiAmps.classList.add('muted');
        kpiAmps.style.color = '';
        if (ampsFoot) ampsFoot.textContent = `آخر قراءة ${staleAgo}`;
      } else {
        kpiAmps.textContent = sensorFault && state.safety.isCurrentSensorFault ? 'ERR' : amps.toFixed(2);
        kpiAmps.classList.remove('muted');
        kpiAmps.style.color = amps >= th.maxRatedAmps ? 'var(--danger)' : '';
        if (ampsFoot) ampsFoot.innerHTML = `حد آمن مستمر <bdi dir="ltr" class="num">${th.safeContinuousAmps.toFixed(1)} A</bdi>، حماية <bdi dir="ltr" class="num">${th.maxRatedAmps.toFixed(1)} A</bdi>`;
      }
    }
    if (barAmps) {
      barAmps.style.width = `${ampsPct}%`;
      barAmps.style.background = ampsColor;
    }

    const kpiWatts = document.getElementById('kpiWatts');
    const voltsEl = document.getElementById('kpiVolts');
    const wattsNum = Math.round(state.safety.totalWatts || 0);
    if (kpiWatts) {
      if (!isOnline && !hasPrior) {
        kpiWatts.textContent = '--';
        kpiWatts.classList.add('muted');
      } else if (!isOnline && hasPrior) {
        kpiWatts.textContent = wattsNum > 0 ? String(wattsNum) : '--';
        kpiWatts.classList.add('muted');
      } else {
        kpiWatts.textContent = String(wattsNum);
        kpiWatts.classList.remove('muted');
      }
    }
    if (voltsEl) {
      voltsEl.innerHTML = 'محسوبة من التيار عند <bdi dir="ltr" class="num">220 V</bdi> (مفترض)';
      voltsEl.style.color = '';
    }
    renderMiniSparkline(state.history, isOnline || (hasPrior && state.history.length > 1));

    const kwh = Number(state.safety.totalKwh || 0);
    const costVal = Number(state.safety.costEgp || 0);
    const tariff = Number(state.tariffEgp || 1.25);
    const avgW = state.analytics?.metrics?.averageWatts ?? state.safety.totalWatts ?? 0;
    const projEgp = state.analytics?.metrics?.projectedMonthlyCostEgp ?? (((avgW * 24 * 30) / 1000) * tariff);
    const showEnergy = isOnline || (hasPrior && kwh > 0);
    const hist = state.history || [];
    const histSpanMin = hist.length > 1 && hist[0]?.ts && hist[hist.length - 1]?.ts
      ? Math.max(0, Math.round((hist[hist.length - 1].ts - hist[0].ts) / 60000))
      : 0;
    const uptimeMin = Math.round(Number(state.diagnostics?.uptimeSec || 0) / 60);
    const obsMinutes = state.analytics?.metrics?.observationMinutes ?? Math.max(histSpanMin, uptimeMin);
    const hasSufficientSample = state.analytics?.metrics?.hasSufficientSample ?? (obsMinutes >= 60 || kwh >= 0.5);

    const kpiKwhEl = document.getElementById('kpiKwh');
    const kpiCostEl = document.getElementById('kpiCost');
    const kpiTariffEl = document.getElementById('kpiTariff');
    const projEl = document.getElementById('kpiProjCost');
    if (kpiKwhEl) {
      kpiKwhEl.textContent = showEnergy ? kwh.toFixed(3) : '--';
      kpiKwhEl.classList.toggle('muted', !isOnline);
    }
    if (kpiCostEl) {
      kpiCostEl.textContent = showEnergy ? costVal.toFixed(2) : '--';
    }
    if (kpiTariffEl) {
      kpiTariffEl.innerHTML = `التعريفة <bdi dir="ltr" class="num">${tariff.toFixed(2)}</bdi> ج.م لكل <bdi dir="ltr" class="num">kWh</bdi>`;
    }
    if (projEl) {
      if (!showEnergy) {
        projEl.innerHTML = 'التوقع الشهري <bdi dir="ltr" class="num">--</bdi>';
      } else if (hasSufficientSample) {
        projEl.innerHTML = `التوقع الشهري <bdi dir="ltr" class="num">${Number(projEgp || 0).toFixed(1)}</bdi> ج.م`;
      } else {
        projEl.textContent = 'التوقع الشهري: بعد ساعة تشغيل';
      }
    }

    // 6. Master ON / OFF & Quick Outlets Strip
    const btnMasterOn = document.getElementById('btnMasterOn');
    const btnMasterOff = document.getElementById('btnMasterOff');
    const iconMasterOn = document.getElementById('iconMasterOn');
    const labelMasterOn = document.getElementById('labelMasterOn');
    const isAuthBlocked = state.transportType === 'backend' && !state.token;
    const allOn = state.outlets.length > 0 && state.outlets.every((o) => Boolean(o.state));
    const allOff = state.outlets.length > 0 && state.outlets.every((o) => !o.state);

    if (btnMasterOn && btnMasterOff) {
      if (!ready) {
        btnMasterOn.disabled = true;
        btnMasterOff.disabled = true;
        btnMasterOn.className = 'btn btn-offline btn-sm';
        btnMasterOn.title = 'غير متصل — يتاح التشغيل عند اتصال ESP32';
        iconMasterOn.className = 'fa-solid fa-lock';
        labelMasterOn.textContent = STRINGS.masterOnNormal;
        btnMasterOff.className = 'btn btn-offline btn-sm';
        btnMasterOff.title = 'غير متصل — يتاح الفصل عند اتصال ESP32';
      } else if (sensorFault || overheat || latched || overload) {
        btnMasterOn.disabled = true;
        btnMasterOff.disabled = allOff;
        btnMasterOn.className = 'btn btn-locked btn-sm';
        btnMasterOn.title = 'التشغيل محظور بسبب حماية الأمان';
        iconMasterOn.className = 'fa-solid fa-lock';
        labelMasterOn.textContent = sensorFault
          ? STRINGS.masterOnSensorFault
          : overheat
            ? STRINGS.masterOnOverheat
            : latched
              ? STRINGS.masterOnLatched
              : STRINGS.masterOnOverload;
        btnMasterOff.className = allOff ? 'btn btn-ghost btn-sm' : (isAuthBlocked ? 'btn btn-offline btn-sm' : 'btn btn-danger btn-sm');
        btnMasterOff.title = allOff ? 'جميع المخارج مطفأة بالفعل' : (isAuthBlocked ? 'سجّل الدخول للتحكم' : 'فصل كل المخارج');
      } else {
        btnMasterOn.disabled = allOn;
        btnMasterOff.disabled = allOff;
        btnMasterOn.className = allOn ? 'btn btn-ghost btn-sm' : (isAuthBlocked ? 'btn btn-offline btn-sm' : 'btn btn-success btn-sm');
        btnMasterOn.title = allOn ? 'جميع المخارج قيد التشغيل بالفعل' : (isAuthBlocked ? 'سجّل الدخول للتحكم' : 'تشغيل كل المخارج');
        iconMasterOn.className = isAuthBlocked && !allOn ? 'fa-solid fa-lock' : 'fa-solid fa-power-off';
        labelMasterOn.textContent = STRINGS.masterOnNormal;
        btnMasterOff.className = allOff ? 'btn btn-ghost btn-sm' : (isAuthBlocked ? 'btn btn-offline btn-sm' : 'btn btn-danger btn-sm');
        btnMasterOff.title = allOff ? 'جميع المخارج مطفأة بالفعل' : (isAuthBlocked ? 'سجّل الدخول للتحكم' : 'فصل كل المخارج');
      }
      btnMasterOn.setAttribute('aria-disabled', String(btnMasterOn.disabled || isAuthBlocked));
      btnMasterOff.setAttribute('aria-disabled', String(btnMasterOff.disabled || isAuthBlocked));
    }

    state.outlets.forEach((o) => {
      const tile = document.getElementById(`quickTile${o.id}`);
      const imgEl = document.getElementById(`quickTileImg${o.id}`);
      const title = document.getElementById(`quickTileTitle${o.id}`);
      const prio = document.getElementById(`quickTilePrio${o.id}`);
      const sw = document.getElementById(`quickTileSwitch${o.id}`);
      const wattsEl = document.getElementById(`quickTileWatts${o.id}`);
      const ampsEl = document.getElementById(`quickTileAmps${o.id}`);
      const barEl = document.getElementById(`quickTileBar${o.id}`);
      const tripBox = document.getElementById(`quickTileTripBox${o.id}`);
      const tripReasonEl = document.getElementById(`quickTileTripReason${o.id}`);
      const reenableBtn = document.getElementById(`btnQuickReenable${o.id}`);
      if (!tile || !sw) return;

      const tripInfo = getOutletTripInfo(state, o.id);
      const isTripped = Boolean(tripInfo && !o.state);
      tile.classList.toggle('tripped', isTripped);
      tile.classList.toggle('tile-offline', !ready && !isTripped);

      if (imgEl) {
        const iconKey = resolveDeviceIconKey(o.id, o.name);
        const nextSrc = `/assets/svg/devices-3d/${iconKey}-${ready && o.state ? 'on' : 'off'}.svg`;
        if (imgEl.getAttribute('src') !== nextSrc) imgEl.setAttribute('src', nextSrc);
      }

      if (title) {
        title.textContent = o.name ? o.name.split('/')[0].trim() : `مخرج ${o.id}`;
        title.title = title.textContent;
      }
      const pNum = o.priority || o.id;
      const prioWord = PRIORITY_LABELS[pNum] || `أولوية ${pNum}`;
      const isProtected = Boolean(o.isProtected || o.protectedFromAllOff || pNum === 1);
      if (prio) {
        prio.className = `o-prio${isProtected ? ' prot' : ''}`;
        prio.textContent = isProtected ? `${prioWord} • محمي من فصل الكل` : prioWord;
      }

      const isBlocked = !ready || (!o.state && (sensorFault || overheat || latched || overload));
      sw.disabled = isBlocked;
      sw.setAttribute('aria-checked', ready && o.state ? 'true' : 'false');
      sw.setAttribute('aria-disabled', String(isBlocked || isAuthBlocked));
      sw.classList.toggle('switch-offline', !ready);
      sw.classList.toggle('switch-locked', isTripped || isBlocked || (ready && isAuthBlocked));
      sw.title = !ready
        ? STRINGS.offLabel
        : isAuthBlocked
          ? 'سجّل الدخول للتحكم'
          : isTripped
            ? 'فصل أمان — اضغط إعادة التشغيل للتأكيد'
            : (o.state ? `فصل مخرج ${o.id}` : `تشغيل مخرج ${o.id}`);

      if (tripBox) {
        if (isTripped) {
          tripBox.classList.remove('hidden');
          if (tripReasonEl) tripReasonEl.textContent = tripInfo.reason || 'فصل أمان';
          if (reenableBtn) reenableBtn.disabled = !ready;
        } else {
          tripBox.classList.add('hidden');
        }
      }

      if (isTripped) {
        if (wattsEl) {
          wattsEl.textContent = STRINGS.trippedOutletLabel;
          wattsEl.className = 'o-watts tripped';
        }
        if (ampsEl) ampsEl.textContent = '';
        if (barEl) {
          barEl.style.setProperty('--load-pct', '100%');
          barEl.classList.remove('load-warn');
          barEl.classList.add('load-danger');
        }
      } else if (!ready) {
        if (wattsEl) {
          wattsEl.textContent = '--';
          wattsEl.className = 'o-watts num offline';
        }
        if (ampsEl) ampsEl.textContent = '';
        if (barEl) {
          barEl.style.setProperty('--load-pct', '0%');
          barEl.classList.remove('load-warn', 'load-danger');
        }
      } else {
        const w = o.state ? Math.round(o.currentWatts || 0) : 0;
        const a = o.state ? Number(o.currentAmps || 0) : 0;
        if (wattsEl) {
          wattsEl.innerHTML = `<bdi dir="ltr" style="white-space:nowrap">${w} W</bdi>`;
          wattsEl.className = 'o-watts num';
        }
        if (ampsEl) ampsEl.innerHTML = `<bdi dir="ltr" style="white-space:nowrap">${a.toFixed(2)} / ${th.perOutletSafeAmps.toFixed(1)} A</bdi>`;
        if (barEl) {
          const pct = o.state ? Math.min(100, Math.max(0, (a / th.perOutletSafeAmps) * 100)) : 0;
          barEl.style.setProperty('--load-pct', `${pct.toFixed(1)}%`);
          barEl.classList.toggle('load-warn', o.state && a >= th.perOutletSafeAmps * 0.72 && a < th.perOutletSafeAmps * 0.93);
          barEl.classList.toggle('load-danger', o.state && a >= th.perOutletSafeAmps * 0.93);
        }
      }
    });

    // 7. Load Protection + Chart + Health + Feed + Scenes + Drawer
    renderLoadProtectionLadder(state, ready);

    const activeRange = state.chartRange || '30';
    document.querySelectorAll('.range-pill[data-range]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.range === activeRange);
    });
    if (state.history !== lastHistoryRef || state.logs !== lastLogsRef || activeRange !== lastChartRange) {
      lastHistoryRef = state.history;
      lastLogsRef = state.logs;
      lastChartRange = activeRange;
      renderPowerChart(state.history, activeRange, state.logs);
    }

    renderSystemHealthAndFeed(state, ready, { sensorFault, overheat, latched, overload });
    if (state.scenes !== lastScenesRef || ready !== lastScenesReady) {
      lastScenesRef = state.scenes;
      lastScenesReady = ready;
      renderScenes(state, ready, controller);
    }
    renderActivityDrawer(state);

    // 8. Sub-screens
    patchOutletCards(state);
    renderEnergyView(state);

    // 9. Voice Dock
    const micBtn = document.getElementById('btnVoiceMic');
    const micIcon = document.getElementById('iconVoiceMic');
    const speakBtn = document.getElementById('btnVoiceSpeakToggle');
    const speakIcon = document.getElementById('iconVoiceSpeak');
    const langLabel = document.getElementById('labelVoiceLang');
    const statusHint = document.getElementById('assistantStatusHint');
    const cmdInput = document.getElementById('assistantCommandInput');
    const bar = state.assistantBar || {};
    const voiceInfo = state.voiceStatus || {};

    if (micBtn && micIcon) {
      micBtn.className = bar.listening ? 'voice-mic-btn live' : (bar.speaking ? 'voice-mic-btn live-ok' : 'voice-mic-btn');
      micIcon.className = bar.listening ? 'fa-solid fa-stop' : (bar.speaking ? 'fa-solid fa-waveform-lines fa-beat' : 'fa-solid fa-microphone');
    }
    if (speakBtn && speakIcon) {
      const spOn = bar.voiceReplyEnabled !== false;
      speakBtn.className = spOn ? 'dock-mini-btn ok' : 'dock-mini-btn';
      speakIcon.className = spOn ? 'fa-solid fa-volume-high' : 'fa-solid fa-volume-xmark';
    }
    if (langLabel) {
      const isEn = (bar.lang || 'ar-EG').startsWith('en');
      langLabel.textContent = isEn ? 'EN' : 'ع';
      if (cmdInput) cmdInput.placeholder = isEn ? 'Speak or type command' : 'قل أمراً أو اكتبه';
    }
    if (statusHint && bar.statusText) {
      statusHint.textContent = bar.statusText;
      statusHint.title = bar.statusText;
      statusHint.className = `assistant-status ${bar.statusMode || ''}`;
    }

    // 10. Settings Badges & Diagnostics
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
        voiceAiBadge.textContent = 'المساعد الذكي المتقدم مفعّل';
        if (voiceAiHint) voiceAiHint.textContent = 'متصل وجاهز للفهم السياقي والنطق الطبيعي بالعربية والإنجليزية.';
      } else if (voiceInfo.circuitOpen) {
        voiceAiBadge.className = 'badge badge-p3';
        voiceAiBadge.textContent = 'المحلل المدمج نشط';
        if (voiceAiHint) voiceAiHint.textContent = `سيتم إعادة محاولة الاتصال بعد ${Math.ceil((voiceInfo.cooldownRemainingMs || 0) / 1000)} ث.`;
      } else {
        voiceAiBadge.className = 'badge badge-p2';
        voiceAiBadge.textContent = 'المحلل الصوتي المدمج';
        if (voiceAiHint) voiceAiHint.textContent = 'المساعد الصوتي المتقدم غير مفعّل — المحلل المدمج نشط.';
      }
    }

    const diagConn = document.getElementById('diagConnMode');
    const diagIp = document.getElementById('diagIp');
    const diagRssi = document.getElementById('diagRssi');
    const diagFw = document.getElementById('diagFw');
    const diagLastTrip = document.getElementById('diagLastTrip');
    const d = state.diagnostics || {};
    const diagRssiVal = d.rssi ?? d.wifiRssi ?? d.signal ?? null;
    const diagFwVal = d.firmwareVersion || d.firmware || d.fw || d.fwVersion || null;
    if (diagConn) {
      diagConn.textContent = state.transportType === 'mock'
        ? 'وضع المحاكاة (بيانات تجريبية)'
        : (state.isOnline ? (state.connectionMode === 'ws' ? 'WSS Port 443' : 'MQTT TLS') : 'Offline');
    }
    if (diagIp) diagIp.textContent = state.isOnline && d.ip ? d.ip : '--';
    if (diagRssi) diagRssi.textContent = state.isOnline && diagRssiVal !== null && diagRssiVal !== undefined ? `${diagRssiVal} dBm` : '--';
    if (diagFw) diagFw.textContent = state.isOnline && diagFwVal ? diagFwVal : '--';
    if (diagLastTrip) diagLastTrip.textContent = d.lastTripReason || state.safety.lastTripReason || 'لا يوجد فصل أمان';
  }

  store.subscribe(render);
  render(store.getState());
}
