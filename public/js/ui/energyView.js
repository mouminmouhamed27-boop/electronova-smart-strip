/**
 * Screen 3: Energy & Billing Breakdown View (XSS-safe DOM creation)
 */

function renderBdiText(el, text) {
  el.textContent = '';
  const bdi = document.createElement('bdi');
  bdi.dir = 'ltr';
  bdi.className = 'num';
  bdi.style.whiteSpace = 'nowrap';
  bdi.textContent = text;
  el.appendChild(bdi);
}

function renderSlabLabelSafe(el, rawLabel) {
  const str = String(rawLabel || '');
  const re = /(\d+(?:\.\d+)?(?:\s*[–-]\s*\d+(?:\.\d+)?|\+)?\s*kWh)/gi;
  el.textContent = '';
  let lastIdx = 0;
  let match;
  while ((match = re.exec(str)) !== null) {
    if (match.index > lastIdx) {
      el.appendChild(document.createTextNode(str.slice(lastIdx, match.index)));
    }
    const bdi = document.createElement('bdi');
    bdi.dir = 'ltr';
    bdi.className = 'num';
    bdi.style.whiteSpace = 'nowrap';
    bdi.textContent = match[1];
    el.appendChild(bdi);
    lastIdx = re.lastIndex;
  }
  if (lastIdx < str.length) {
    el.appendChild(document.createTextNode(str.slice(lastIdx)));
  }
}

export function renderEnergyView(state) {
  const kwhEl = document.getElementById('enTotalKwh');
  const costEl = document.getElementById('enTotalCost');
  const tariffEl = document.getElementById('enTariff');
  const topEl = document.getElementById('enTopOutlet');
  const peakEl = document.getElementById('enPeakWatts');
  const avgEl = document.getElementById('enAvgWatts');
  const projCostEl = document.getElementById('enProjCost');
  const projKwhEl = document.getElementById('enProjKwh');
  const listEl = document.getElementById('energyBreakdown');
  if (!kwhEl || !listEl) return;

  const tariff = state.tariffEgp || 1.25;
  const billingMode = state.analytics?.billingMode || state.billingMode || 'egypt_tiers';
  const totalKwh = Number(state.safety.totalKwh || 0);
  const totalCost = Number(state.analytics?.totalCostEgp ?? state.safety.costEgp ?? totalKwh * tariff);
  const isOnline = Boolean(state.isOnline);

  kwhEl.textContent = isOnline ? totalKwh.toFixed(3) : '--';
  kwhEl.classList.toggle('muted', !isOnline);
  costEl.textContent = isOnline ? totalCost.toFixed(2) : '--';

  if (billingMode === 'egypt_tiers') {
    tariffEl.textContent = 'شرائح مصر';
  } else {
    renderBdiText(tariffEl, `${tariff.toFixed(2)} EGP/kWh`);
  }

  const slabBadge = document.getElementById('enSlabBadge');
  if (slabBadge) {
    const rawSlab = state.analytics?.slabLabel || (billingMode === 'egypt_tiers' ? 'شرائح مصر التلقائية' : `سعر ثابت (${tariff.toFixed(2)} ج.م)`);
    renderSlabLabelSafe(slabBadge, rawSlab);
  }

  const modeSelect = document.getElementById('cfgBillingMode');
  const rateInput = document.getElementById('cfgTariffRate');
  const fixedWrap = document.getElementById('fixedTariffWrap');
  if (modeSelect && document.activeElement !== modeSelect) {
    modeSelect.value = billingMode;
    fixedWrap?.classList.toggle('hidden', billingMode !== 'fixed');
  }
  if (rateInput && document.activeElement !== rateInput) {
    rateInput.value = Number(tariff).toFixed(2);
  }

  if (!isOnline) {
    topEl.textContent = '--';
    peakEl.textContent = '--';
    avgEl.textContent = '--';
    projKwhEl.textContent = '--';
    projCostEl.textContent = '--';
  } else {
    // Highest consuming outlet right now
    const sortedNow = [...state.outlets].sort((a, b) => (b.currentWatts || 0) - (a.currentWatts || 0));
    const highestNow = sortedNow[0];
    if (highestNow && highestNow.currentWatts > 0) {
      topEl.textContent = `مخرج ${highestNow.id} (`;
      const bdi = document.createElement('bdi');
      bdi.dir = 'ltr';
      bdi.className = 'num';
      bdi.style.whiteSpace = 'nowrap';
      bdi.textContent = `${Math.round(highestNow.currentWatts)} W`;
      topEl.appendChild(bdi);
      topEl.appendChild(document.createTextNode(')'));
    } else {
      topEl.textContent = 'لا يوجد حمل نشط';
    }

    // Metrics from backend analytics or computed live from history
    const metrics = state.analytics?.metrics;
    let peakWatts = metrics?.peakWattsRecorded;
    let avgWatts = metrics?.averageWatts;
    let projKwh = metrics?.projectedMonthlyKwh;
    let projCost = metrics?.projectedMonthlyCostEgp;
    const hist = state.history || [];
    const histSpanMin = hist.length > 1 && hist[0]?.ts && hist[hist.length - 1]?.ts
      ? Math.max(0, Math.round((hist[hist.length - 1].ts - hist[0].ts) / 60000))
      : 0;
    const uptimeMin = Math.round(Number(state.diagnostics?.uptimeSec || 0) / 60);
    const observationMinutes = metrics?.observationMinutes ?? Math.max(histSpanMin, uptimeMin);
    const hasSufficientSample = metrics?.hasSufficientSample ?? (observationMinutes >= 60 || totalKwh >= 0.5);

    if (peakWatts === undefined) {
      const pts = hist.map((h) => h.watts || 0);
      peakWatts = pts.length > 0 ? Math.max(...pts) : state.safety.totalWatts;
      avgWatts = pts.length > 0 ? Math.round(pts.reduce((s, v) => s + v, 0) / pts.length) : state.safety.totalWatts;
      projKwh = Number(((avgWatts * 24 * 30) / 1000).toFixed(2));
      projCost = Number((projKwh * tariff).toFixed(2));
    }

    peakEl.textContent = String(Math.round(peakWatts || 0));
    renderBdiText(avgEl, `${Math.round(avgWatts || 0)} W`);
    if (Number(projCost || 0) > 0) {
      if (hasSufficientSample) {
        renderBdiText(projKwhEl, `${Number(projKwh || 0).toFixed(1)} kWh`);
      } else {
        projKwhEl.textContent = 'لو استمر الحمل (';
        const bdi = document.createElement('bdi');
        bdi.dir = 'ltr';
        bdi.className = 'num';
        bdi.style.whiteSpace = 'nowrap';
        bdi.textContent = `${Number(projKwh || 0).toFixed(1)} kWh`;
        projKwhEl.appendChild(bdi);
        projKwhEl.appendChild(document.createTextNode(')'));
      }
      projCostEl.textContent = Number(projCost || 0).toFixed(2);
    } else {
      projKwhEl.textContent = 'يتطلب وقت تشغيل أطول';
      projCostEl.textContent = '--';
    }
  }

  // Per-outlet breakdown bars
  const outletRows = state.analytics?.outlets || state.outlets;
  const sumOutletKwh = outletRows.reduce((acc, o) => acc + Number(o.totalKwh || 0), 0);
  const sumOutletWatts = outletRows.reduce((acc, o) => acc + Number(o.currentWatts || 0), 0);

  listEl.innerHTML = '';
  outletRows.forEach((o) => {
    const kwh = Number(o.totalKwh || 0);
    const watts = Math.round(o.currentWatts || 0);
    let pct = 0;
    if (isOnline) {
      if (typeof o.sharePercentage === 'number' && sumOutletKwh > 0) {
        pct = o.sharePercentage;
      } else if (sumOutletKwh > 0) {
        pct = Number(((kwh / sumOutletKwh) * 100).toFixed(1));
      } else if (sumOutletWatts > 0) {
        pct = Number(((watts / sumOutletWatts) * 100).toFixed(1));
      }
    }

    const row = document.createElement('div');
    row.className = 'energy-row';

    const head = document.createElement('div');
    head.className = 'energy-row-head';

    const left = document.createElement('span');
    left.textContent = `مخرج ${o.id} — ${o.name || ''}`;

    const right = document.createElement('span');
    right.className = 'num';
    right.style.color = isOnline ? 'var(--accent)' : 'var(--mute)';
    if (isOnline) {
      renderBdiText(right, `${kwh.toFixed(3)} kWh (${pct.toFixed(1)}%) • ${watts} W`);
    } else {
      right.textContent = '--';
    }

    head.appendChild(left);
    head.appendChild(right);

    const track = document.createElement('div');
    track.className = 'bar-track';
    const fill = document.createElement('div');
    fill.className = 'bar-fill bar-fill-lg';
    fill.style.width = isOnline ? `${Math.min(100, Math.max(0, pct))}%` : '0%';
    fill.style.background = o.id === 1 ? 'var(--accent-2)' : o.id === 2 ? 'var(--accent)' : o.id === 3 ? 'var(--warn)' : 'var(--danger)';
    track.appendChild(fill);

    row.appendChild(head);
    row.appendChild(track);
    listEl.appendChild(row);
  });
}
