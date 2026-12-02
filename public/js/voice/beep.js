/**
 * WebAudio Safety Alarm Feedback (only triggered for real hardware safety alerts when enabled)
 */

function triggerTone(freq, durationSec, type = 'sine', startDelay = 0) {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const t0 = ctx.currentTime + startDelay;

    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    gain.gain.setValueAtTime(0.09, t0);
    gain.gain.exponentialRampToValueAtTime(0.001, t0 + durationSec);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.onended = () => {
      try { osc.disconnect(); } catch (_) {}
      try { gain.disconnect(); } catch (_) {}
      try { ctx.close(); } catch (_) {}
    };
    osc.start(t0);
    osc.stop(t0 + durationSec + 0.01);
  } catch (_) {}
}

export function playConfirmBeep() {
  // Intentionally muted for normal UI actions so browser tab stays silent
}

export function playErrorBeep() {
  // Intentionally muted for expected rejections / offline blocks
}

export function playSafetyAlertBeep(enabled = false) {
  if (!enabled) return;
  triggerTone(740, 0.14, 'triangle', 0);
  triggerTone(540, 0.18, 'triangle', 0.17);
}
