const storage = require('./storageService');

/**
 * Compute monthly residential electricity estimate (EGP) using standard Egyptian progressive slabs.
 * Slabs 1-2 apply up to 100 kWh; 101-650 start from 0 at 0.95/1.55/1.95; >650 and >1000 apply top slab.
 */
function calculateEgyptTieredBillEgp(kwhInput) {
  const kwh = Math.max(0, Number(kwhInput) || 0);
  if (kwh <= 0) return { costEgp: 0, slabLabel: 'الشريحة 1 (0–50 kWh)', effectiveRate: 0.68 };
  if (kwh <= 50) return { costEgp: +(kwh * 0.68).toFixed(2), slabLabel: 'الشريحة 1 (0–50 kWh)', effectiveRate: 0.68 };
  if (kwh <= 100) return { costEgp: +(50 * 0.68 + (kwh - 50) * 0.78).toFixed(2), slabLabel: 'الشريحة 2 (51–100 kWh)', effectiveRate: 0.78 };
  if (kwh <= 200) return { costEgp: +(kwh * 0.95).toFixed(2), slabLabel: 'الشريحة 3 (حتى 200 kWh)', effectiveRate: 0.95 };
  if (kwh <= 350) return { costEgp: +(200 * 0.95 + (kwh - 200) * 1.55).toFixed(2), slabLabel: 'الشريحة 4 (201–350 kWh)', effectiveRate: 1.55 };
  if (kwh <= 650) return { costEgp: +(200 * 0.95 + 150 * 1.55 + (kwh - 350) * 1.95).toFixed(2), slabLabel: 'الشريحة 5 (351–650 kWh)', effectiveRate: 1.95 };
  if (kwh <= 1000) return { costEgp: +(kwh * 2.10).toFixed(2), slabLabel: 'الشريحة 6 (651–1000 kWh)', effectiveRate: 2.10 };
  return { costEgp: +(kwh * 2.23).toFixed(2), slabLabel: 'الشريحة 7 (>1000 kWh)', effectiveRate: 2.23 };
}

/**
 * Energy & Billing Analytics Service
 * Computes energy consumption statistics, progressive Egypt slab projections, and tariff costs.
 */
class AnalyticsService {
  getSummary() {
    const dev = storage.getDeviceState();
    const history = storage.data.telemetryHistory;
    const tariff = dev.tariffEgp || 1.25;
    const billingMode = dev.billingMode || 'egypt_tiers';

    const totalKwh = dev.safety.totalKwh || 0.0;
    const fixedCost = totalKwh * tariff;
    const currentSlab = calculateEgyptTieredBillEgp(totalKwh);
    const totalCostEgp = (billingMode === 'egypt_tiers' ? currentSlab.costEgp : fixedCost).toFixed(2);

    // Calculate per-outlet energy shares
    const perOutletBreakdown = dev.outlets.map(o => {
      const kwh = o.totalKwh || 0.0;
      const effRate = billingMode === 'egypt_tiers' ? currentSlab.effectiveRate : tariff;
      const cost = (kwh * effRate).toFixed(2);
      const sharePct = totalKwh > 0 ? ((kwh / totalKwh) * 100).toFixed(1) : '0.0';

      return {
        id: o.id,
        name: o.name,
        currentWatts: o.currentWatts,
        currentAmps: o.currentAmps,
        totalKwh: kwh,
        costEgp: parseFloat(cost),
        sharePercentage: parseFloat(sharePct)
      };
    });

    // Compute peak power recorded
    let peakWatts = 0;
    let avgWatts = 0;
    if (history.length > 0) {
      const wattsList = history.map(h => h.totalWatts || 0);
      peakWatts = Math.max(...wattsList);
      avgWatts = Math.round(wattsList.reduce((acc, v) => acc + v, 0) / wattsList.length);
    } else {
      peakWatts = dev.safety.totalWatts;
      avgWatts = dev.safety.totalWatts;
    }

    // Monthly projection based on average power: (avgWatts * 24h * 30 days) / 1000
    const firstHistMs = history.length > 0 ? Date.parse(history[0]?.timestamp) : NaN;
    const lastHistMs = history.length > 1 ? Date.parse(history[history.length - 1]?.timestamp) : NaN;
    const historySpanMin = (Number.isFinite(firstHistMs) && Number.isFinite(lastHistMs) && lastHistMs > firstHistMs)
      ? Math.round((lastHistMs - firstHistMs) / 60000)
      : 0;
    const uptimeMin = Math.round(Number(dev.diagnostics?.uptimeSec || 0) / 60);
    const observationMinutes = Math.max(historySpanMin, uptimeMin);
    const hasSufficientSample = observationMinutes >= 60 || totalKwh >= 0.5;

    const projectedMonthlyKwh = parseFloat(((avgWatts * 24 * 30) / 1000).toFixed(2));
    const projectedSlab = calculateEgyptTieredBillEgp(projectedMonthlyKwh);
    const projectedMonthlyCost = billingMode === 'egypt_tiers'
      ? projectedSlab.costEgp
      : parseFloat((projectedMonthlyKwh * tariff).toFixed(2));

    return {
      tariffPerKwh: tariff,
      billingMode,
      slabLabel: billingMode === 'egypt_tiers' ? projectedSlab.slabLabel : `سعر ثابت (${tariff.toFixed(2)} ج.م)`,
      currency: 'EGP',
      currentTotalWatts: dev.safety.totalWatts,
      currentTotalAmps: dev.safety.totalAmps,
      cumulativeKwh: totalKwh,
      totalCostEgp: parseFloat(totalCostEgp),
      metrics: {
        peakWattsRecorded: peakWatts,
        averageWatts: avgWatts,
        observationMinutes,
        hasSufficientSample,
        projectedMonthlyKwh,
        projectedMonthlyCostEgp: projectedMonthlyCost
      },
      outlets: perOutletBreakdown,
      historyLength: history.length,
      historySummary: history.slice(-60)
    };
  }
}

module.exports = new AnalyticsService();
