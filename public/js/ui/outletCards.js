/**
 * Builds 4 Outlet Cards ONCE and patches DOM in place with 15s Edit-Lock protection.
 * Supports shared Website + Mobile App outlet naming & protection lock (`PATCH /api/outlets/:id`).
 */

import { OUTLET_META, STRINGS } from '../strings.js';
import { store } from '../core/store.js';
import {
  isOverheatLocked,
  isOverloadLocked,
  isSensorFaultLocked,
  isOvercurrentLatched,
  isDeviceReady,
  getOutletTripInfo
} from '../core/safety.js';

const editLockUntil = {}; // { [outletId]: timestampMs }

function markEditing(id) {
  editLockUntil[id] = Date.now() + 15000;
}

function formatSec(sec) {
  const m = String(Math.floor(sec / 60)).padStart(2, '0');
  const s = String(sec % 60).padStart(2, '0');
  return `${m}:${s}`;
}

export function initOutletCards(controller, { openConfirmModal } = {}) {
  const container = document.getElementById('outletsContainer');
  if (!container) return;

  container.innerHTML = OUTLET_META.map((m) => `
    <article id="cardOutlet${m.id}" class="card outlet-card">
      <div class="outlet-top">
        <div style="min-width:0">
          <div class="section-title">
            <span id="dotOutlet${m.id}" class="dot"></span>
            <span>${m.name}</span>
            <span class="num" style="font-size:.7rem;color:var(--mute)">${m.code}</span>
            <span id="protBadgeOutlet${m.id}" class="badge badge-ok hidden" title="محمي من الفصل الجماعي التلقائي">🛡️ محمي</span>
          </div>
          <p id="descOutlet${m.id}" class="section-sub outlet-desc" style="margin-top:2px" title="${m.desc}">${m.desc}</p>
        </div>
        <span id="prioBadgeOutlet${m.id}" class="badge ${m.badgeClass} num">${m.badge}</span>
      </div>

      <div class="outlet-metrics">
        <div>
          <div class="metric-lbl">تيار (ACS712)</div>
          <div id="ampsOutlet${m.id}" class="metric-val num" dir="ltr" style="color:var(--accent)">-- A</div>
        </div>
        <div>
          <div class="metric-lbl">قدرة تقديرية</div>
          <div id="wattsOutlet${m.id}" class="metric-val num" dir="ltr" style="color:var(--accent-2)">-- W</div>
        </div>
        <div>
          <div class="metric-lbl">طاقة</div>
          <div id="kwhOutlet${m.id}" class="metric-val num" dir="ltr" style="color:var(--warn)">--</div>
        </div>
      </div>

      <div class="o-track outlet-load-track" title="مؤشر الحمل (الحد المستمر ‎7 A‎)">
        <div id="loadBarOutlet${m.id}" class="o-track-fill"></div>
      </div>

      <div class="outlet-toggle-row">
        <span id="stateLabelOutlet${m.id}" style="font-size:.82rem;font-weight:800;color:var(--dim)">مُطفأ</span>
        <button id="switchOutlet${m.id}" class="switch" role="switch" aria-checked="false" aria-label="تشغيل أو فصل ${m.name}">
          <span class="switch-track"><span class="switch-thumb"></span></span>
        </button>
      </div>

      <div id="tripBannerOutlet${m.id}" class="outlet-trip-box hidden">
        <span id="tripReasonOutlet${m.id}"></span>
        <button id="btnReenableOutlet${m.id}" type="button" class="btn-reenable">
          <i class="fa-solid fa-rotate-right"></i>
          <span>إعادة التشغيل</span>
        </button>
      </div>

      <details class="schedule-details">
        <summary>
          <span><i class="fa-regular fa-clock"></i> الجدولة والمؤقت والتخصيص</span>
          <span id="schBadgeOutlet${m.id}" style="font-size:.72rem;color:var(--mute)">مُطفأ ▾</span>
        </summary>
        <div class="schedule-body">
          <!-- Shared Name & Critical Protection Lock -->
          <div class="field">
            <label class="field-label" for="metaName${m.id}">اسم الجهاز المتصل (يتزامن مع التطبيق)</label>
            <div class="timer-row">
              <input id="metaName${m.id}" type="text" class="input" maxlength="60" value="${m.desc}">
              <button id="btnSaveMeta${m.id}" type="button" class="btn btn-ghost btn-sm" style="flex-shrink:0">حفظ</button>
            </div>
          </div>
          <label class="checkbox-row" style="min-height:34px">
            <input type="checkbox" id="metaProt${m.id}" ${m.id === 1 ? 'checked' : ''}>
            <span>🛡️ مخرج حرج (محمي من تخفيف الحمل والإطفاء الجماعي)</span>
          </label>

          <div style="border-top:1px solid var(--border);padding-top:10px;display:flex;flex-direction:column;gap:8px">
            <div class="section-header">
              <span style="font-size:.76rem;font-weight:700">جدولة يومية (Cron + NTP)</span>
              <label class="checkbox-row" style="min-height:36px">
                <input type="checkbox" id="schEn${m.id}">
                <span>تفعيل</span>
              </label>
            </div>
            <div class="schedule-times">
              <div class="field">
                <label class="field-label" for="schOn${m.id}">تشغيل</label>
                <input id="schOn${m.id}" type="time" value="08:00" class="input num">
              </div>
              <div class="field">
                <label class="field-label" for="schOff${m.id}">فصل</label>
                <input id="schOff${m.id}" type="time" value="23:00" class="input num">
              </div>
            </div>
            <button id="btnSaveSch${m.id}" type="button" class="btn btn-ghost btn-sm">حفظ الجدول في السيرفر والـ ESP32</button>
          </div>

          <div style="border-top:1px solid var(--border);padding-top:10px;display:flex;flex-direction:column;gap:8px">
            <div class="section-header" style="font-size:.75rem">
              <span style="color:var(--dim);font-weight:700">مؤقت سريع (عكس الحالة)</span>
              <span id="timerLabel${m.id}" class="num" style="color:var(--accent);font-weight:800">مُطفأ</span>
            </div>
            <div class="timer-row">
              <select id="timerSel${m.id}" class="select" aria-label="مدة المؤقت لمخرج ${m.id}">
                <option value="10">10 ثوانٍ</option>
                <option value="60">1 دقيقة</option>
                <option value="300">5 دقائق</option>
                <option value="1800">30 دقيقة</option>
                <option value="3600">1 ساعة</option>
              </select>
              <button id="btnTimer${m.id}" type="button" class="btn btn-primary btn-sm" style="flex-shrink:0">ضبط</button>
            </div>
          </div>
        </div>
      </details>
    </article>
  `).join('');

  OUTLET_META.forEach((m) => {
    const id = m.id;
    const sw = document.getElementById(`switchOutlet${id}`);
    const reenableBtn = document.getElementById(`btnReenableOutlet${id}`);

    const handleReenableClick = () => {
      if (controller.ensureAuth && !controller.ensureAuth()) return;
      const st = store.getState();
      const outlet = st.outlets.find((o) => o.id === id);
      const name = outlet?.name || m.name;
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
      const trip = getOutletTripInfo(st, id);
      const isChecked = sw.getAttribute('aria-checked') === 'true';
      if (!isChecked && trip) {
        handleReenableClick();
        return;
      }
      controller.setOutlet(id, !isChecked, { shakeTarget: `outlet-${id}` });
    });

    reenableBtn?.addEventListener('click', handleReenableClick);

    ['schEn', 'schOn', 'schOff', 'metaName', 'metaProt'].forEach((prefix) => {
      const el = document.getElementById(`${prefix}${id}`);
      el?.addEventListener('focus', () => markEditing(id));
      el?.addEventListener('input', () => markEditing(id));
      el?.addEventListener('change', () => markEditing(id));
    });

    document.getElementById(`btnSaveMeta${id}`)?.addEventListener('click', () => {
      editLockUntil[id] = 0;
      const name = document.getElementById(`metaName${id}`).value.trim();
      const isProtected = document.getElementById(`metaProt${id}`).checked;
      controller.updateOutletMeta(id, { name, isProtected });
    });

    document.getElementById(`metaProt${id}`)?.addEventListener('change', (e) => {
      editLockUntil[id] = 0;
      controller.updateOutletMeta(id, { isProtected: e.target.checked });
    });

    document.getElementById(`btnSaveSch${id}`)?.addEventListener('click', () => {
      editLockUntil[id] = 0;
      const enabled = document.getElementById(`schEn${id}`).checked;
      const onTime = document.getElementById(`schOn${id}`).value || '08:00';
      const offTime = document.getElementById(`schOff${id}`).value || '23:00';
      controller.setSchedule(id, enabled, onTime, offTime);
    });

    document.getElementById(`btnTimer${id}`)?.addEventListener('click', () => {
      const sec = parseInt(document.getElementById(`timerSel${id}`).value, 10);
      controller.setTimer(id, sec);
    });
  });
}

export function patchOutletCards(state) {
  const ready = isDeviceReady(state);
  const sensorFault = isSensorFaultLocked(state.safety);
  const overheat = isOverheatLocked(state.safety);
  const latched = isOvercurrentLatched(state.safety);
  const overload = isOverloadLocked(state.safety);
  const now = Date.now();

  state.outlets.forEach((o) => {
    const card = document.getElementById(`cardOutlet${o.id}`);
    const dot = document.getElementById(`dotOutlet${o.id}`);
    const desc = document.getElementById(`descOutlet${o.id}`);
    const protBadge = document.getElementById(`protBadgeOutlet${o.id}`);
    const ampsEl = document.getElementById(`ampsOutlet${o.id}`);
    const wattsEl = document.getElementById(`wattsOutlet${o.id}`);
    const kwhEl = document.getElementById(`kwhOutlet${o.id}`);
    const stateLabel = document.getElementById(`stateLabelOutlet${o.id}`);
    const sw = document.getElementById(`switchOutlet${o.id}`);
    const tripBanner = document.getElementById(`tripBannerOutlet${o.id}`);
    const tripReasonEl = document.getElementById(`tripReasonOutlet${o.id}`);
    const reenableBtn = document.getElementById(`btnReenableOutlet${o.id}`);
    if (!card || !sw) return;

    const isOnline = Boolean(state.isOnline);
    const tripInfo = getOutletTripInfo(state, o.id);
    if (desc && o.name) {
      desc.textContent = o.name;
      desc.title = o.name;
    }
    if (protBadge) protBadge.classList.toggle('hidden', !o.isProtected);
    const outletAmps = Number(o.currentAmps || 0);
    ampsEl.textContent = isOnline ? `${outletAmps.toFixed(2)} A` : '--';
    ampsEl.style.color = !isOnline ? 'var(--mute)' : (outletAmps >= 6.5 ? 'var(--danger)' : outletAmps >= 5.0 ? 'var(--warn)' : 'var(--ok)');
    wattsEl.textContent = isOnline ? `${Math.round(o.currentWatts || 0)} W` : '--';
    wattsEl.style.color = !isOnline ? 'var(--mute)' : 'var(--accent)';
    kwhEl.textContent = isOnline ? `${Number(o.totalKwh || 0).toFixed(3)} kWh` : '--';
    kwhEl.style.color = !isOnline ? 'var(--mute)' : 'var(--warn)';

    const loadBar = document.getElementById(`loadBarOutlet${o.id}`);
    if (loadBar) {
      const pct = isOnline && o.state ? Math.min(100, Math.max(0, (outletAmps / 7) * 100)) : 0;
      loadBar.style.setProperty('--load-pct', `${pct.toFixed(1)}%`);
      loadBar.classList.toggle('load-warn', isOnline && o.state && outletAmps >= 5.0 && outletAmps < 6.5);
      loadBar.classList.toggle('load-danger', isOnline && o.state && outletAmps >= 6.5);
    }
    const isAuthBlocked = state.transportType === 'backend' && !state.token;
    const isPending = (state.pendingUntil?.[o.id] || 0) > now;
    sw.setAttribute('aria-checked', ready && o.state ? 'true' : 'false');
    sw.setAttribute('aria-disabled', (!ready || isPending || isAuthBlocked) ? 'true' : 'false');
    sw.disabled = !ready || isPending;

    const timerBtn = document.getElementById(`btnTimer${o.id}`);
    const schBtn = document.getElementById(`btnSaveSch${o.id}`);
    if (timerBtn) timerBtn.disabled = !ready;
    if (schBtn) schBtn.disabled = !ready;
    if (reenableBtn) reenableBtn.disabled = !ready;

    card.classList.remove('card-on', 'card-locked', 'card-warn', 'card-offline', 'card-pending', 'card-tripped');
    sw.classList.remove('switch-locked', 'switch-offline', 'switch-pending');

    if (tripBanner) {
      if (tripInfo && !o.state) {
        tripBanner.classList.remove('hidden');
        if (tripReasonEl) tripReasonEl.textContent = tripInfo.reason || 'فصل تلقائي للحماية';
      } else {
        tripBanner.classList.add('hidden');
      }
    }

    if (!ready) {
      if (tripInfo && !o.state) {
        card.classList.add('card-tripped');
        card.title = `${tripInfo.reason} (غير متصل حالياً)`;
        sw.classList.add('switch-offline');
        dot.style.background = 'var(--danger)';
        stateLabel.textContent = STRINGS.trippedOutletLabel;
        stateLabel.style.color = 'var(--danger)';
      } else {
        card.classList.add('card-offline');
        card.title = '';
        sw.classList.add('switch-offline');
        sw.title = STRINGS.offLabel;
        dot.style.background = 'var(--mute)';
        stateLabel.textContent = STRINGS.offLabel;
        stateLabel.title = STRINGS.offLabel;
        stateLabel.style.color = 'var(--mute)';
      }
    } else if (isPending) {
      card.title = '';
      sw.title = 'جاري التنفيذ...';
      card.classList.add('card-pending');
      sw.classList.add('switch-pending');
      dot.style.background = 'var(--warn)';
      stateLabel.textContent = '⏳ جاري التنفيذ (بانتظار تأكيد ESP32)...';
      stateLabel.style.color = 'var(--warn)';
    } else if (o.state) {
      card.title = '';
      sw.title = `فصل ${o.name || `مخرج ${o.id}`}`;
      card.classList.add('card-on');
      dot.style.background = 'var(--accent-2)';
      stateLabel.textContent = STRINGS.onLabel;
      stateLabel.style.color = 'var(--accent-2)';
    } else if (tripInfo) {
      card.title = tripInfo.fullReason || tripInfo.reason;
      sw.title = 'فُصل للحماية — اضغط إعادة التشغيل للتأكيد';
      card.classList.add('card-tripped');
      sw.classList.add('switch-locked');
      dot.style.background = 'var(--danger)';
      stateLabel.textContent = STRINGS.trippedOutletLabel;
      stateLabel.style.color = 'var(--danger)';
    } else if (sensorFault) {
      card.title = '';
      sw.title = 'محظور بسبب عطل الحساس';
      card.classList.add('card-locked');
      sw.classList.add('switch-locked');
      dot.style.background = 'var(--danger)';
      stateLabel.textContent = STRINGS.sensorFaultOutletLabel;
      stateLabel.style.color = 'var(--danger)';
    } else if (overheat) {
      card.title = '';
      sw.title = 'محظور بسبب ارتفاع الحرارة';
      card.classList.add('card-locked');
      sw.classList.add('switch-locked');
      dot.style.background = 'var(--danger)';
      stateLabel.textContent = STRINGS.overheatOutletLabel;
      stateLabel.style.color = 'var(--danger)';
    } else if (latched) {
      card.title = '';
      sw.title = 'قفل دائم للتيار الزائد';
      card.classList.add('card-locked');
      sw.classList.add('switch-locked');
      dot.style.background = 'var(--danger)';
      stateLabel.textContent = STRINGS.latchedOutletLabel;
      stateLabel.style.color = 'var(--danger)';
    } else if (overload) {
      card.title = '';
      sw.title = 'محظور بسبب زيادة الحمل';
      card.classList.add('card-warn');
      sw.classList.add('switch-locked');
      dot.style.background = 'var(--warn)';
      stateLabel.textContent = STRINGS.overloadOutletLabel;
      stateLabel.style.color = 'var(--warn)';
    } else {
      card.title = '';
      sw.title = `تشغيل ${o.name || `مخرج ${o.id}`}`;
      dot.style.background = 'var(--mute)';
      stateLabel.textContent = STRINGS.offLabel;
      stateLabel.style.color = 'var(--dim)';
    }

    if (ready && !isPending && isAuthBlocked) {
      sw.classList.add('switch-locked');
      sw.title = 'سجّل الدخول للتحكم';
    }

    const sch = state.schedules.find((s) => s.outletId === o.id);
    const enEl = document.getElementById(`schEn${o.id}`);
    const onEl = document.getElementById(`schOn${o.id}`);
    const offEl = document.getElementById(`schOff${o.id}`);
    const metaNameEl = document.getElementById(`metaName${o.id}`);
    const metaProtEl = document.getElementById(`metaProt${o.id}`);
    const schBadge = document.getElementById(`schBadgeOutlet${o.id}`);

    const isEditing =
      (editLockUntil[o.id] || 0) > now ||
      document.activeElement === enEl ||
      document.activeElement === onEl ||
      document.activeElement === offEl ||
      document.activeElement === metaNameEl ||
      document.activeElement === metaProtEl;

    if (!isEditing) {
      if (metaNameEl && o.name) metaNameEl.value = o.name;
      if (metaProtEl) metaProtEl.checked = Boolean(o.isProtected);
      if (sch && enEl && onEl && offEl && schBadge) {
        enEl.checked = Boolean(sch.enabled);
        if (sch.onTime) onEl.value = sch.onTime;
        if (sch.offTime) offEl.value = sch.offTime;
        schBadge.textContent = sch.enabled ? `${sch.onTime}–${sch.offTime} ▾` : 'مُطفأ ▾';
        schBadge.style.color = sch.enabled ? 'var(--accent-2)' : 'var(--mute)';
      }
    }

    const timerEl = document.getElementById(`timerLabel${o.id}`);
    if (timerEl) {
      const rem = state.timers[o.id];
      if (rem > 0) {
        const actionWord = o.state ? 'فصل' : 'تشغيل';
        timerEl.textContent = `${actionWord} بعد ${formatSec(rem)}`;
      } else {
        timerEl.textContent = 'مُطفأ';
      }
    }
  });
}
