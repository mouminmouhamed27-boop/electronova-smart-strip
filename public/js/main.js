/**
 * ElectroNova Smart Power Strip — Frontend Bootstrap (ES Module Entry)
 */

import { createTransport } from './transport/index.js';
import { createController } from './core/controller.js';
import { showToast } from './ui/toast.js';
import { initRouter } from './ui/router.js';
import { initOutletCards } from './ui/outletCards.js';
import { initVoiceDock } from './ui/voiceDock.js';
import { initSettingsAndModals } from './ui/settings.js';
import { initRenderer, triggerShake } from './ui/render.js';

let authOpener = null;
let confirmOpener = null;

const controller = createController({
  createTransport,
  onToast: showToast,
  onShake: triggerShake,
  onAuthRequired: (msg) => authOpener?.(msg)
});

window.addEventListener('DOMContentLoaded', () => {
  // Ensure no stale legacy service worker caches outdated HTML/assets
  try {
    if (typeof navigator !== 'undefined' && navigator.serviceWorker?.getRegistrations) {
      navigator.serviceWorker.getRegistrations().then((regs) => {
        regs.forEach((r) => r.unregister().catch(() => {}));
      }).catch(() => {});
    }
  } catch (_) {}

  const requestConfirm = (opts) => confirmOpener?.(opts);
  initOutletCards(controller, { openConfirmModal: requestConfirm });
  const modals = initSettingsAndModals(controller, { showToast });
  authOpener = modals.openAuthModal;
  confirmOpener = modals.openConfirmModal;

  initVoiceDock(controller);
  initRenderer(controller, { openConfirmModal: requestConfirm });
  initRouter((route) => {
    if (route === 'energy') {
      controller.refreshAnalytics();
    } else if (route === 'logs') {
      controller.setActivityDrawerOpen(true);
    }
  });

  controller.start();
});
