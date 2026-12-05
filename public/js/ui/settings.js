/**
 * Screen 4: Settings View + Glassmorphism Modals (Auth Login/Register, Device ID, Reset Energy)
 */

import { store } from '../core/store.js';

export function initSettingsAndModals(controller, { showToast }) {
  let authMode = 'login';
  let pendingConfirmFn = null;

  const authModal = document.getElementById('authModal');
  const accountModal = document.getElementById('accountModal');
  const deviceModal = document.getElementById('deviceModal');
  const resetModal = document.getElementById('resetEnergyModal');
  const confirmModal = document.getElementById('confirmActionModal');
  const connGuideModal = document.getElementById('connGuideModal');
  const sceneModal = document.getElementById('sceneModal');

  const openModal = (el) => {
    el?.classList.remove('hidden');
    el?.setAttribute('aria-hidden', 'false');
  };
  const closeModal = (el) => {
    el?.classList.add('hidden');
    el?.setAttribute('aria-hidden', 'true');
  };
  const closeAllModals = () => [authModal, accountModal, deviceModal, resetModal, confirmModal, connGuideModal, sceneModal].forEach(closeModal);

  [authModal, accountModal, deviceModal, resetModal, confirmModal, connGuideModal, sceneModal].forEach((modal) => {
    modal?.addEventListener('click', (e) => {
      if (e.target === modal) closeModal(modal);
    });
  });

  function openConfirmModal({ heading, message, confirmText = 'نعم، نفّذ الآن', onConfirm }) {
    const h = document.getElementById('confirmActionHeading');
    const m = document.getElementById('confirmActionMessage');
    const b = document.getElementById('btnDoConfirmAction');
    if (h) h.textContent = heading || 'تأكيد الإجراء';
    if (m) m.textContent = message || 'هل أنت متأكد؟';
    if (b) b.textContent = confirmText;
    pendingConfirmFn = onConfirm;
    openModal(confirmModal);
  }

  document.getElementById('btnCloseConfirmModal')?.addEventListener('click', () => closeModal(confirmModal));
  document.getElementById('btnCancelConfirmAction')?.addEventListener('click', () => closeModal(confirmModal));
  document.getElementById('btnDoConfirmAction')?.addEventListener('click', async () => {
    const fn = pendingConfirmFn;
    pendingConfirmFn = null;
    closeModal(confirmModal);
    if (typeof fn === 'function') await fn();
  });

  document.getElementById('btnMasterOff')?.addEventListener('click', () => {
    if (controller.ensureAuth && !controller.ensureAuth()) return;
    openConfirmModal({
      heading: 'تأكيد فصل جميع المخارج',
      message: 'هل أنت متأكد من فصل الكهرباء عن كل المخارج الآن؟ تأكد من عدم وجود أجهزة حساسة أو قيد الحفظ.',
      confirmText: 'نعم، افصل الكل',
      onConfirm: () => controller.setAll(false)
    });
  });

  document.getElementById('btnSafetyUnlock')?.addEventListener('click', () => {
    if (controller.ensureAuth && !controller.ensureAuth()) return;
    openConfirmModal({
      heading: 'تأكيد فك قفل الأمان يدوياً',
      message: 'يُنصح بفحص الأحمال والحرارة (>60°C) قبل فك القفل. هل تأكدت من سلامة المشترك؟',
      confirmText: 'نعم، فك القفل',
      onConfirm: () => controller.unlockSafety()
    });
  });

  document.getElementById('btnAckTrip')?.addEventListener('click', () => {
    controller.acknowledgeTrip();
  });

  function openAccountModal() {
    const st = store.getState();
    const u = st.user;
    if (!u) return openAuthModal();
    const nameEl = document.getElementById('accountModalName');
    const emailEl = document.getElementById('accountModalEmail');
    const roleEl = document.getElementById('accountModalRole');
    const devEl = document.getElementById('accountModalDevice');
    if (nameEl) nameEl.textContent = u.name || 'مهندس المشروع';
    if (emailEl) emailEl.textContent = u.email || '—';
    const roleMap = { owner: 'المالك', admin: 'المالك', member: 'عضو', user: 'عضو' };
    const rawRole = String(u.role || 'owner').toLowerCase();
    if (roleEl) roleEl.textContent = roleMap[rawRole] || u.role || 'المالك';
    if (devEl) devEl.textContent = st.deviceId || 'EN_SIM1';
    openModal(accountModal);
  }

  document.getElementById('btnCloseAccountModal')?.addEventListener('click', () => closeModal(accountModal));
  document.getElementById('btnCancelAccount')?.addEventListener('click', () => closeModal(accountModal));
  document.getElementById('btnConfirmLogout')?.addEventListener('click', () => {
    closeModal(accountModal);
    controller.logout();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeAllModals();
  });

  function setAuthTab(mode) {
    authMode = mode === 'register' ? 'register' : 'login';
    const isReg = authMode === 'register';
    document.getElementById('tabAuthLogin')?.classList.toggle('active', !isReg);
    document.getElementById('tabAuthRegister')?.classList.toggle('active', isReg);
    document.getElementById('authNameWrap')?.classList.toggle('hidden', !isReg);
    const nameInput = document.getElementById('authNameInput');
    if (nameInput) nameInput.required = isReg;
    document.getElementById('authPasswordInput')?.setAttribute('autocomplete', isReg ? 'new-password' : 'current-password');
    const titleSpan = document.querySelector('#authModalTitle span');
    if (titleSpan) titleSpan.textContent = isReg ? 'إنشاء حساب جديد' : 'تسجيل الدخول';
    const submitBtn = document.getElementById('btnSubmitAuth');
    if (submitBtn) submitBtn.textContent = isReg ? 'إنشاء حساب' : 'دخول';
    document.getElementById('authFormError')?.classList.add('hidden');
  }

  function openAuthModal(hint = null) {
    const errBox = document.getElementById('authFormError');
    if (hint && errBox) {
      errBox.textContent = hint;
      errBox.classList.remove('hidden');
    } else if (errBox) {
      errBox.classList.add('hidden');
    }
    openModal(authModal);
    setTimeout(() => document.getElementById('authEmailInput')?.focus(), 40);
  }

  document.getElementById('tabAuthLogin')?.addEventListener('click', () => setAuthTab('login'));
  document.getElementById('tabAuthRegister')?.addEventListener('click', () => setAuthTab('register'));
  document.getElementById('btnCloseAuthModal')?.addEventListener('click', () => closeModal(authModal));
  document.getElementById('btnCancelAuth')?.addEventListener('click', () => closeModal(authModal));

  document.getElementById('authForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const errBox = document.getElementById('authFormError');
    errBox?.classList.add('hidden');
    const email = document.getElementById('authEmailInput').value.trim();
    const password = document.getElementById('authPasswordInput').value;
    const name = document.getElementById('authNameInput').value.trim();

    try {
      if (authMode === 'register') {
        await controller.register(name, email, password);
      } else {
        await controller.login(email, password);
      }
      document.getElementById('authPasswordInput').value = '';
      closeModal(authModal);
    } catch (err) {
      if (errBox) {
        errBox.textContent = err.message;
        errBox.classList.remove('hidden');
      }
    }
  });

  function openDeviceModal() {
    const errBox = document.getElementById('deviceFormError');
    errBox?.classList.add('hidden');
    const input = document.getElementById('deviceIdModalInput');
    if (input) input.value = store.getState().deviceId || 'EN_SIM1';
    openModal(deviceModal);
    setTimeout(() => input?.focus(), 40);
  }

  document.getElementById('btnDeviceSwitch')?.addEventListener('click', openDeviceModal);
  document.getElementById('btnCloseDeviceModal')?.addEventListener('click', () => closeModal(deviceModal));
  document.getElementById('btnCancelDevice')?.addEventListener('click', () => closeModal(deviceModal));

  document.getElementById('deviceForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const errBox = document.getElementById('deviceFormError');
    errBox?.classList.add('hidden');
    const newId = document.getElementById('deviceIdModalInput').value.trim();
    try {
      await controller.switchDevice(newId);
      closeModal(deviceModal);
    } catch (err) {
      if (errBox) {
        errBox.textContent = err.message;
        errBox.classList.remove('hidden');
      }
    }
  });

  function openResetModal() {
    const st = store.getState();
    const preview = document.getElementById('resetPreviewVal');
    if (preview) {
      preview.textContent = `${Number(st.safety.totalKwh || 0).toFixed(3)} kWh • ${Number(st.safety.costEgp || 0).toFixed(2)} EGP`;
    }
    openModal(resetModal);
  }

  const btnResetEnergy = document.getElementById('btnResetEnergy');
  if (btnResetEnergy) {
    let resetConfirmTimer = null;
    const labelSpan = btnResetEnergy.querySelector('span');
    const defaultLabel = labelSpan ? labelSpan.textContent : 'تصفير العداد';
    const resetConfirmState = () => {
      clearTimeout(resetConfirmTimer);
      resetConfirmTimer = null;
      delete btnResetEnergy.dataset.confirming;
      btnResetEnergy.classList.remove('btn-confirming');
      if (labelSpan) labelSpan.textContent = defaultLabel;
    };
    btnResetEnergy.addEventListener('click', async () => {
      if (btnResetEnergy.disabled) return;
      if (controller.ensureAuth && !controller.ensureAuth()) return;
      if (btnResetEnergy.dataset.confirming !== 'true') {
        btnResetEnergy.dataset.confirming = 'true';
        btnResetEnergy.classList.add('btn-confirming');
        if (labelSpan) labelSpan.textContent = 'تأكيد المسح؟';
        resetConfirmTimer = setTimeout(resetConfirmState, 4000);
        return;
      }
      resetConfirmState();
      await controller.resetEnergy();
    });
  }
  document.getElementById('btnCloseResetModal')?.addEventListener('click', () => closeModal(resetModal));
  document.getElementById('btnCancelReset')?.addEventListener('click', () => closeModal(resetModal));
  document.getElementById('btnConfirmReset')?.addEventListener('click', async () => {
    const ok = await controller.resetEnergy();
    if (ok) closeModal(resetModal);
  });

  const cfgTransport = document.getElementById('cfgTransport');
  const mqttWrap = document.getElementById('mqttSettingsFields');
  const wsWrap = document.getElementById('wsSettingsFields');

  function syncTransportFieldsVisibility() {
    const val = cfgTransport?.value || 'backend';
    mqttWrap?.classList.toggle('hidden', val !== 'mqtt');
    wsWrap?.classList.toggle('hidden', val !== 'ws');
  }

  function populateSettingsForm() {
    const cfg = controller.getConfig();
    if (cfgTransport) cfgTransport.value = cfg.transport;
    document.getElementById('cfgDeviceId').value = cfg.deviceId || 'EN_SIM1';
    document.getElementById('cfgMqttHost').value = cfg.mqtt.host || '';
    document.getElementById('cfgMqttPort').value = cfg.mqtt.port || 8084;
    document.getElementById('cfgMqttUser').value = cfg.mqtt.username || '';
    document.getElementById('cfgMqttPass').value = cfg.mqtt.password || '';
    document.getElementById('cfgTopicState').value = cfg.mqtt.topicState || '';
    document.getElementById('cfgTopicCmd').value = cfg.mqtt.topicCmd || '';
    document.getElementById('cfgMqttSsl').checked = cfg.mqtt.ssl !== false;
    document.getElementById('cfgWsUrl').value = cfg.ws.url || '';
    document.getElementById('cfgWsToken').value = cfg.ws.token || '';
    const beepsEl = document.getElementById('cfgVoiceBeeps');
    if (beepsEl) beepsEl.checked = Boolean(cfg.voiceBeeps);
    const browserTtsEl = document.getElementById('cfgBrowserTtsFallback');
    if (browserTtsEl) browserTtsEl.checked = Boolean(cfg.browserTtsFallback);
    syncTransportFieldsVisibility();
  }

  populateSettingsForm();
  cfgTransport?.addEventListener('change', syncTransportFieldsVisibility);

  // Settings Tabs navigation
  document.querySelectorAll('.settings-tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetTab = btn.dataset.tab;
      document.querySelectorAll('.settings-tab-btn').forEach((b) => {
        const isActive = b.dataset.tab === targetTab;
        b.classList.toggle('active', isActive);
        b.setAttribute('aria-selected', String(isActive));
      });
      document.querySelectorAll('.settings-tab-panel').forEach((panel) => {
        panel.classList.toggle('hidden', panel.id !== `settingsTab-${targetTab}`);
      });
    });
  });

  // Billing Mode & Egypt Tariff Tiers
  const cfgBillingMode = document.getElementById('cfgBillingMode');
  const cfgTariffRate = document.getElementById('cfgTariffRate');
  const fixedTariffWrap = document.getElementById('fixedTariffWrap');
  const btnSaveBilling = document.getElementById('btnSaveBilling');
  function syncBillingDirty() {
    if (!btnSaveBilling) return;
    const st = store.getState();
    const savedMode = btnSaveBilling.dataset.savedMode || st.analytics?.billingMode || st.billingMode || 'egypt_tiers';
    const savedRateStr = btnSaveBilling.dataset.savedRate || Number(st.tariffEgp || 1.25).toFixed(2);
    const curMode = cfgBillingMode?.value || savedMode;
    const curRateNum = Number(cfgTariffRate?.value ?? savedRateStr);
    const curRateStr = Number.isFinite(curRateNum) ? curRateNum.toFixed(2) : savedRateStr;
    const isValidRate = Number.isFinite(curRateNum) && curRateNum >= 0.1 && curRateNum <= 50;
    const isDirty = (curMode !== savedMode) || (curMode === 'fixed' && isValidRate && curRateStr !== savedRateStr);
    btnSaveBilling.disabled = !isDirty;
  }
  cfgBillingMode?.addEventListener('change', () => {
    fixedTariffWrap?.classList.toggle('hidden', cfgBillingMode.value !== 'fixed');
    syncBillingDirty();
  });
  cfgTariffRate?.addEventListener('input', syncBillingDirty);
  cfgTariffRate?.addEventListener('change', syncBillingDirty);
  btnSaveBilling?.addEventListener('click', () => {
    const billingMode = cfgBillingMode?.value || 'egypt_tiers';
    const rateVal = Number(document.getElementById('cfgTariffRate')?.value || 1.25);
    controller.updateBillingConfig({
      billingMode,
      ...(billingMode === 'fixed' ? { tariffEgp: rateVal } : {})
    });
  });

  document.getElementById('btnSaveSettings')?.addEventListener('click', () => {
    const stateTopic = document.getElementById('cfgTopicState').value.trim();
    const lwtTopic = stateTopic.includes('/smartstrip/')
      ? 'electronova/smartstrip/lwt'
      : stateTopic.replace(/\/(state|status)$/, '/status');

    const enteredDeviceId = document.getElementById('cfgDeviceId').value.trim() || 'EN_SIM1';
    controller.updateConfigAndReconnect({
      transport: cfgTransport.value,
      deviceId: enteredDeviceId,
      mqtt: {
        host: document.getElementById('cfgMqttHost').value.trim(),
        port: Number(document.getElementById('cfgMqttPort').value || 8084),
        username: document.getElementById('cfgMqttUser').value.trim(),
        password: document.getElementById('cfgMqttPass').value,
        topicState: stateTopic,
        topicCmd: document.getElementById('cfgTopicCmd').value.trim(),
        topicLwt: lwtTopic,
        ssl: document.getElementById('cfgMqttSsl').checked
      },
      ws: {
        url: document.getElementById('cfgWsUrl').value.trim(),
        token: document.getElementById('cfgWsToken').value.trim()
      },
      voiceBeeps: Boolean(document.getElementById('cfgVoiceBeeps')?.checked),
      browserTtsFallback: Boolean(document.getElementById('cfgBrowserTtsFallback')?.checked)
    });
    showToast('✅ تم حفظ الإعدادات وإعادة الاتصال', 'ok');
  });

  document.getElementById('btnResetSettings')?.addEventListener('click', () => {
    controller.resetToDefaults();
    populateSettingsForm();
    showToast('🔄 تم استعادة الإعدادات الافتراضية', 'info');
  });

  document.getElementById('btnApplyDevice')?.addEventListener('click', async () => {
    const val = document.getElementById('cfgDeviceId').value.trim();
    try {
      await controller.switchDevice(val);
    } catch (err) {
      showToast(err.message, 'bad');
    }
  });

  document.getElementById('cfgVoiceBeeps')?.addEventListener('change', (e) => {
    controller.setVoiceConfig({ voiceBeeps: e.target.checked });
  });
  document.getElementById('cfgBrowserTtsFallback')?.addEventListener('change', (e) => {
    controller.setVoiceConfig({ browserTtsFallback: e.target.checked });
  });

  document.getElementById('btnTestGemini')?.addEventListener('click', () => {
    controller.testVoiceAi();
  });

  document.getElementById('btnThemeTopbar')?.addEventListener('click', () => controller.toggleTheme());
  document.getElementById('btnThemeSettings')?.addEventListener('click', () => controller.toggleTheme());

  document.getElementById('btnAuthTopbar')?.addEventListener('click', () => {
    if (store.getState().user) {
      openAccountModal();
    } else {
      openAuthModal();
    }
  });
  document.getElementById('btnRailAvatar')?.addEventListener('click', () => {
    if (store.getState().user) {
      openAccountModal();
    } else {
      openAuthModal();
    }
  });
  document.getElementById('btnConnGuide')?.addEventListener('click', () => {
    const devEl = document.getElementById('guideDevId');
    const urlEl = document.getElementById('guideWsUrl');
    const id = store.getState().deviceId || 'EN_SIM1';
    if (devEl) devEl.textContent = id;
    if (urlEl) {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      urlEl.textContent = `${proto}//${window.location.host}/ws/device?deviceId=${id}`;
    }
    openModal(connGuideModal);
  });
  document.getElementById('btnCloseConnGuide')?.addEventListener('click', () => closeModal(connGuideModal));
  document.getElementById('btnDoneConnGuide')?.addEventListener('click', () => closeModal(connGuideModal));

  document.getElementById('btnNewScene')?.addEventListener('click', () => openModal(sceneModal));
  document.getElementById('btnCloseSceneModal')?.addEventListener('click', () => closeModal(sceneModal));
  document.getElementById('btnCancelScene')?.addEventListener('click', () => closeModal(sceneModal));
  document.getElementById('sceneForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = document.getElementById('sceneNameInput')?.value.trim();
    const states = {
      1: Boolean(document.getElementById('sceneO1')?.checked),
      2: Boolean(document.getElementById('sceneO2')?.checked),
      3: Boolean(document.getElementById('sceneO3')?.checked),
      4: Boolean(document.getElementById('sceneO4')?.checked)
    };
    if (controller.addCustomScene({ name, states })) {
      document.getElementById('sceneNameInput').value = '';
      closeModal(sceneModal);
    }
  });
  document.getElementById('btnAuthSettings')?.addEventListener('click', () => {
    if (store.getState().user) {
      controller.logout();
    } else {
      openAuthModal();
    }
  });

  return { openAuthModal, openConfirmModal };
}
