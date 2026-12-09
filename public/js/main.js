/**
 * ElectroNova Smart Power Strip — Unified Frontend Bootstrap (ES Module Entry)
 */

import { createTransport } from './transport/index.js';
import { createController } from './core/controller.js';
import { showToast } from './ui/toast.js';
import { initRouter } from './ui/router.js';
import { initUnifiedApp, triggerShake } from './ui/unifiedApp.js';

let authOpener = null;

const controller = createController({
  createTransport,
  onToast: showToast,
  onShake: triggerShake,
  onAuthRequired: (msg) => authOpener?.(msg)
});

window.addEventListener('DOMContentLoaded', () => {
  // Unregister any stale legacy service worker so updated unified assets load cleanly
  try {
    if (typeof navigator !== 'undefined' && navigator.serviceWorker?.getRegistrations) {
      navigator.serviceWorker.getRegistrations().then((regs) => {
        regs.forEach((r) => r.unregister().catch(() => {}));
      }).catch(() => {});
    }
  } catch (_) {}

  const ui = initUnifiedApp(controller, { showToast });
  authOpener = ui.openAuthModal;

  initRouter((route) => {
    if (route === 'activity') {
      controller.refreshAnalytics();
    } else if (route === 'users') {
      controller.refreshAdminUsers();
    }
  });

  controller.start();
});
