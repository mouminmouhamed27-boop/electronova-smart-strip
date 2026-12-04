/**
 * ElectroNova Configuration (defaults + URL overrides + localStorage persistence)
 */

const STORAGE_KEY = 'electronova_ui_config_v1';
const THEME_KEY = 'theme';

export const DEFAULT_CONFIG = {
  configSchemaVersion: 3,
  theme: 'dark',
  transport: 'backend', // 'backend' | 'mock' | 'mqtt' | 'ws'
  deviceId: 'EN_SIM1',
  voiceLang: 'ar-EG',   // Arabic Egypt default as requested
  voiceMode: 'instant', // 'instant' | 'final'
  voiceReply: true,     // Spoken reply (Gemini Live / Gemini Egyptian TTS)
  browserTtsFallback: false, // Keep off by default so robotic browser SpeechSynthesis does not replace Gemini audio
  voiceBeeps: false,    // Opt-in UI feedback beeps
  customScenes: [],     // User-saved custom preset scenes
  mqtt: {
    host: 'geeae33e.ala.eu-central-1.emqxsl.com',
    port: 8084,
    ssl: true,
    username: '',
    password: '',
    topicState: 'electronova/EN_SIM1/state',
    topicCmd: 'electronova/EN_SIM1/cmd',
    topicLwt: 'electronova/EN_SIM1/status'
  },
  ws: {
    url: '',
    token: ''
  }
};

function detectPreferredTheme() {
  try {
    const savedTheme = localStorage.getItem(THEME_KEY);
    if (savedTheme === 'light' || savedTheme === 'dark') return savedTheme;
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: light)').matches) {
      return 'light';
    }
  } catch (_) {}
  return DEFAULT_CONFIG.theme;
}

export function loadConfig() {
  let saved = {};
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) saved = JSON.parse(raw) || {};
  } catch (_) {
    saved = {};
  }

  let explicitTheme = null;
  try {
    const t = localStorage.getItem(THEME_KEY);
    if (t === 'light' || t === 'dark') explicitTheme = t;
  } catch (_) {}

  const merged = {
    ...DEFAULT_CONFIG,
    ...saved,
    configSchemaVersion: DEFAULT_CONFIG.configSchemaVersion,
    browserTtsFallback: Number(saved.configSchemaVersion || 1) < 3
      ? false
      : (saved.browserTtsFallback !== undefined ? Boolean(saved.browserTtsFallback) : false),
    theme: explicitTheme || saved.theme || detectPreferredTheme(),
    mqtt: { ...DEFAULT_CONFIG.mqtt, ...(saved.mqtt || {}), password: '' },
    ws: { ...DEFAULT_CONFIG.ws, ...(saved.ws || {}), token: '' }
  };

  // Security: disallow insecure public brokers from lingering config
  if (merged.mqtt.host === 'broker.emqx.io' || merged.mqtt.host === 'broker.hivemq.com') {
    merged.mqtt.host = DEFAULT_CONFIG.mqtt.host;
  }

  // URL parameter overrides (?mock=1, ?transport=mock, ?device=EN_SIM1)
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get('mock') === '1') {
      merged.transport = 'mock';
    } else if (['backend', 'mock', 'mqtt', 'ws'].includes(params.get('transport'))) {
      merged.transport = params.get('transport');
    }
    if (params.get('device')) {
      merged.deviceId = params.get('device').trim();
    }
  } catch (_) {}

  return merged;
}

export function saveConfig(cfg) {
  try {
    if (cfg?.theme === 'light' || cfg?.theme === 'dark') {
      localStorage.setItem(THEME_KEY, cfg.theme);
    }
    // Security: never persist MQTT passwords or WS tokens in browser localStorage
    const sanitized = {
      ...cfg,
      mqtt: { ...(cfg.mqtt || {}), password: '' },
      ws: { ...(cfg.ws || {}), token: '' }
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(sanitized));
  } catch (_) {}
}

export function resetConfig() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch (_) {}
  return loadConfig();
}
