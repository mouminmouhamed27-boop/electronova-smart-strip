const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
require('dotenv').config();

const WEAK_JWT_SECRETS = new Set(['dev_secret_key_123', 'secret', 'changeme', '123456', 'password', 'jwt_secret']);
const isProductionEnv = (process.env.NODE_ENV || 'development') === 'production';
const dataDir = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.resolve(__dirname, '../../data');
const JWT_SECRET_FILE = path.join(dataDir, '.jwt_secret');

function resolveJwtSecret() {
  const raw = (process.env.JWT_SECRET || '').trim();
  if (raw && !WEAK_JWT_SECRETS.has(raw) && raw.length >= 24) {
    return raw;
  }
  if (raw && !WEAK_JWT_SECRETS.has(raw) && !isProductionEnv) {
    return raw;
  }

  // Persist a cryptographically strong runtime key locally so deployments without env JWT_SECRET
  // neither crash at boot nor rotate keys away from existing sessions on every restart.
  if (process.env.STRICT_JWT_ENV === 'true' && isProductionEnv) {
    throw new Error('SECURITY ERROR: Set a strong JWT_SECRET (>= 24 characters) in environment variables!');
  }

  try {
    if (fs.existsSync(JWT_SECRET_FILE)) {
      const persisted = fs.readFileSync(JWT_SECRET_FILE, 'utf8').trim();
      if (persisted.length >= 48 && !WEAK_JWT_SECRETS.has(persisted)) {
        if (isProductionEnv) {
          console.warn('⚠️ [Security] JWT_SECRET env var is missing or weak; using persisted runtime secret from data/.jwt_secret.');
        }
        return persisted;
      }
    }
    const generated = crypto.randomBytes(32).toString('hex');
    fs.mkdirSync(path.dirname(JWT_SECRET_FILE), { recursive: true });
    fs.writeFileSync(JWT_SECRET_FILE, `${generated}\n`, { mode: 0o600 });
    if (isProductionEnv) {
      console.warn('⚠️ [Security] JWT_SECRET env var is missing or weak; generated strong runtime secret at data/.jwt_secret.');
    }
    return generated;
  } catch (_) {
    if (isProductionEnv) {
      console.warn('⚠️ [Security] JWT_SECRET env var is missing or weak; using ephemeral runtime secret.');
    }
    return crypto.randomBytes(32).toString('hex');
  }
}

const defaultDeviceId = process.env.MQTT_DEVICE_ID || 'EN_SIM1';

function buildTopics(deviceId, useEnvOverrides = false) {
  return {
    cmd: (useEnvOverrides && process.env.MQTT_TOPIC_CMD) || `electronova/${deviceId}/cmd`,
    state: (useEnvOverrides && (process.env.MQTT_TOPIC_STATE || process.env.MQTT_TOPIC_STATUS)) || `electronova/${deviceId}/state`,
    lwt: (useEnvOverrides && process.env.MQTT_TOPIC_LWT) || `electronova/${deviceId}/status`,
  };
}

const initialTopics = buildTopics(defaultDeviceId, true);

const publicDomain = process.env.RAILWAY_PUBLIC_DOMAIN
  ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}/health`
  : '';

const smartnestUser = (process.env.SMARTNEST_USERNAME || '').trim();
const smartnestKey = (process.env.SMARTNEST_API_KEY || '').trim();
const smartnestDeviceIds = (process.env.SMARTNEST_DEVICE_IDS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)
  .slice(0, 4);

const hasSmartnestCreds = Boolean(smartnestUser && smartnestKey && smartnestDeviceIds.length > 0);

const rawRequireDeviceAuth = (process.env.REQUIRE_DEVICE_AUTH || '').trim().toLowerCase();
const requireDeviceAuth = rawRequireDeviceAuth
  ? rawRequireDeviceAuth === 'true'
  : isProductionEnv;

const googleWebClientId = (process.env.GOOGLE_WEB_CLIENT_ID || '').trim();
const googleClientIds = Array.from(new Set([
  ...(process.env.GOOGLE_CLIENT_IDS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  ...(googleWebClientId ? [googleWebClientId] : [])
]));

const primaryAdminEmail = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
const adminEmails = Array.from(new Set([
  ...(primaryAdminEmail ? [primaryAdminEmail] : []),
  ...(process.env.ADMIN_EMAILS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
]));

module.exports = {
  port: parseInt(process.env.PORT || '5000', 10) || 5000,
  nodeEnv: process.env.NODE_ENV || 'development',
  timezone: process.env.TZ || process.env.APP_TIMEZONE || 'Africa/Cairo',
  dataDir,
  mongodb: {
    uri: (process.env.MONGODB_URI || '').trim(),
    dbName: (process.env.MONGODB_DB_NAME || 'electronova').trim() || 'electronova',
    collectionName: (process.env.MONGODB_COLLECTION || 'app_state').trim() || 'app_state'
  },
  googleAuth: {
    webClientId: googleWebClientId || null,
    clientIds: googleClientIds
  },
  allowRegistration: process.env.ALLOW_REGISTRATION === 'true',
  requireTelemetryWsAuth: process.env.REQUIRE_TELEMETRY_WS_AUTH === 'true',
  admin: {
    email: (process.env.ADMIN_EMAIL || '').trim(),
    password: process.env.ADMIN_PASSWORD || '',
    emails: adminEmails
  },
  jwtSecret: resolveJwtSecret(),
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  keepAlive: {
    enabled: process.env.KEEPALIVE_ENABLED !== 'false',
    url: process.env.KEEPALIVE_URL || publicDomain || '',
    intervalMs: Math.max(60000, parseInt(process.env.KEEPALIVE_INTERVAL_MS || '300000', 10) || 300000)
  },
  deviceGateway: {
    authToken: (process.env.DEVICE_AUTH_TOKEN || '').trim(),
    requireAuthToken: requireDeviceAuth,
    firmwareVersion: (process.env.OTA_FIRMWARE_VERSION || '3.2.0-unified').trim(),
    firmwareUrl: (process.env.OTA_FIRMWARE_URL || '').trim(),
    otaAllowedHosts: (process.env.OTA_ALLOWED_HOSTS || '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
    heartbeatTimeoutMs: Math.max(5000, parseInt(process.env.DEVICE_HEARTBEAT_TIMEOUT_MS || '25000', 10) || 25000)
  },
  smartnest: {
    enabled: process.env.SMARTNEST_ENABLED === 'false' ? false : hasSmartnestCreds,
    host: (process.env.SMARTNEST_HOST || 'smartnest.cz').trim(),
    port: parseInt(process.env.SMARTNEST_PORT || '1883', 10) || 1883,
    username: smartnestUser,
    apiKey: smartnestKey,
    deviceIds: smartnestDeviceIds
  },
  gemini: {
    apiKey: (process.env.GEMINI_API_KEY || '').trim(),
    model: (process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim(),
    fallbackModels: (process.env.GEMINI_FALLBACK_MODELS || 'gemini-3.1-flash-lite,gemini-4-hydrogen,gemini-3.8-flash')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    ttsModel: (process.env.GEMINI_TTS_MODEL || 'gemini-3.8-flash-lite-tts').trim(),
    liveModel: (process.env.GEMINI_LIVE_MODEL || 'gemini-3.8-live').trim(),
    voice: (process.env.GEMINI_VOICE || 'ar-eg-assistant-3').trim(),
    liveVoice: (process.env.GEMINI_LIVE_VOICE || 'Orus').trim(),
    thinkingLevel: (process.env.GEMINI_THINKING_LEVEL || 'low').trim(),
    timeoutMs: Math.max(800, parseInt(process.env.GEMINI_TIMEOUT_MS || '10000', 10) || 10000),
    ttsTimeoutMs: Math.max(800, parseInt(process.env.GEMINI_TTS_TIMEOUT_MS || '9000', 10) || 9000),
    cooldownMs: Math.max(3000, parseInt(process.env.GEMINI_COOLDOWN_MS || '15000', 10) || 15000),
    enableTtsPrewarm: process.env.ENABLE_TTS_PREWARM === 'true'
  },
  assistants: {
    oauthClientId: (process.env.ASSISTANT_OAUTH_CLIENT_ID || '').trim(),
    oauthClientSecret: (process.env.ASSISTANT_OAUTH_CLIENT_SECRET || '').trim(),
    enableAlexaWebhook: process.env.ENABLE_ALEXA_WEBHOOK === 'true',
    alexaSkillId: (process.env.ALEXA_SKILL_ID || '').trim(),
    alexaVerifySignature: process.env.ALEXA_VERIFY_SIGNATURE !== 'false',
    includeMasterSwitch: process.env.ASSISTANT_INCLUDE_MASTER !== 'false'
  },
  mqtt: {
    brokerUrl: process.env.MQTT_BROKER_URL || 'mqtts://geeae33e.ala.eu-central-1.emqxsl.com:8883',
    clientId: process.env.MQTT_CLIENT_ID || `ElectroNova_Backend_${Math.random().toString(16).slice(2, 8)}`,
    username: process.env.MQTT_USERNAME || '',
    password: process.env.MQTT_PASSWORD || '',
    rejectUnauthorized: process.env.MQTT_TLS_REJECT_UNAUTHORIZED !== 'false',
    deviceId: defaultDeviceId,
    topicCmd: initialTopics.cmd,
    topicState: initialTopics.state,
    topicLwt: initialTopics.lwt,
    buildTopics,
  },
  defaultTariffEgp: parseFloat(process.env.DEFAULT_TARIFF_EGP || '1.25')
};
