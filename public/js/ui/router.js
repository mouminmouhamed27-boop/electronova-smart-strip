/**
 * 5-Tab Hash Router matching ElectroNova Mobile App:
 * #outlets, #routines, #activity, #appearance, #settings
 * Legacy aliases: #home -> #outlets, #energy -> #activity, #logs -> #activity
 */

import { store } from '../core/store.js';

const VALID_ROUTES = ['outlets', 'routines', 'activity', 'appearance', 'settings', 'about', 'users'];
const ROUTE_ALIASES = {
  home: 'outlets',
  energy: 'activity',
  logs: 'activity'
};

function parseHash() {
  const raw = (window.location.hash || '#outlets').replace('#', '').trim().toLowerCase();
  const mapped = ROUTE_ALIASES[raw] || raw;
  return VALID_ROUTES.includes(mapped) ? mapped : 'outlets';
}

export function initRouter(onRouteChange) {
  const applyRoute = () => {
    const route = parseHash();
    store.patch({ route });

    VALID_ROUTES.forEach((r) => {
      const section = document.getElementById(`screen-${r}`);
      if (section) section.classList.toggle('active', r === route);
    });

    document.querySelectorAll('.nav-item[data-route]').forEach((link) => {
      const active = link.getAttribute('data-route') === route;
      link.classList.toggle('active', active);
      link.setAttribute('aria-selected', String(active));
    });

    onRouteChange?.(route);
  };

  window.addEventListener('hashchange', applyRoute);
  applyRoute();
}
