/**
 * Hash Router for 4 Screens (#home, #outlets, #energy, #settings)
 * Legacy #logs opens the Slide-Over Activity Drawer cleanly on #home.
 */

import { store } from '../core/store.js';

const VALID_ROUTES = ['home', 'outlets', 'energy', 'settings'];

function parseHash() {
  const raw = (window.location.hash || '#home').replace('#', '').trim().toLowerCase();
  if (raw === 'logs') return 'logs';
  return VALID_ROUTES.includes(raw) ? raw : 'home';
}

export function initRouter(onRouteChange) {
  const applyRoute = () => {
    const parsed = parseHash();
    const route = parsed === 'logs' ? 'home' : parsed;
    store.patch({ route });

    VALID_ROUTES.forEach((r) => {
      const section = document.getElementById(`screen-${r}`);
      if (section) section.classList.toggle('active', r === route);
    });

    document.querySelectorAll('.nav-item[data-route]').forEach((link) => {
      link.classList.toggle('active', link.getAttribute('data-route') === route);
    });

    onRouteChange?.(parsed);
  };

  window.addEventListener('hashchange', applyRoute);
  applyRoute();
}
