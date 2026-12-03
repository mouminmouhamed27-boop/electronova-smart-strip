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

  micBtn?.addEventListener('click', () => {
    controller.toggleMic();
  });

  mobileMicBtn?.addEventListener('click', () => {
    dock?.classList.toggle('mobile-open');
    controller.toggleMic();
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
    const submitBtn = document.getElementById('btnAssistantSend');
    if (submitBtn) {
      submitBtn.disabled = Boolean(state.assistantBar?.busy);
    }
    if (mobileMicBtn) {
      mobileMicBtn.classList.toggle('live', Boolean(state.assistantBar?.listening));
    }
  });
}
