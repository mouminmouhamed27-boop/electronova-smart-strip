/**
 * Floating Voice Conversation & Smart Assistant Dock
 * Supports hands-free Gemini Interactions API voice conversation + instant built-in fallback.
 */

import { store } from '../core/store.js';

export function initVoiceDock(controller) {
  const dock = document.getElementById('voiceDock');
  const form = document.getElementById('assistantCommandForm');
  const input = document.getElementById('assistantCommandInput');
  const micBtn = document.getElementById('btnVoiceMic');
  const mobileMicBtn = document.getElementById('btnMobileCenterMic');
  const speakBtn = document.getElementById('btnVoiceSpeakToggle');
  const langBtn = document.getElementById('btnVoiceLangToggle');
  const closeBtn = document.getElementById('btnCloseVoiceDock');

  const isDesktop = () => window.matchMedia && window.matchMedia('(min-width: 960px)').matches;

  const setExpanded = (open) => {
    if (!dock) return;
    if (isDesktop()) {
      dock.classList.toggle('expanded', Boolean(open));
    } else {
      dock.classList.toggle('mobile-open', Boolean(open));
    }
  };

  const canAutoCollapse = (state) => {
    const bar = state?.assistantBar || {};
    const hasText = Boolean((input?.value || '').trim());
    return !bar.listening && !bar.speaking && !bar.busy && !hasText;
  };

  micBtn?.addEventListener('click', () => {
    if (isDesktop() && dock && !dock.classList.contains('expanded')) {
      setExpanded(true);
    }
    controller.toggleMic();
  });

  mobileMicBtn?.addEventListener('click', () => {
    setExpanded(true);
    controller.toggleMic();
  });

  closeBtn?.addEventListener('click', () => {
    setExpanded(false);
    input?.blur();
  });

  input?.addEventListener('focus', () => {
    setExpanded(true);
  });

  input?.addEventListener('input', () => {
    if ((input.value || '').trim()) {
      setExpanded(true);
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && dock && (dock.classList.contains('expanded') || dock.classList.contains('mobile-open'))) {
      if (canAutoCollapse(store.getState())) {
        setExpanded(false);
        input?.blur();
      }
    }
  });

  document.addEventListener('click', (e) => {
    if (!isDesktop() || !dock || !dock.classList.contains('expanded')) return;
    if (dock.contains(e.target)) return;
    if (canAutoCollapse(store.getState())) {
      setExpanded(false);
    }
  });

  speakBtn?.addEventListener('click', () => {
    controller.toggleVoiceReply();
  });

  langBtn?.addEventListener('click', () => {
    controller.toggleVoiceLang();
  });

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const txt = (input?.value || '').trim();
    if (!txt) return;
    const ok = await controller.executeSmartCommand(txt);
    if (ok && input) {
      input.value = '';
    }
  });

  store.subscribe((state) => {
    const bar = state.assistantBar || {};
    const submitBtn = document.getElementById('btnAssistantSend');
    if (submitBtn) {
      submitBtn.disabled = Boolean(bar.busy);
    }
    if (mobileMicBtn) {
      mobileMicBtn.classList.toggle('live', Boolean(bar.listening));
    }
    if (isDesktop() && (bar.listening || bar.speaking || bar.busy)) {
      setExpanded(true);
    }
  });
}
