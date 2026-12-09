import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { WebSocket } from 'ws';
import jwt from 'jsonwebtoken';
import { createRequire } from 'node:module';

process.env.KEEPALIVE_ENABLED = 'false';
process.env.SMARTNEST_ENABLED = 'false';
process.env.NODE_ENV = 'test';
process.env.ADMIN_EMAIL = 'owner@electronova.test';
process.env.ADMIN_PASSWORD = 'TestOwnerPassword123!';

const require = createRequire(import.meta.url);
const STORE_PATH = path.resolve(process.cwd(), 'data/store.json');
const initialStoreExists = fs.existsSync(STORE_PATH);
const initialStoreContent = initialStoreExists ? fs.readFileSync(STORE_PATH, 'utf8') : null;

const config = require('../src/config');
const app = require('../src/app');
const mqttService = require('../src/services/mqttService');
const deviceGateway = require('../src/services/deviceGateway');
const storage = require('../src/services/storageService');
const voiceService = require('../src/services/voiceService');
const smartnestBridge = require('../src/services/smartnestBridgeService');

function jsonReq(baseUrl, reqPath, method = 'GET', body = null, token = null) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  return fetch(`${baseUrl}${reqPath}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined
  }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));
}

function waitForMsg(ws, predicate, timeoutMs = 2500) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => {
      ws.off('message', onMsg);
      reject(new Error('Timed out waiting for WebSocket message'));
    }, timeoutMs);
    function onMsg(raw) {
      try {
        const msg = JSON.parse(raw.toString());
        if (predicate(msg)) {
          clearTimeout(t);
          ws.off('message', onMsg);
          resolve(msg);
        }
      } catch (_) {}
    }
    ws.on('message', onMsg);
  });
}

test('Voice AI Conversation + Instant Zero-Latency Fallback + Direct Google/Alexa & OAuth2', async (t) => {
  config.deviceGateway.authToken = 'test_tok_assistants';
  config.assistants.oauthClientId = 'test_client_id';
  config.assistants.oauthClientSecret = 'test_client_secret';
  config.assistants.enableAlexaWebhook = true;
  config.assistants.alexaSkillId = 'amzn1.ask.skill.test-skill-id';

  const origApiKey = config.gemini.apiKey;
  const origTimeout = config.gemini.timeoutMs;
  const origClient = voiceService._client;

  const adminToken = jwt.sign({ id: 'admin_1', email: 'owner@electronova.test', role: 'owner' }, config.jwtSecret);

  const server = http.createServer(app);
  deviceGateway.init({
    onConnectDevice: (_deviceId, ws) => {
      storage.setDeviceOnline('ws');
      ws.send(JSON.stringify({ type: 'sync' }));
    },
    onDisconnectDevice: () => {
      storage.setDeviceOffline();
    },
    onTelemetry: (_deviceId, payload, mode) => {
      mqttService.handleDeviceTelemetry(payload, { retained: false, connectionMode: mode || 'ws' });
    },
    onDeviceEvent: () => {}
  });

  server.on('upgrade', (req, socket, head) => {
    const p = new URL(req.url, 'http://localhost').pathname;
    if (p === '/ws/device') return deviceGateway.handleUpgrade(req, socket, head);
    socket.destroy();
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;
  const wsBase = `ws://127.0.0.1:${port}`;

  t.after(async () => {
    config.gemini.apiKey = origApiKey;
    config.gemini.timeoutMs = origTimeout;
    voiceService._client = origClient;
    voiceService.geminiCooldownUntil = 0;
    deviceGateway.stop();
    storage.setDeviceOffline();
    if (initialStoreExists && initialStoreContent !== null) {
      fs.writeFileSync(STORE_PATH, initialStoreContent, 'utf8');
    } else if (!initialStoreExists && fs.existsSync(STORE_PATH)) {
      fs.unlinkSync(STORE_PATH);
    }
    await new Promise((resolve) => server.close(resolve));
  });

  // Connect virtual ESP32 on /ws/device
  const espWs = new WebSocket(`${wsBase}/ws/device?deviceId=EN_SIM1&token=test_tok_assistants`);
  const syncPromise = waitForMsg(espWs, (m) => m.type === 'sync');
  await new Promise((resolve) => espWs.on('open', resolve));
  await syncPromise;
  espWs.send(JSON.stringify({
    type: 'telemetry',
    temp: 31.5,
    volts: 220,
    amps: 2.5,
    watts: 550,
    outlets: [false, false, false, false],
    outletAmps: [0, 0, 0, 0],
    alert: 'OK'
  }));
  await new Promise((r) => setTimeout(r, 80));

  // ── 1. Missing GEMINI_API_KEY -> Instant zero-latency fallback + /api/voice/test 503 ──
  config.gemini.apiKey = '';
  voiceService.geminiCooldownUntil = 0;

  const missingKeyTest = await jsonReq(baseUrl, '/api/voice/test', 'POST', { speak: false }, adminToken);
  assert.equal(missingKeyTest.status, 503);
  assert.equal(missingKeyTest.body.reason, 'no_api_key');

  const t0 = Date.now();
  const cmdPromise = waitForMsg(espWs, (m) => m.type === 'outlet' && m.id === 1 && m.state === true);
  const fastRes = await jsonReq(baseUrl, '/api/voice/converse', 'POST', {
    transcript: 'شغل الراوتر',
    language: 'ar'
  }, adminToken);
  const fastElapsed = Date.now() - t0;

  assert.equal(fastRes.status, 200);
  assert.equal(fastRes.body.aiPowered, false);
  assert.equal(fastRes.body.fallbackUsed, true);
  assert.equal(fastRes.body.fallbackReason, 'no_api_key');
  assert.ok(fastElapsed < 500, `Expected instant fallback, took ${fastElapsed}ms`);
  await cmdPromise;

  // Built-in local status question without GEMINI_API_KEY
  const statusQ = await jsonReq(baseUrl, '/api/voice/converse', 'POST', {
    transcript: 'الحرارة كام؟',
    language: 'ar'
  }, adminToken);
  assert.equal(statusQ.status, 200);
  assert.equal(statusQ.body.fallbackUsed, true);
  assert.match(statusQ.body.feedbackSpeech, /31\.5/);

  // ── 2. Slow network / timeout -> Aborts fast & immediately falls back without hanging ──
  config.gemini.apiKey = 'fake_key_for_mock_test';
  config.gemini.timeoutMs = 150;
  voiceService.geminiCooldownUntil = 0;
  voiceService._clientKey = 'fake_key_for_mock_test';
  voiceService._client = {
    interactions: {
      create: () => new Promise((resolve) => setTimeout(() => resolve({ id: 'late', steps: [] }), 2500))
    }
  };

  const tSlowStart = Date.now();
  const slowCmdPromise = waitForMsg(espWs, (m) => m.type === 'outlet' && m.id === 2 && m.state === true);
  const slowFallbackRes = await jsonReq(baseUrl, '/api/voice/converse', 'POST', {
    transcript: 'شغل الكمبيوتر',
    language: 'ar'
  }, adminToken);
  const slowElapsed = Date.now() - tSlowStart;

  assert.equal(slowFallbackRes.status, 200);
  assert.equal(slowFallbackRes.body.aiPowered, false);
  assert.equal(slowFallbackRes.body.fallbackUsed, true);
  assert.equal(slowFallbackRes.body.fallbackReason, 'timeout');
  assert.ok(slowElapsed < 1000, `Expected fast abort on slow network, took ${slowElapsed}ms`);
  await slowCmdPromise;

  // ── 3. Gemini Interactions API Voice Conversation (audio input + steps schema + TTS WAV output + previous_interaction_id) ──
  voiceService.geminiCooldownUntil = 0;
  config.gemini.timeoutMs = 2000;
  const capturedPayloads = [];
  voiceService._client = {
    interactions: {
      create: async (body) => {
        capturedPayloads.push(body);
        if (body.model === config.gemini.ttsModel) {
          return {
            id: 'int_tts_1',
            steps: [
              {
                type: 'model_output',
                content: [{ type: 'audio', data: Buffer.from('RIFFfakewav').toString('base64'), mime_type: 'audio/wav' }]
              }
            ]
          };
        }
        return {
          id: 'int_conv_1',
          steps: [
            {
              type: 'model_output',
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    matched: true,
                    statusOnly: false,
                    transcript: 'اقفل الشاحن لو سمحت',
                    actions: [{ type: 'outlet', id: 4, state: false }],
                    feedbackAr: 'تم فصل مخرج الشواحن بنجاح',
                    feedbackEn: 'Turned off charger outlet'
                  })
                }
              ]
            }
          ]
        };
      }
    }
  };

  const aiCmdPromise = waitForMsg(espWs, (m) => m.type === 'outlet' && m.id === 4 && m.state === false);
  const aiVoiceRes = await jsonReq(baseUrl, '/api/voice/converse', 'POST', {
    audioBase64: Buffer.from('fake-webm-audio').toString('base64'),
    audioMimeType: 'audio/webm',
    previousInteractionId: 'int_prev_0',
    speak: true,
    language: 'ar'
  }, adminToken);
  await aiCmdPromise;

  assert.equal(aiVoiceRes.status, 200);
  assert.equal(aiVoiceRes.body.aiPowered, true);
  assert.equal(aiVoiceRes.body.fallbackUsed, false);
  assert.equal(aiVoiceRes.body.interactionId, 'int_conv_1');
  assert.equal(aiVoiceRes.body.replyAudioMimeType, 'audio/wav');
  assert.ok(aiVoiceRes.body.replyAudioBase64);
  assert.equal(capturedPayloads[0].previous_interaction_id, 'int_prev_0');
  assert.equal(capturedPayloads[0].input[0].type, 'audio');
  assert.equal(capturedPayloads[0].generation_config?.thinking_level, 'low');

  // ── 3b. POST /api/voice/test + audio/mp4 normalization + expired previous_interaction_id retry ──
  const testEndpointRes = await jsonReq(baseUrl, '/api/voice/test', 'POST', { speak: true }, adminToken);
  assert.equal(testEndpointRes.status, 200);
  assert.equal(testEndpointRes.body.ok, true);
  assert.equal(testEndpointRes.body.ttsOk, true);

  let retryCallCount = 0;
  voiceService._client = {
    interactions: {
      create: async (body) => {
        retryCallCount += 1;
        if (body.previous_interaction_id === 'expired_id') {
          const err = new Error('Previous interaction not found');
          err.status = 404;
          throw err;
        }
        assert.equal(body.input[0].mime_type, 'audio/m4a');
        return {
          id: 'int_recovered_2',
          steps: [
            {
              type: 'model_output',
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    matched: true,
                    statusOnly: true,
                    transcript: 'الحرارة كام',
                    actions: [],
                    feedbackAr: 'الحرارة تمام',
                    feedbackEn: 'Temperature is fine'
                  })
                }
              ]
            }
          ]
        };
      }
    }
  };
  const recoveredRes = await jsonReq(baseUrl, '/api/voice/converse', 'POST', {
    audioBase64: Buffer.from('fake-m4a-audio').toString('base64'),
    audioMimeType: 'audio/mp4;codecs=mp4a',
    previousInteractionId: 'expired_id',
    speak: false,
    language: 'ar'
  }, adminToken);
  assert.equal(recoveredRes.status, 200);
  assert.equal(recoveredRes.body.aiPowered, true);
  assert.equal(recoveredRes.body.interactionId, 'int_recovered_2');
  assert.equal(retryCallCount, 2);

  // ── 3c. English Voice Mode: English feedbackSpeech + Sulafat TTS voice + English Live token ──
  let capturedEnTtsVoice = null;
  let capturedLivePrompt = '';
  let capturedLiveVoice = '';
  voiceService._client = {
    interactions: {
      create: async (body) => {
        if (body.model === config.gemini.ttsModel) {
          capturedEnTtsVoice = body.generation_config?.speech_config?.[0]?.voice;
          return {
            id: 'int_tts_en',
            steps: [{ type: 'model_output', content: [{ type: 'audio', data: Buffer.from('RIFFenwav').toString('base64'), mime_type: 'audio/wav' }] }]
          };
        }
        return {
          id: 'int_conv_en',
          steps: [{
            type: 'model_output',
            content: [{
              type: 'text',
              text: JSON.stringify({
                matched: true,
                statusOnly: true,
                transcript: 'what is the temperature',
                actions: [],
                feedbackAr: 'الحرارة طبيعية',
                feedbackEn: 'The strip temperature is 31.5 degrees Celsius.'
              })
            }]
          }]
        };
      }
    },
    authTokens: {
      create: async (opts) => {
        const cfg = opts?.config?.liveConnectConstraints?.config || {};
        capturedLivePrompt = cfg.systemInstruction?.parts?.[0]?.text || '';
        capturedLiveVoice = cfg.speechConfig?.voiceConfig?.prebuiltVoiceConfig?.voiceName || '';
        return { name: 'ephemeral_en_tok' };
      }
    }
  };
  const enConvRes = await jsonReq(baseUrl, '/api/voice/converse', 'POST', {
    transcript: 'what is the temperature',
    language: 'en',
    speak: true,
    fastFirst: true
  }, adminToken);
  assert.equal(enConvRes.status, 200);
  assert.match(enConvRes.body.feedbackSpeech, /Strip temperature is/i);
  assert.equal(capturedEnTtsVoice, 'Sulafat');

  const enLiveRes = await jsonReq(baseUrl, '/api/voice/live-token', 'POST', { language: 'en' }, adminToken);
  assert.equal(enLiveRes.status, 200);
  assert.equal(capturedLiveVoice, 'Puck');
  assert.match(capturedLivePrompt, /ALWAYS reply in natural, friendly, conversational English/);

  // ── 4. Direct OAuth 2.0 Flow (/oauth/authorize -> /oauth/token) ──
  const allowedRedirectUri = 'https://oauth-redirect.googleusercontent.com/r/electronova-test';
  const missingRedir = await fetch(`${baseUrl}/oauth/authorize`);
  assert.equal(missingRedir.status, 400);
  const missingRedirHtml = await missingRedir.text();
  assert.match(missingRedirHtml, /OAuth 2\.0/);

  const authPage = await fetch(`${baseUrl}/oauth/authorize?client_id=test_client_id&redirect_uri=${encodeURIComponent(allowedRedirectUri)}&state=xyz&response_type=code`);
  assert.equal(authPage.status, 200);
  const authPageHtml = await authPage.text();
  assert.match(authPageHtml, /ربط حساب ElectroNova/);

  const authSubmit = await fetch(`${baseUrl}/oauth/authorize`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      email: 'owner@electronova.test',
      password: 'TestOwnerPassword123!',
      client_id: 'test_client_id',
      redirect_uri: allowedRedirectUri,
      state: 'xyz'
    })
  });
  assert.equal(authSubmit.status, 302);
  const redirLoc = new URL(authSubmit.headers.get('location'));
  const authCode = redirLoc.searchParams.get('code');
  assert.ok(authCode);
  assert.equal(redirLoc.searchParams.get('state'), 'xyz');

  const tokenRes = await jsonReq(baseUrl, '/oauth/token', 'POST', {
    grant_type: 'authorization_code',
    code: authCode,
    client_id: 'test_client_id',
    client_secret: 'test_client_secret',
    redirect_uri: allowedRedirectUri
  });
  assert.equal(tokenRes.status, 200);
  assert.ok(tokenRes.body.access_token);
  assert.ok(tokenRes.body.refresh_token);

  const oauthAccessToken = tokenRes.body.access_token;

  // ── 5. Direct Google Smart Home Fulfillment (SYNC / QUERY / EXECUTE) ──
  const gSync = await jsonReq(baseUrl, '/api/assistants/google', 'POST', {
    requestId: 'g_sync_1',
    inputs: [{ intent: 'action.devices.SYNC' }]
  }, oauthAccessToken);
  assert.equal(gSync.status, 200);
  assert.equal(gSync.body.payload.devices.length, 5); // 4 outlets + master

  const gExecPromise = waitForMsg(espWs, (m) => m.type === 'outlet' && m.id === 3 && m.state === true);
  const gExec = await jsonReq(baseUrl, '/api/assistants/google', 'POST', {
    requestId: 'g_exec_1',
    inputs: [{
      intent: 'action.devices.EXECUTE',
      payload: {
        commands: [{
          devices: [{ id: 'electronova-outlet-3' }],
          execution: [{ command: 'action.devices.commands.OnOff', params: { on: true } }]
        }]
      }
    }]
  }, oauthAccessToken);
  assert.equal(gExec.status, 200);
  assert.equal(gExec.body.payload.commands[0].status, 'SUCCESS');
  assert.equal(gExec.body.payload.commands[0].states.on, true);
  await gExecPromise;

  const gQuery = await jsonReq(baseUrl, '/api/assistants/google', 'POST', {
    requestId: 'g_query_1',
    inputs: [{ intent: 'action.devices.QUERY', payload: { devices: [{ id: 'electronova-outlet-3' }] } }]
  }, oauthAccessToken);
  assert.equal(gQuery.status, 200);
  assert.equal(gQuery.body.payload.devices['electronova-outlet-3'].on, true);
  assert.equal(gQuery.body.payload.devices['electronova-outlet-3'].online, true);

  // ── 6. Direct Alexa Fulfillment (Smart Home v3 + Custom Skill HTTPS) ──
  const aDiscover = await jsonReq(baseUrl, '/api/assistants/alexa', 'POST', {
    directive: {
      header: { namespace: 'Alexa.Discovery', name: 'Discover', payloadVersion: '3', messageId: 'm1' },
      payload: { scope: { type: 'BearerToken', token: oauthAccessToken } }
    }
  });
  assert.equal(aDiscover.status, 200);
  assert.equal(aDiscover.body.event.header.name, 'Discover.Response');
  assert.equal(aDiscover.body.event.payload.endpoints.length, 5);

  const aTurnOffPromise = waitForMsg(espWs, (m) => m.type === 'outlet' && m.id === 3 && m.state === false);
  const aTurnOff = await jsonReq(baseUrl, '/api/assistants/alexa', 'POST', {
    directive: {
      header: { namespace: 'Alexa.PowerController', name: 'TurnOff', payloadVersion: '3', messageId: 'm2', correlationToken: 'ct1' },
      endpoint: { endpointId: 'electronova-outlet-3', scope: { type: 'BearerToken', token: oauthAccessToken } },
      payload: {}
    }
  });
  assert.equal(aTurnOff.status, 200);
  assert.equal(aTurnOff.body.context.properties[0].value, 'OFF');
  await aTurnOffPromise;

  // Alexa Custom Skill HTTPS via authenticated /api/assistants/simulate (direct webhook requires verified Amazon signature)
  const aCustomPromise = waitForMsg(espWs, (m) => m.type === 'outlet' && m.id === 1 && m.state === false);
  const aCustomSim = await jsonReq(baseUrl, '/api/assistants/simulate', 'POST', {
    platform: 'alexa',
    payload: {
      version: '1.0',
      request: {
        type: 'IntentRequest',
        locale: 'en-US',
        intent: {
          name: 'ControlOutletIntent',
          slots: { command: { name: 'command', value: 'turn off router' } }
        }
      }
    }
  }, adminToken);
  assert.equal(aCustomSim.status, 200);
  assert.match(aCustomSim.body.response.response.outputSpeech.text, /OFF|outlet/i);
  await aCustomPromise;

  // ── 7. Smartnest priority queue ordering ──
  smartnestBridge.publishQueue = [];
  smartnestBridge.isConnected = true;
  smartnestBridge.client = { publish: () => {} };
  smartnestBridge._enqueue('dev0/report/status', '{}', true, false);
  smartnestBridge._enqueue('dev0/report/powerState', 'ON', true, true);
  assert.equal(smartnestBridge.publishQueue[0].topic, 'dev0/report/powerState');
  smartnestBridge.stop();

  espWs.close();
  await new Promise((r) => setTimeout(r, 80));

  // ── 8. Offline / Stale MQTT heartbeat must block Google Assistant EXECUTE & report OFFLINE ──
  const origMqttConnected = mqttService.isConnected;
  const origMqttClient = mqttService.client;
  mqttService.isConnected = true;
  mqttService.client = { publish: (_t, _p, _o, cb) => cb?.(null) };
  storage.data.device.isOnline = true;
  storage.data.device.connectionMode = 'mqtt';
  storage.data.device.lastHeartbeat = new Date(Date.now() - 120000).toISOString();
  storage.updateAllOutlets(false);

  const staleQuery = await jsonReq(baseUrl, '/api/assistants/google', 'POST', {
    requestId: 'g_query_stale',
    inputs: [{ intent: 'action.devices.QUERY', payload: { devices: [{ id: 'electronova-outlet-1' }] } }]
  }, oauthAccessToken);
  assert.equal(staleQuery.status, 200);
  assert.equal(staleQuery.body.payload.devices['electronova-outlet-1'].status, 'OFFLINE');
  assert.equal(staleQuery.body.payload.devices['electronova-outlet-1'].online, false);

  const staleExec = await jsonReq(baseUrl, '/api/assistants/google', 'POST', {
    requestId: 'g_exec_stale',
    inputs: [{
      intent: 'action.devices.EXECUTE',
      payload: {
        commands: [{
          devices: [{ id: 'electronova-all' }],
          execution: [{ command: 'action.devices.commands.OnOff', params: { on: true } }]
        }]
      }
    }]
  }, oauthAccessToken);
  assert.equal(staleExec.status, 200);
  assert.equal(staleExec.body.payload.commands[0].status, 'ERROR');
  assert.equal(staleExec.body.payload.commands[0].errorCode, 'deviceOffline');
  assert.ok(storage.getDeviceState().outlets.every((o) => o.state === false), 'Outlets must stay OFF when ESP32 is offline');

  mqttService.isConnected = origMqttConnected;
  mqttService.client = origMqttClient;

  // ── 9. Offline command via /api/voice/converse speaks friendly Egyptian Arabic + caches TTS ──
  storage.setDeviceOffline();
  let ttsCalls = 0;
  voiceService.geminiCooldownUntil = 0;
  config.gemini.apiKey = 'test_tts_cache_key';
  voiceService._clientKey = 'test_tts_cache_key';
  voiceService._client = {
    interactions: {
      create: async (body) => {
        ttsCalls += 1;
        assert.equal(body.model, config.gemini.ttsModel);
        return {
          id: `int_tts_${ttsCalls}`,
          output_audio: {
            data: Buffer.from('RIFFofflinewav').toString('base64'),
            mime_type: 'audio/wav'
          }
        };
      }
    }
  };

  const offVoice1 = await jsonReq(baseUrl, '/api/voice/converse', 'POST', {
    transcript: 'شغل كله',
    language: 'ar',
    speak: true,
    fastFirst: true
  }, adminToken);
  assert.equal(offVoice1.status, 503);
  assert.equal(offVoice1.body.success, false);
  assert.match(offVoice1.body.feedbackSpeech, /مش متصل/);
  assert.equal(offVoice1.body.replyAudioMimeType, 'audio/wav');
  assert.ok(offVoice1.body.replyAudioBase64);
  assert.equal(ttsCalls, 1);

  const offVoice2 = await jsonReq(baseUrl, '/api/voice/converse', 'POST', {
    transcript: 'شغل كله',
    language: 'ar',
    speak: true,
    fastFirst: true
  }, adminToken);
  assert.equal(offVoice2.status, 503);
  assert.ok(offVoice2.body.replyAudioBase64);
  assert.equal(ttsCalls, 1, 'Repeated offline speech should hit zero-latency TTS cache');

  // ── 10. OpenAPI JSON spec + Auth enforcement on control/tariff + Egypt slab billing ──
  const openApiRes = await jsonReq(baseUrl, '/api-docs/openapi.json', 'GET');
  assert.equal(openApiRes.status, 200);
  assert.equal(openApiRes.body.openapi, '3.0.0');

  const unauthSafetyStatus = await jsonReq(baseUrl, '/api/safety/status', 'GET');
  assert.equal(unauthSafetyStatus.status, 401);
  const unauthUnlock = await jsonReq(baseUrl, '/api/safety/unlock', 'POST');
  assert.equal(unauthUnlock.status, 401);
  const unauthOutletsGet = await jsonReq(baseUrl, '/api/outlets', 'GET');
  assert.equal(unauthOutletsGet.status, 401);
  const unauthOutletSet = await jsonReq(baseUrl, '/api/outlets/1', 'POST', { state: true });
  assert.equal(unauthOutletSet.status, 401);
  const unauthMaster = await jsonReq(baseUrl, '/api/outlets/all', 'POST', { state: true });
  assert.equal(unauthMaster.status, 401);
  const unauthTariff = await jsonReq(baseUrl, '/api/telemetry/tariff', 'POST', { billingMode: 'fixed', tariffEgp: 1.5 });
  assert.equal(unauthTariff.status, 401);

  const authTariff = await jsonReq(baseUrl, '/api/telemetry/tariff', 'POST', { billingMode: 'egypt_tiers', tariffEgp: 1.45 }, adminToken);
  assert.equal(authTariff.status, 200);
  assert.equal(authTariff.body.billingMode, 'egypt_tiers');

  const energyRes = await jsonReq(baseUrl, '/api/analytics/energy', 'GET', null, adminToken);
  assert.equal(energyRes.status, 200);
  assert.equal(energyRes.body.data.billingMode, 'egypt_tiers');
  assert.ok(energyRes.body.data.slabLabel);

  // ── 11. Startup TTS pre-warm disabled by default & 429 TTS circuit breaker cooldown ──
  assert.equal(config.gemini.enableTtsPrewarm, false);
  let prewarmCalls = 0;
  voiceService.ttsCooldownUntil = 0;
  voiceService.geminiCooldownUntil = 0;
  config.gemini.apiKey = 'test_tts_429_key';
  voiceService._clientKey = 'test_tts_429_key';
  voiceService._client = {
    interactions: {
      create: async () => {
        prewarmCalls += 1;
        return { id: 'unexpected_prewarm' };
      }
    }
  };
  await voiceService.prewarmCommonTts();
  assert.equal(prewarmCalls, 0, 'prewarmCommonTts must not call Gemini TTS when ENABLE_TTS_PREWARM is false');

  let tts429Attempts = 0;
  voiceService._client = {
    interactions: {
      create: async () => {
        tts429Attempts += 1;
        const err = new Error('Resource exhausted: quota exceeded. Please retry in 45s.');
        err.status = 429;
        throw err;
      }
    }
  };

  const first429 = await jsonReq(baseUrl, '/api/voice/converse', 'POST', {
    transcript: 'الحالة ايه',
    language: 'ar',
    speak: true,
    fastFirst: true
  }, adminToken);
  assert.equal(first429.status, 200);
  assert.equal(first429.body.success, true);
  assert.ok(first429.body.feedbackSpeech, 'Text reply must still succeed when TTS hits 429');
  assert.equal(first429.body.replyAudioBase64, null);
  assert.equal(tts429Attempts, 1, '429 must immediately stop without retrying fallback TTS model');
  assert.ok(voiceService.ttsCooldownUntil > Date.now(), 'ttsCooldownUntil must be set after 429');

  const secondDuringCooldown = await jsonReq(baseUrl, '/api/voice/tts', 'POST', {
    text: 'اختبار الكول داون',
    language: 'ar'
  }, adminToken);
  assert.equal(secondDuringCooldown.status, 200);
  assert.equal(secondDuringCooldown.body.success, true);
  assert.equal(secondDuringCooldown.body.fallbackToBrowserTts, true);
  assert.equal(secondDuringCooldown.body.audioBase64, null);
  assert.equal(tts429Attempts, 1, 'Subsequent TTS calls during 429 cooldown must not hit Gemini API');
  voiceService.ttsCooldownUntil = 0;
});
