const { GoogleGenAI } = require('@google/genai');
const config = require('../config');
const storage = require('./storageService');

const CJK_REGEX = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/;
const HAS_AR_OR_EN_REGEX = /[\u0600-\u06FFa-zA-Z]/;

/**
 * Unified Command Parser, Conversational Voice AI & Zero-Latency Fallback Engine (Arabic & English)
 * Supports:
 *  1) Gemini Interactions API (multi-turn voice conversation via audio/text + previous_interaction_id + TTS audio reply)
 *  2) Built-in zero-latency dual-language NLP + live status analyzer (instant fallback when GEMINI_API_KEY is unset or slow)
 *  3) Optional Gemini Live API ephemeral token provisioning for real-time WebSocket voice streaming
 */
class VoiceService {
  constructor() {
    this._client = null;
    this._clientKey = '';
    this._ttsCaches = new WeakMap();
    this._prewarmPromise = null;
    this.geminiCooldownUntil = 0;
    this.ttsCooldownUntil = 0;
    this.lastFallbackReason = null;
    this.lastGeminiError = null;

    this.arabicNumbers = {
      'واحد': 1, 'واحده': 1, 'الاول': 1, 'الاولي': 1, 'اول': 1, 'اولي': 1, '1': 1,
      'اثنين': 2, 'اتنين': 2, 'الثاني': 2, 'الثانيه': 2, 'التاني': 2, 'التانيه': 2, 'تانيه': 2, 'ثانيه': 2, '2': 2,
      'ثلاثة': 3, 'ثلاثه': 3, 'تلاتة': 3, 'تلاته': 3, 'الثالث': 3, 'الثالثه': 3, 'التالت': 3, 'التالته': 3, 'تالته': 3, 'ثالثه': 3, '3': 3,
      'اربعة': 4, 'اربعه': 4, 'الرابع': 4, 'الرابعه': 4, 'رابعه': 4, '4': 4
    };

    this.outletAliases = {
      'الراوتر': 1, 'راوتر': 1, 'النت': 1, 'نت': 1, 'انترنت': 1, 'router': 1,
      'الكمبيوتر': 2, 'كمبيوتر': 2, 'بي سي': 2, 'pc': 2, 'computer': 2, 'الشاشه': 2, 'شاشه': 2, 'لابتوب': 2, 'laptop': 2,
      'اللمبه': 3, 'لمبه': 3, 'النور': 3, 'نور': 3, 'الاضاءه': 3, 'اضاءه': 3, 'light': 3, 'lamp': 3,
      'الشواحن': 4, 'شواحن': 4, 'الشاحن': 4, 'شاحن': 4, 'charger': 4
    };
  }

  _getClient() {
    const apiKey = (config.gemini?.apiKey || '').trim();
    if (!apiKey) return null;
    if (!this._client || this._clientKey !== apiKey) {
      this._client = new GoogleGenAI({ apiKey, apiVersion: 'v1beta' });
      this._clientKey = apiKey;
    }
    return this._client;
  }

  containsCjk(text) {
    return CJK_REGEX.test(String(text || ''));
  }

  hasSupportedLetters(text) {
    return HAS_AR_OR_EN_REGEX.test(String(text || ''));
  }

  normalizeArabic(text) {
    const easternToWestern = String(text || '').replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
    return easternToWestern
      .toLowerCase()
      .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
      .replace(/[إأآا]/g, 'ا')
      .replace(/ة/g, 'ه')
      .replace(/ى/g, 'ي')
      .replace(/[^\w\s\u0621-\u064A0-9]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /**
   * Zero-latency local status & telemetry Q&A (works offline / without GEMINI_API_KEY)
   */
  parseStatusQuery(rawTranscript) {
    if (!rawTranscript || typeof rawTranscript !== 'string') return null;
    const raw = rawTranscript.trim();
    const cleanAr = this.normalizeArabic(raw);
    const cleanEn = raw
      .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    const hasActionVerb =
      /(?:^|\s)و?(?:شغل|تشغيل|افتح|فتح|ولع|وصل|فعل|فصل|افصل|اطفي|طفي|اطفاء|اقفل|قفل|بند|وقف|اوقف|اغلق|سكر)(?:\s|$)/.test(cleanAr) ||
      /\b(turn on|turn off|switch on|switch off|power on|power off|shutdown|shut down)\b/.test(cleanEn);

    const asksTemp = /(?:حراره|درجه|سخونيه|سخن|دافي)/.test(cleanAr) || /\b(temp|temperature|heat|hot)\b/.test(cleanEn);
    const asksPower = /(?:امبير|تيار|واط|قدره|استهلاك|فولت|جهد|كهرباء|فاتوره|تكلفه|كيلو)/.test(cleanAr) || /\b(amp|amps|current|watt|watts|power|volt|voltage|kwh|energy|cost|bill)\b/.test(cleanEn);
    const asksStatus = /(?:حاله|اخبار|شغال|مفتوح|مقفل|متصل|ايه الي|اي الي|تقرير|وضع)/.test(cleanAr) || /\b(status|state|online|offline|report|which|working)\b/.test(cleanEn);
    const isGreeting =
      /^(?:اهلا|اهلين|مرحبا|السلام عليكم|سلام عليكم|ازيك|ازيكم|عامل ايه|صباح الخير|مساء الخير|شكرا|متشكر|تمام|هاي|الو)(?:\s.*)?$/.test(cleanAr) ||
      /^(?:hi|hello|hey|good morning|good evening|thanks|thank you|how are you)(?:\s.*)?$/.test(cleanEn);

    if (!hasActionVerb && !asksTemp && !asksPower && !asksStatus && isGreeting) {
      return {
        matched: true,
        statusOnly: true,
        type: 'status',
        actions: [],
        spoken: raw,
        feedbackAr: 'أهلاً بيك! أنا جاهز، قولي أشغل أو أفصل أي مخرج أو اسألني عن الحرارة والاستهلاك.',
        feedbackEn: 'Hello! I am ready. Ask me to control any outlet or check strip temperature and power.'
      };
    }

    if (hasActionVerb && !asksTemp && !asksPower && !/(?:ايه الي|اي الي|هل|كام|كم|status|which)/.test(`${cleanAr} ${cleanEn}`)) {
      return null;
    }

    if (!asksTemp && !asksPower && !asksStatus) return null;

    const dev = storage.getDeviceState();
    const temp = Number(dev.safety?.temperatureC ?? 25).toFixed(1);
    const amps = Number(dev.safety?.totalAmps ?? 0).toFixed(2);
    const watts = Math.round(dev.safety?.totalWatts ?? 0);
    const kwh = Number(dev.safety?.totalKwh ?? 0).toFixed(3);
    const cost = Number(dev.safety?.costEgp ?? 0).toFixed(2);
    const volts = Math.round(dev.safety?.volts ?? 220);
    const activeOutlets = (dev.outlets || []).filter((o) => o.state);
    const activeListAr = activeOutlets.length > 0
      ? activeOutlets.map((o) => (o.name ? `مخرج ${o.id} (${o.name})` : `مخرج ${o.id}`)).join(' و ')
      : 'مفيش أي مخرج شغال دلوقتي';
    const activeListEn = activeOutlets.length > 0
      ? `Outlet(s) ${activeOutlets.map((o) => (o.name ? `${o.id} (${o.name})` : `${o.id}`)).join(', ')} ON`
      : 'no outlets currently ON';

    let feedbackAr = '';
    let feedbackEn = '';

    if (asksTemp && !asksPower && !asksStatus) {
      const lockNoteAr = dev.safety?.isOverheatLocked ? '، وتنبيه حماية الحرارة مفعّل.' : ' والوضع آمن.';
      const lockNoteEn = dev.safety?.isOverheatLocked ? ', overheat lock is active.' : ' and temperature is safe.';
      feedbackAr = `درجة حرارة المشترك دلوقتي ${temp} درجة مئوية${lockNoteAr}`;
      feedbackEn = `Strip temperature is ${temp} degrees Celsius${lockNoteEn}`;
    } else if (asksPower && !asksTemp) {
      feedbackAr = `السحب الحالي ${amps} أمبير بقدرة ${watts} واط على جهد ${volts} فولت، وإجمالي الاستهلاك ${kwh} كيلوواط ساعة بتكلفة ${cost} جنيه.`;
      feedbackEn = `Current draw is ${amps} amps (${watts} watts at ${volts}V). Total energy is ${kwh} kWh costing ${cost} EGP.`;
    } else {
      const connAr = dev.isOnline ? 'متصل أونلاين' : 'غير متصل حالياً';
      const connEn = dev.isOnline ? 'online' : 'currently offline';
      const tripAr = dev.safety?.activeTrip?.reasonText ? `، فصل أمان: ${dev.safety.activeTrip.reasonText}` : '';
      const tripEn = dev.safety?.activeTrip?.reasonText ? `, active safety trip: ${dev.safety.activeTrip.reasonText}` : '';
      const alertAr = dev.safety?.alert && dev.safety.alert !== 'OK' ? `، تنبيه الأمان: ${dev.safety.alert}` : '';
      const alertEn = dev.safety?.alert && dev.safety.alert !== 'OK' ? `, safety alert: ${dev.safety.alert}` : '';
      feedbackAr = `المشترك ${connAr}. ${activeListAr}. الحرارة ${temp} درجة، والسحب ${amps} أمبير (${watts} واط)${alertAr}${tripAr}.`;
      feedbackEn = `Power strip is ${connEn}, ${activeListEn}. Temp ${temp}°C, load ${amps}A (${watts}W)${alertEn}${tripEn}.`;
    }

    return {
      matched: true,
      statusOnly: true,
      type: 'status',
      actions: [],
      spoken: raw,
      feedbackAr,
      feedbackEn
    };
  }

  parseCommand(rawTranscript) {
    if (!rawTranscript || typeof rawTranscript !== 'string') {
      return { matched: false, actions: [], message: 'Empty or invalid voice transcript.' };
    }

    const raw = rawTranscript.trim();
    const statusMatch = this.parseStatusQuery(raw);
    if (statusMatch) {
      return statusMatch;
    }

    const cleanAr = this.normalizeArabic(raw);
    const cleanEn = raw
      .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
      .toLowerCase()
      .replace(/shut\s+down/g, 'shutdown')
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    // Guard against negated commands so they aren't accidentally executed as ON/OFF
    if (/(?:^|\s)(?:لا|مش|مات|مت|بلاش)\s+(?:تشغل|شغل|تفتح|افتح|تفصل|افصل|تقفل|اقفل|تطفي|اطفي)/.test(cleanAr) ||
        /\b(do not|dont|don t|never)\s+(?:turn|switch|power|open|close)\b/.test(cleanEn)) {
      return {
        matched: false,
        actions: [],
        spoken: raw,
        message: 'Negated phrasing detected; letting conversational AI or clarification handle it.'
      };
    }

    // 1. Master Commands
    const isMasterOff =
      /(?:فصل|افصل|اطفي|طفي|اقفل|بند|اغلق|سكر)\s+(?:الكل|كله|كلها|الجميع|(?:كل|جميع)\s+\S+)/.test(cleanAr) ||
      /\b(all off|turn off all|shutdown all|power off all|turn everything off|lights off|all of|olaf|hall of|shutdown)\b/.test(cleanEn);

    if (isMasterOff) {
      return {
        matched: true,
        type: 'all',
        state: false,
        actions: [{ type: 'all', state: false }],
        spoken: raw,
        feedbackAr: 'حاضر، تم فصل جميع المخارج بنجاح',
        feedbackEn: 'All outlets turned OFF successfully'
      };
    }

    const isMasterOn =
      /(?:شغل|افتح|ولع|نور)\s+(?:الكل|كله|كلها|الجميع|(?:كل|جميع)\s+\S+)/.test(cleanAr) ||
      /\b(all on|turn on all|power on all|turn everything on|lights on)\b/.test(cleanEn);

    if (isMasterOn) {
      return {
        matched: true,
        type: 'all',
        state: true,
        actions: [{ type: 'all', state: true }],
        spoken: raw,
        feedbackAr: 'من عيوني، تم تشغيل جميع المخارج بنجاح',
        feedbackEn: 'All outlets turned ON successfully'
      };
    }

    // 2. Determine Action
    let targetState = null;
    const hasTurnOnAr = /(?:^|\s)و?(?:شغل|تشغيل|افتح|فتح|ولع|نور|وصل|فعل)(?:\s|$)/.test(cleanAr);
    const hasTurnOffAr = /(?:^|\s)و?(?:فصل|افصل|اطفي|طفي|اطفاء|اقفل|قفل|بند|وقف|اوقف|اغلق|سكر)(?:\s|$)/.test(cleanAr);

    const hasTurnOnEn = /\b(on|open|start|enable|up)\b/.test(cleanEn);
    const hasTurnOffEn = /\b(off|close|stop|shutdown|shut|disable|down)\b/.test(cleanEn);

    if (hasTurnOnAr || hasTurnOnEn) targetState = true;
    if (hasTurnOffAr || hasTurnOffEn) targetState = false;

    if (targetState === null) {
      return {
        matched: false,
        actions: [],
        spoken: raw,
        message: 'Could not determine action (ON or OFF).'
      };
    }

    // 3. Collect Outlet IDs (dynamic device outlet names + static aliases + numbers)
    const foundIds = new Set();
    const dev = storage.getDeviceState();
    (dev.outlets || []).forEach((o) => {
      const words = this.normalizeArabic(o.name || '').split(/\s+/).filter((w) => w.length >= 3);
      for (const w of words) {
        if (new RegExp(`(?:^|\\s)${w}(?:\\s|$)`).test(cleanAr)) {
          foundIds.add(o.id);
        }
      }
    });

    for (const [alias, id] of Object.entries(this.outletAliases)) {
      const normAlias = this.normalizeArabic(alias);
      const arWordRx = new RegExp(`(?:^|\\s)${normAlias}(?:\\s|$)`);
      const enWordRx = new RegExp(`\\b${alias.replace(/\s+/g, '\\s+')}\\b`);
      if (arWordRx.test(cleanAr) || enWordRx.test(cleanEn)) {
        foundIds.add(id);
      }
    }

    for (const [word, id] of Object.entries(this.arabicNumbers)) {
      const rx = new RegExp(`(?:^|\\s)و?${word}(?:\\s|$)`);
      if (rx.test(cleanAr)) foundIds.add(id);
    }

    const enMatches = cleanEn.match(/\b(1|one|first|won|2|two|second|3|three|third|tree|4|four|fourth|fore)\b/g);
    if (enMatches) {
      enMatches.forEach((val) => {
        if (['1', 'one', 'first', 'won'].includes(val)) foundIds.add(1);
        else if (['2', 'two', 'second'].includes(val)) foundIds.add(2);
        else if (['3', 'three', 'third', 'tree'].includes(val)) foundIds.add(3);
        else if (['4', 'four', 'fourth', 'fore'].includes(val)) foundIds.add(4);
      });
    }

    if (foundIds.size === 0) {
      if (cleanAr.includes('الكل') || cleanAr.includes('كله') || cleanEn.includes('all')) {
        return {
          matched: true,
          type: 'all',
          state: targetState,
          actions: [{ type: 'all', state: targetState }],
          spoken: raw,
          feedbackAr: `تم ${targetState ? 'تشغيل' : 'فصل'} جميع المخارج`,
          feedbackEn: `All outlets turned ${targetState ? 'ON' : 'OFF'}`
        };
      }

      return {
        matched: false,
        actions: [],
        spoken: raw,
        message: 'Action found, but outlet number (1 to 4) was not detected.'
      };
    }

    const ids = [...foundIds].sort((a, b) => a - b);
    const actions = ids.map((id) => ({ type: 'outlet', id, state: targetState }));

    return {
      matched: true,
      type: 'outlet',
      id: ids[0],
      state: targetState,
      actions,
      spoken: raw,
      feedbackAr: `تم ${targetState ? 'تشغيل' : 'فصل'} ${ids.map((id) => `مخرج ${id}`).join(' و ')} بنجاح`,
      feedbackEn: `Turned ${targetState ? 'ON' : 'OFF'} outlet(s) ${ids.join(', ')}`
    };
  }

  /**
   * Extract text & audio cleanly from both Interactions API `steps` schema (May 2026+)
   * and convenience/legacy SDK properties (`output_text`, `output_audio`, `outputs`).
   */
  _extractInteractionContent(interaction) {
    if (!interaction || typeof interaction !== 'object') {
      return { text: null, audio: null };
    }

    let text = typeof interaction.output_text === 'string' ? interaction.output_text : null;
    let audio = interaction.output_audio && interaction.output_audio.data
      ? {
          data: interaction.output_audio.data,
          mimeType: interaction.output_audio.mime_type || 'audio/wav'
        }
      : null;

    if ((!text || !audio) && Array.isArray(interaction.steps)) {
      const textChunks = [];
      for (const step of interaction.steps) {
        if (step?.type === 'model_output' && Array.isArray(step.content)) {
          for (const part of step.content) {
            if (part?.type === 'text' && typeof part.text === 'string') {
              textChunks.push(part.text);
            } else if (!audio && part?.type === 'audio' && part.data) {
              audio = {
                data: part.data,
                mimeType: part.mime_type || 'audio/wav'
              };
            }
          }
        }
      }
      if (!text && textChunks.length > 0) {
        text = textChunks.join('');
      }
    }

    if (!text && Array.isArray(interaction.outputs) && interaction.outputs.length > 0) {
      const last = interaction.outputs[interaction.outputs.length - 1];
      if (typeof last?.text === 'string') text = last.text;
    }

    return { text, audio };
  }

  async _withRaceTimeout(promise, timeoutMs, label = 'Gemini') {
    let timer = null;
    try {
      return await Promise.race([
        promise,
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            const err = new Error(`${label} timed out after ${timeoutMs}ms`);
            err.isTimeout = true;
            reject(err);
          }, timeoutMs);
          if (typeof timer.unref === 'function') timer.unref();
        })
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  _normalizeAudioMimeType(mimeType) {
    const base = String(mimeType || '').split(';')[0].trim().toLowerCase();
    if (!base) return '';
    if (base === 'audio/mp4' || base === 'video/mp4') return 'audio/m4a';
    return base;
  }

  _buildThinkingGenerationConfig(model) {
    const name = String(model || '').toLowerCase();
    const level = (config.gemini?.thinkingLevel || 'low').trim();
    if (!level || name.startsWith('gemma-')) return undefined;
    if (level === 'minimal' && (name.startsWith('gemini-4') || name.startsWith('gemini-3.8-flash'))) {
      return { thinking_level: 'low' };
    }
    return { thinking_level: level };
  }

  _classifyGeminiError(err) {
    const status = err?.status || err?.statusCode || null;
    const rawMsg = String(err?.message || 'Gemini request failed');
    const safeMsg = rawMsg.replace(/AIza[0-9A-Za-z_-]{10,}/g, '[REDACTED]').slice(0, 180);

    if (err?.isTimeout || err?.name === 'TimeoutError' || err?.name === 'AbortError' || /timed?\s*out|TimeoutError/i.test(safeMsg)) {
      return { reason: 'timeout', status, message: safeMsg, openCircuit: true };
    }
    if (status === 401 || status === 403 || /api[_\s-]?key|permission[_\s-]?denied|unauthenticated/i.test(safeMsg)) {
      return { reason: 'auth_error', status, message: safeMsg, openCircuit: false };
    }
    if (status === 429 || /quota|rate[_\s-]?limit|resource[_\s-]?exhausted/i.test(safeMsg)) {
      return { reason: 'rate_limit', status, message: safeMsg, openCircuit: true };
    }
    if (status === 400 || status === 404) {
      const isPrevIdErr = /previous_interaction|interaction/i.test(safeMsg);
      return {
        reason: isPrevIdErr ? 'invalid_interaction' : 'api_error',
        status,
        message: safeMsg,
        openCircuit: false
      };
    }
    if (status && status >= 500) {
      return { reason: 'server_error', status, message: safeMsg, openCircuit: true };
    }
    return { reason: 'network_error', status, message: safeMsg, openCircuit: true };
  }

  async _callInteractionsCreate(client, body, timeoutMs, label = 'Gemini Interactions') {
    return this._withRaceTimeout(
      client.interactions.create(body, {
        timeout_ms: timeoutMs,
        retries: { strategy: 'none' }
      }),
      timeoutMs + 150,
      label
    );
  }

  _buildStripContext() {
    const dev = storage.getDeviceState();
    const s = dev.safety || {};
    const outletList = (dev.outlets || [])
      .map((o) => `Outlet ${o.id}: "${o.name}" (Priority P${o.priority}, ${o.isProtected ? 'Protected' : 'Normal'}, currently ${o.state ? 'ON' : 'OFF'}, ${o.currentAmps}A)`)
      .join('\n');
    const locks = [
      s.isOverheatLocked ? 'OVERHEAT_LOCK' : null,
      s.isOverloadBlocked ? 'OVERLOAD_LOCK' : null,
      s.isOvercurrentLatched ? 'OVERCURRENT_LATCH' : null,
      s.isSensorFault ? 'SENSOR_FAULT' : null
    ].filter(Boolean);
    const lockNote = locks.length ? `, Locks=[${locks.join(',')}]` : '';
    const tripNote = s.activeTrip
      ? `, ActiveTrip=${s.activeTrip.level || 'trip'} (${s.activeTrip.reasonText || s.lastTripReason || 'safety trip'})`
      : (s.lastTripReason ? `, LastTrip=${s.lastTripReason}` : '');
    const stateSummary = `Strip state: Online=${dev.isOnline}, Mode=${dev.connectionMode}, Temp=${s.temperatureC}C, Total=${s.totalAmps}A/16A, Watts=${s.totalWatts}W, Energy=${s.totalKwh}kWh, Cost=${s.costEgp}EGP, Alert=${s.alert}${lockNote}${tripNote}.`;
    return { dev, outletList, stateSummary };
  }

  _buildAssistantSystemPrompt({ forLive = false, language = 'auto' } = {}) {
    const { outletList, stateSummary } = this._buildStripContext();
    const isEn = String(language || '').toLowerCase().startsWith('en');
    const snapshotLabel = forLive
      ? 'Initial strip snapshot at session start (outlet names/IDs; live states may change — ALWAYS call get_device_status before answering status questions):'
      : 'Current live strip state:';
    const base = isEn
      ? [
          'You are ElectroNova, an intelligent, warm, clear English AI voice assistant for a 4-outlet IoT Smart Power Strip.',
          'Reply ONLY in Egyptian Arabic or English matching the user. Never output any other language. If the input is unclear or noise, reply \'مفهمتش\' and do nothing.',
          'You understand English and Arabic (including Egyptian Arabic) effortlessly.',
          'IMPORTANT LANGUAGE RULE: The user is in English mode. ALWAYS reply in natural, friendly, conversational English (zero Arabic script, zero markdown, zero emojis, because your reply is spoken aloud).',
          'REASONING & CONTEXTUAL INFERENCE RULES:',
          '- Match everyday situations and implicit intents to the actual outlet names:',
          '  * Hot/warm ("it is hot", "turn on the fan", "الجو حر") -> find an outlet named fan/AC/cooler ("مروحة", "fan", "ac", "cooler"). Turn it ON warmly ("I turned on the fan on outlet X so the room cools down."). If none exists, do NOT guess randomly! Set statusOnly=true, actions=[] and explain clearly with the available outlet names.',
          '  * Dark/lighting ("it is dark", "lights on/off") -> match light/lamp outlets and toggle appropriately.',
          '  * Charging ("charge phone", "laptop charger") -> match charger outlet.',
          '  * Internet ("wifi is down", "turn on router") -> match router/internet outlet.',
          '  * Sleep/leaving ("good night", "going to sleep", "leaving the lab") -> turn OFF lights and non-protected outlets safely (keep Protected P1 outlets ON unless user explicitly asks to shut everything down).',
          '  * Assignment/renaming ("fan is on port 4", "rename outlet 4 to heater") -> include action type "rename" (id 1..4, name) and toggle state if requested.',
          `${snapshotLabel}\n${stateSummary}\n${outletList}`
        ]
      : [
          'You are ElectroNova, a highly intelligent, warm, street-smart Egyptian Arabic AI voice assistant for a 4-outlet IoT Smart Power Strip.',
          'Reply ONLY in Egyptian Arabic or English matching the user. Never output any other language. If the input is unclear or noise, reply \'مفهمتش\' and do nothing.',
          'You understand Egyptian Arabic (عامية مصرية), Modern Standard Arabic, and English effortlessly.',
          'Always respond in natural, friendly, respectful Egyptian Arabic (عامية مصرية حقيقية وذكية بدون تصنع أو فصحى متكلفة وبدون أي رموز تعبيرية أو مارك داون لأن كلامك ينطق صوتياً).',
          'REASONING & CONTEXTUAL INFERENCE RULES:',
          '- Match daily life situations and implicit intents to actual outlet names:',
          '  * Hot/warm ("الجو حر", "حران", "الدنيا نار", "ولع المروحة") -> look for an outlet named fan/AC/cooler ("مروحة", "مراوح", "تكييف", "مكيف", "شفاط", "fan", "ac"). If found, turn it ON enthusiastically ("شغلتلك المروحة على مخرج X عشان الجو يطري"). If none is named fan, DO NOT guess randomly! Set statusOnly=true, actions=[] and explain nicely: "أنا حاسس بيك والله، بس مفيش مخرج متسمي مروحة حالياً.. المخارج اللي عندي هي: (اذكر الأسماء)، تحب أشغل مخرج كام؟".',
          '  * Dark/lighting ("الدنيا ضلمة", "مش شايف", "ولع النور", "طفي النور") -> match light/lamp ("نور", "إضاءة", "لمبة", "نجفة", "light", "lamp") and toggle appropriately.',
          '  * Charging ("عايز أشحن", "الموبايل هيفصل", "شاحن اللاب") -> match charger outlet ("شاحن", "شواحن", "charger").',
          '  * Internet/connectivity ("النت فصل", "عايز النت", "شغل الراوتر") -> match router ("راوتر", "نت", "router").',
          '  * Sleep/leaving ("رايح أنام", "هنام", "تصبح على خير", "أنا خارج", "قفل المعمل") -> turn OFF lights and non-protected outlets safely (protect critical devices unless user explicitly says "اقفل الكل").',
          '  * Assignment/renaming ("المروحة على بورت 4", "سمي مخرج 4 مروحة", "المروحة في 4 وشغلها") -> include action type "rename" (id 1..4, name) and toggle state if requested.',
          `${snapshotLabel}\n${stateSummary}\n${outletList}`
        ];

    if (forLive) {
      base.push(
        isEn
          ? 'LIVE VOICE RULES: Keep spoken replies short (1-2 natural English sentences, no markdown or emojis).'
          : 'LIVE VOICE RULES: Keep spoken replies short (1-2 natural Egyptian Arabic sentences, no markdown or emojis).',
        isEn
          ? 'CRITICAL LIVE STATUS RULE: Outlet states (ON/OFF), temperature, current, connection status, and safety locks/trips change continuously manually or due to emergency trips. NEVER answer from memory or earlier messages about any outlet state, temperature, current, or trip reason. You MUST call `get_device_status` every single time before answering any question about the current status.'
          : 'حالة المخارج والحرارة والأمان تتغير باستمرار يدوياً أو بسبب فصل طارئ. ممنوع تماماً الإجابة من ذاكرتك أو من رسائل سابقة عن حالة أي مخرج (شغال/مطفي) أو الحرارة أو التيار أو سبب الفصل. لازم تستدعي أداة `get_device_status` في كل مرة قبل ما تجاوب على أي سؤال عن الحالة الحالية.',
        'Whenever the user asks to turn ON/OFF outlets, rename an outlet, or check live sensors/status, ALWAYS call the matching tool (control_outlet, rename_outlet, get_device_status) first and base your reply strictly on the tool result (e.g., if the ESP32 strip is offline or safety-locked, explain clearly).'
      );
    } else {
      base.push(
        'JSON RESPONSE RULES: For outlet control, return actions with type "outlet" (id 1..4, state true/false) or "all" (state true/false). To rename an outlet, include action type "rename" (id 1..4, name). For status queries, missing device clarification, or chat, set statusOnly=true and actions=[]. Keep feedbackAr (Egyptian Arabic) and feedbackEn (natural conversational English) concise (1-2 spoken sentences max) with no markdown or emojis.'
      );
    }

    return base.join('\n');
  }

  _getCandidateModels() {
    const primary = config.gemini?.model || 'gemini-4-hydrogen';
    const configuredFallbacks = Array.isArray(config.gemini?.fallbackModels) ? config.gemini.fallbackModels : [];
    return [...new Set([primary, 'gemini-3.1-flash-lite', ...configuredFallbacks].filter(Boolean))];
  }

  async _runWithModelFallback(client, buildBodyFn, timeoutMs, label = 'Gemini Interactions') {
    const models = this._getCandidateModels();
    const totalBudgetMs = timeoutMs >= 3000 ? Math.max(timeoutMs + 150, 10500) : timeoutMs + 150;
    const deadline = Date.now() + totalBudgetMs;
    let lastErr = null;

    for (let i = 0; i < models.length; i += 1) {
      const modelName = models[i];
      const remaining = deadline - Date.now();
      if (i > 0 && remaining < 500) break;

      const body = buildBodyFn(modelName);
      const attemptTimeout = i === 0 && models.length > 1 && timeoutMs >= 3000
        ? Math.min(timeoutMs, Math.max(4500, Math.floor(timeoutMs * 0.65)))
        : (i === 0 ? timeoutMs : Math.max(500, remaining - 150));

      try {
        let interaction;
        try {
          interaction = await this._callInteractionsCreate(client, body, attemptTimeout, `${label} (${modelName})`);
        } catch (firstErr) {
          const firstInfo = this._classifyGeminiError(firstErr);
          if (body.previous_interaction_id && (firstInfo.status === 400 || firstInfo.status === 404)) {
            const retryBody = { ...body };
            delete retryBody.previous_interaction_id;
            interaction = await this._callInteractionsCreate(client, retryBody, attemptTimeout, `${label} Retry`);
          } else {
            throw firstErr;
          }
        }
        return { interaction, usedModel: modelName };
      } catch (err) {
        lastErr = err;
        const info = this._classifyGeminiError(err);
        const canRetryNext =
          i < models.length - 1 &&
          (info.status === 503 || info.status === 429 || info.status === 404 || info.status === 400 || info.reason === 'server_error' || info.reason === 'rate_limit' || info.reason === 'api_error' || info.reason === 'timeout') &&
          deadline - Date.now() >= 500;
        if (canRetryNext) {
          console.warn(`⚠️ [${label}] ${modelName} failed (${info.reason}), switching to ${models[i + 1]}`);
          continue;
        }
        throw err;
      }
    }

    throw lastErr || new Error(`${label} failed`);
  }

  _getTtsCache(client) {
    if (!client || typeof client !== 'object') return null;
    let map = this._ttsCaches.get(client);
    if (!map) {
      map = new Map();
      this._ttsCaches.set(client, map);
    }
    return map;
  }

  _willHardwareBlockActions(actions, dev = storage.getDeviceState()) {
    if (!Array.isArray(actions) || actions.length === 0) return false;
    const relayActions = actions.filter((a) => a.type === 'outlet' || a.type === 'all');
    if (relayActions.length === 0) return false;
    if (!dev?.isOnline) return true;
    const wantsOn = relayActions.some((a) => Boolean(a.state));
    const s = dev?.safety || {};
    if (wantsOn && (s.isSensorFault || s.isOverheatLocked || s.isOvercurrentLatched || s.isOverloadBlocked)) {
      return true;
    }
    return false;
  }

  _parseRetryAfterMs(err, defaultMs = 60 * 60 * 1000, maxMs = 60 * 60 * 1000) {
    const headerVal = err?.headers?.['retry-after'] || err?.response?.headers?.['retry-after'];
    if (headerVal !== undefined && headerVal !== null) {
      const sec = Number(headerVal);
      if (Number.isFinite(sec) && sec > 0) {
        return Math.min(maxMs, Math.max(1000, Math.round(sec * 1000)));
      }
    }
    const rawMsg = String(err?.message || '');
    const match = rawMsg.match(/retry(?:\s+in|\s*after|\s*delay)?\s*[:=]?\s*(\d+(?:\.\d+)?)\s*(ms|s|sec|seconds|m|min|minutes|h|hr|hours)?/i);
    if (match) {
      const num = parseFloat(match[1]);
      const unit = (match[2] || 's').toLowerCase();
      if (Number.isFinite(num) && num > 0) {
        let ms = num * 1000;
        if (unit === 'ms') ms = num;
        else if (unit.startsWith('m')) ms = num * 60 * 1000;
        else if (unit.startsWith('h')) ms = num * 60 * 60 * 1000;
        return Math.min(maxMs, Math.max(1000, Math.round(ms)));
      }
    }
    return defaultMs;
  }

  _activateTtsCooldown(err, modelName, info) {
    const cooldownMs = this._parseRetryAfterMs(err);
    this.ttsCooldownUntil = Date.now() + cooldownMs;
    this.lastTtsError = `[${modelName}] status=${info.status || 429} (${info.reason}): ${info.message}`;
    console.warn(`⚠️ [Gemini TTS] 429 rate limit/quota reached; pausing TTS for ${Math.round(cooldownMs / 1000)}s and falling back to browser TTS.`);
    return null;
  }

  /**
   * Synthesize spoken audio reply using Gemini Interactions API TTS (`gemini-3.8-flash-lite-tts` / `gemini-3.8-flash-tts`).
   * Uses native Egyptian Arabic voices (`ar-eg-*`) when speaking Arabic, with LRU caching for instant repeats.
   */
  async synthesizeSpeech(text, { language = 'ar' } = {}) {
    const cleanText = String(text || '').trim();
    const client = this._getClient();
    if (!cleanText) return null;
    if (!client) {
      this.lastTtsError = 'no_api_key: GEMINI_API_KEY missing';
      return null;
    }

    const timeoutMs = config.gemini?.ttsTimeoutMs || 9000;
    const hasArabicScript = /[\u0600-\u06FF]/.test(cleanText);
    const resolvedLang = String(language || '').toLowerCase().startsWith('en') && !hasArabicScript ? 'en' : 'ar';
    const configuredVoice = config.gemini?.voice || 'ar-eg-assistant-3';
    const selectedVoice = resolvedLang === 'en' && configuredVoice.startsWith('ar-')
      ? 'Sulafat'
      : configuredVoice;

    const normalizedCacheText = cleanText.replace(/\s+/g, ' ').trim();
    const cache = this._getTtsCache(client);
    const cacheKey = `${selectedVoice}:${resolvedLang}:${normalizedCacheText}`;
    if (cache?.has(cacheKey)) {
      const cached = cache.get(cacheKey);
      cache.delete(cacheKey);
      cache.set(cacheKey, cached);
      return cached;
    }

    const now = Date.now();
    if (now < this.ttsCooldownUntil) {
      this.lastTtsError = `tts_rate_limit_cooldown: ${this.lastTtsError || 'Gemini TTS in 429 cooldown'}`;
      return null;
    }
    if (now < this.geminiCooldownUntil) {
      this.lastTtsError = `circuit_cooldown: ${this.lastGeminiError || 'Gemini in cooldown'}`;
      return null;
    }
    this.lastTtsError = null;

    const primaryTtsModel = config.gemini.ttsModel || 'gemini-3.8-flash-lite-tts';
    const tryTtsVoice = async (voiceName, modelName = primaryTtsModel) => {
      const interaction = await this._callInteractionsCreate(
        client,
        {
          model: modelName,
          input: [
            {
              type: 'user_input',
              content: [
                {
                  type: 'text',
                  text: cleanText.slice(0, 600),
                  annotations: [
                    {
                      type: 'speech_metadata',
                      style: resolvedLang === 'en'
                        ? 'friendly, crisp, helpful natural English assistant'
                        : 'natural, warm, authentic Egyptian Arabic young assistant'
                    }
                  ]
                }
              ]
            }
          ],
          response_format: { type: 'audio' },
          generation_config: {
            speech_config: [{ voice: voiceName }]
          }
        },
        timeoutMs,
        `Gemini TTS (${modelName})`
      );
      return this._extractInteractionContent(interaction).audio;
    };

    const storeTtsCache = (audio) => {
      if (audio?.data && cache) {
        if (cache.size >= 60) {
          const oldestKey = cache.keys().next().value;
          if (oldestKey !== undefined) cache.delete(oldestKey);
        }
        cache.set(cacheKey, audio);
      }
      return audio;
    };

    try {
      return storeTtsCache(await tryTtsVoice(selectedVoice, primaryTtsModel));
    } catch (err) {
      const info = this._classifyGeminiError(err);
      if (info.status === 429 || info.reason === 'rate_limit') {
        return this._activateTtsCooldown(err, primaryTtsModel, info);
      }
      const fallbackVoice = resolvedLang === 'en' ? 'Puck' : 'Sulafat';
      if ((info.status === 400 || info.status === 404) && selectedVoice !== fallbackVoice) {
        try {
          return storeTtsCache(await tryTtsVoice(fallbackVoice, primaryTtsModel));
        } catch (voiceErr) {
          const vInfo = this._classifyGeminiError(voiceErr);
          if (vInfo.status === 429 || vInfo.reason === 'rate_limit') {
            return this._activateTtsCooldown(voiceErr, primaryTtsModel, vInfo);
          }
        }
      }
      const fallbackTtsModel = primaryTtsModel === 'gemini-3.8-flash-lite-tts' ? 'gemini-3.8-flash-tts' : null;
      if (fallbackTtsModel && info.reason !== 'auth_error') {
        try {
          return storeTtsCache(await tryTtsVoice(selectedVoice, fallbackTtsModel));
        } catch (fallbackErr) {
          const fbInfo = this._classifyGeminiError(fallbackErr);
          if (fbInfo.status === 429 || fbInfo.reason === 'rate_limit') {
            return this._activateTtsCooldown(fallbackErr, fallbackTtsModel, fbInfo);
          }
          this.lastTtsError = `[${fallbackTtsModel}] status=${fbInfo.status || 'none'} (${fbInfo.reason}): ${fbInfo.message}`;
          console.error(`❌ [Gemini TTS] Failed ${this.lastTtsError}`);
          return null;
        }
      }
      this.lastTtsError = `[${primaryTtsModel}] status=${info.status || 'none'} (${info.reason}): ${info.message}`;
      console.error(`❌ [Gemini TTS] Failed ${this.lastTtsError}`);
      return null;
    }
  }

  async prewarmCommonTts() {
    if (config.gemini?.enableTtsPrewarm !== true) {
      console.info('ℹ️ [Gemini TTS] Startup pre-warm disabled (on-demand caching active to preserve daily quota).');
      return;
    }
    if (config.nodeEnv === 'test' || !this._getClient() || this._prewarmPromise) {
      return;
    }
    const items = [
      { text: 'المشترك مش متصل بالموقع حالياً، اتأكد إنه متوصل بالكهرباء والنت وبعدين جرب تاني.', language: 'ar' },
      { text: 'من عيوني، تم تشغيل جميع المخارج بنجاح', language: 'ar' },
      { text: 'حاضر، تم فصل جميع المخارج بنجاح', language: 'ar' },
      { text: 'The smart power strip is currently offline. Please connect it to power and Wi-Fi first.', language: 'en' },
      { text: 'All outlets turned ON successfully', language: 'en' },
      { text: 'All outlets turned OFF successfully', language: 'en' }
    ];
    this._prewarmPromise = Promise.allSettled(
      items.map((item) => this.synthesizeSpeech(item.text, { language: item.language }))
    ).then(() => {
      console.log('🔊 [Gemini TTS] Pre-warmed core Arabic & English replies for zero-lag playback.');
    }).catch(() => {});
    return this._prewarmPromise;
  }

  /**
   * Conversational Voice + Fast Fallback Pipeline (Gemini Interactions API -> Built-in NLP Fallback).
   * Guarantees zero-blocking execution:
   *  - Missing GEMINI_API_KEY -> returns built-in analyzer in <1ms
   *  - Slow network / timeout -> aborts at `timeoutMs` and immediately falls back
   *  - Unambiguous deterministic command in `fastFirst` mode -> executes in <1ms (with instant cached TTS when `speak` is true)
   */
  async converseWithVoice({
    transcript = '',
    audioBase64 = '',
    audioMimeType = '',
    previousInteractionId = '',
    language = 'auto',
    speak = false,
    fastFirst = true
  } = {}) {
    const cleanTranscript = String(transcript || '').trim();
    const hasAudio = Boolean(audioBase64 && audioMimeType);
    if (!hasAudio && (cleanTranscript.length < 2 || !HAS_AR_OR_EN_REGEX.test(cleanTranscript))) {
      return {
        matched: false,
        guardBlocked: true,
        source: 'guard',
        actions: [],
        aiPowered: false,
        fallbackUsed: false,
        fallbackReason: 'invalid_input_guard',
        spoken: cleanTranscript,
        feedbackAr: 'مفهمتش',
        feedbackEn: "I didn't understand",
        message: 'مفهمتش',
        replyAudioBase64: null,
        replyAudioMimeType: null
      };
    }

    const boundedTranscript = cleanTranscript.slice(0, 200);
    const fast = boundedTranscript
      ? this.parseCommand(boundedTranscript)
      : { matched: false, actions: [], message: 'No transcript provided.' };

    const buildFallback = async (reason, extra = {}) => {
      this.lastFallbackReason = reason;
      let fallbackAudio = null;
      if (speak && fast.matched && reason !== 'no_api_key' && reason !== 'circuit_cooldown') {
        const dev = storage.getDeviceState();
        const willBlock = this._willHardwareBlockActions(fast.actions, dev);
        const isAr = language === 'ar' || (language !== 'en' && /[\u0600-\u06FF]/.test(cleanTranscript || fast.feedbackAr || ''));
        const spokenReply = isAr ? fast.feedbackAr : fast.feedbackEn;
        if (!willBlock && spokenReply) {
          fallbackAudio = await this.synthesizeSpeech(spokenReply, { language: isAr ? 'ar' : 'en' });
        }
      }
      return {
        ...fast,
        aiPowered: false,
        fallbackUsed: true,
        fallbackReason: reason,
        aiError: this.lastGeminiError || null,
        ttsError: this.lastTtsError || null,
        interactionId: null,
        replyAudioBase64: fallbackAudio?.data || null,
        replyAudioMimeType: fallbackAudio?.mimeType || null,
        ...extra
      };
    };

    const client = this._getClient();
    if (!client) {
      return buildFallback('no_api_key');
    }

    if (Date.now() < this.geminiCooldownUntil) {
      return buildFallback('circuit_cooldown');
    }

    // Fast path for unambiguous direct commands & status queries: skips extra LLM round-trip
    if (fastFirst && !hasAudio && fast.matched) {
      const dev = storage.getDeviceState();
      const willBlock = this._willHardwareBlockActions(fast.actions, dev);
      const isAr = language === 'ar' || (language !== 'en' && /[\u0600-\u06FF]/.test(cleanTranscript || fast.feedbackAr || ''));
      const spokenReply = isAr ? fast.feedbackAr : fast.feedbackEn;
      let audioReply = null;
      if (speak && !willBlock && spokenReply) {
        audioReply = await this.synthesizeSpeech(spokenReply, { language: isAr ? 'ar' : 'en' });
      }
      return {
        ...fast,
        aiPowered: false,
        fastPath: true,
        fallbackUsed: false,
        interactionId: previousInteractionId || null,
        replyAudioBase64: audioReply?.data || null,
        replyAudioMimeType: audioReply?.mimeType || null,
        ttsError: this.lastTtsError || null
      };
    }

    const { outletList, stateSummary } = this._buildStripContext();
    const systemInstruction = this._buildAssistantSystemPrompt({ forLive: false, language });

    const contextPrompt = [
      'LIVE DEVICE STATE RIGHT NOW (authoritative for this turn; ignore any earlier state in previous turns):',
      stateSummary,
      outletList,
      cleanTranscript
        ? `User said: "${boundedTranscript}"`
        : 'Listen to the user audio, transcribe what they said in "transcript", and decide the outlet actions or spoken status reply.'
    ].join('\n');

    const normalizedMime = this._normalizeAudioMimeType(audioMimeType);
    const inputContent = [];
    if (hasAudio) {
      inputContent.push({
        type: 'audio',
        data: String(audioBase64),
        mime_type: normalizedMime
      });
    }
    inputContent.push({
      type: 'text',
      text: contextPrompt
    });

    const timeoutMs = config.gemini?.timeoutMs || 10000;
    const buildInteractionBody = (modelName) => {
      const genConfig = this._buildThinkingGenerationConfig(modelName);
      const body = {
        model: modelName,
        system_instruction: systemInstruction,
        input: inputContent,
        ...(genConfig ? { generation_config: genConfig } : {}),
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              matched: { type: 'boolean' },
              statusOnly: { type: 'boolean' },
              transcript: { type: 'string' },
              actions: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    type: { type: 'string', enum: ['outlet', 'all', 'rename'] },
                    id: { type: 'integer' },
                    state: { type: 'boolean' },
                    name: { type: 'string' }
                  },
                  required: ['type']
                }
              },
              feedbackAr: { type: 'string' },
              feedbackEn: { type: 'string' }
            },
            required: ['matched', 'actions', 'feedbackAr', 'feedbackEn']
          }
        }
      };
      if (previousInteractionId) {
        body.previous_interaction_id = String(previousInteractionId);
      }
      return body;
    };

    try {
      const { interaction, usedModel } = await this._runWithModelFallback(
        client,
        buildInteractionBody,
        timeoutMs,
        'Gemini Interactions'
      );

      const { text: rawJson } = this._extractInteractionContent(interaction);
      if (!rawJson) return buildFallback('empty_ai_response');
      if (CJK_REGEX.test(rawJson)) {
        this.lastGeminiError = 'Rejected Gemini response containing CJK characters';
        console.warn('⚠️ [Gemini Voice] CJK hallucination detected; falling back to local NLP');
        return buildFallback('cjk_hallucination');
      }

      const trimmedJson = rawJson.trim().replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
      const parsedAi = JSON.parse(trimmedJson);
      const validActions = (Array.isArray(parsedAi.actions) ? parsedAi.actions : []).filter((a) =>
        (a.type === 'all' && typeof a.state === 'boolean') ||
        (a.type === 'outlet' && [1, 2, 3, 4].includes(Number(a.id)) && typeof a.state === 'boolean') ||
        (a.type === 'rename' && [1, 2, 3, 4].includes(Number(a.id)) && typeof a.name === 'string' && a.name.trim().length > 0)
      );

      const resolvedTranscript = cleanTranscript || String(parsedAi.transcript || '').trim();
      const matched = Boolean(parsedAi.matched || parsedAi.statusOnly || validActions.length > 0);
      if (!matched) {
        return buildFallback('ai_unmatched', { spoken: resolvedTranscript });
      }

      this.geminiCooldownUntil = 0;
      this.lastFallbackReason = null;
      this.lastGeminiError = null;

      const isAr = language === 'ar' || (language !== 'en' && /[\u0600-\u06FF]/.test(resolvedTranscript || parsedAi.feedbackAr || ''));
      const feedbackAr = parsedAi.feedbackAr || 'تم الفهم';
      const feedbackEn = parsedAi.feedbackEn || 'Understood';
      const spokenReply = isAr ? feedbackAr : feedbackEn;

      let audioReply = null;
      const willBlock = this._willHardwareBlockActions(validActions);
      if (speak && spokenReply && !willBlock) {
        audioReply = await this.synthesizeSpeech(spokenReply, { language: isAr ? 'ar' : 'en' });
      }

      return {
        matched: true,
        statusOnly: Boolean(parsedAi.statusOnly || validActions.length === 0),
        aiPowered: true,
        usedModel,
        fallbackUsed: false,
        interactionId: interaction.id || null,
        type: validActions[0]?.type || 'status',
        id: validActions[0]?.id,
        state: validActions[0]?.state,
        actions: validActions.map((a) => ({
          type: a.type,
          id: a.id ? Number(a.id) : undefined,
          state: a.state !== undefined ? Boolean(a.state) : undefined,
          name: a.name ? String(a.name).trim().slice(0, 60) : undefined
        })),
        spoken: resolvedTranscript,
        feedbackAr,
        feedbackEn,
        replyAudioBase64: audioReply?.data || null,
        replyAudioMimeType: audioReply?.mimeType || null,
        ttsError: this.lastTtsError || null,
        aiError: null
      };
    } catch (err) {
      const info = this._classifyGeminiError(err);
      this.lastGeminiError = `[${config.gemini?.model || 'gemini'}] status=${info.status || 'none'} (${info.reason}): ${info.message}`;
      console.error(`❌ [Gemini Voice] Fallback ${this.lastGeminiError}`);
      if (info.openCircuit) {
        this.geminiCooldownUntil = Date.now() + (config.gemini?.cooldownMs || 15000);
      }
      return buildFallback(info.reason, {
        resetInteraction: Boolean(previousInteractionId && info.reason === 'invalid_interaction')
      });
    }
  }

  /**
   * Backward-compatible wrapper used by existing `/api/voice/command` callers.
   */
  async parseCommandWithAI(rawTranscript, options = {}) {
    return this.converseWithVoice({
      transcript: rawTranscript,
      fastFirst: options.fastFirst !== false,
      speak: Boolean(options.speak),
      language: options.language || 'auto',
      audioBase64: options.audioBase64 || '',
      audioMimeType: options.audioMimeType || '',
      previousInteractionId: options.previousInteractionId || ''
    });
  }

  /**
   * Create a short-lived Ephemeral Token for direct browser <-> Gemini Live API (gemini-3.8-live).
   * Embeds live strip context + tool declarations while keeping GEMINI_API_KEY strictly on the server.
   */
  async createLiveVoiceToken({ language = 'ar' } = {}) {
    const client = this._getClient();
    if (!client) {
      return { ok: false, reason: 'no_api_key' };
    }

    const timeoutMs = config.gemini?.timeoutMs || 10000;
    try {
      const now = Date.now();
      const expireTime = new Date(now + 30 * 60 * 1000).toISOString();
      const newSessionExpireTime = new Date(now + 2 * 60 * 1000).toISOString();
      const liveModel = config.gemini.liveModel || 'gemini-3.8-live';
      const isEn = String(language || '').toLowerCase().startsWith('en');
      const liveVoice = isEn ? 'Puck' : (config.gemini.liveVoice || 'Orus');
      const systemPrompt = this._buildAssistantSystemPrompt({ forLive: true, language: isEn ? 'en' : 'ar' });

      const tools = [
        {
          functionDeclarations: [
            {
              name: 'control_outlet',
              description: 'Turn an outlet ON or OFF by ID ("1", "2", "3", "4") or control all outlets ("all").',
              parameters: {
                type: 'OBJECT',
                properties: {
                  target: { type: 'STRING', description: '"1", "2", "3", "4", or "all"' },
                  state: { type: 'BOOLEAN', description: 'true = ON, false = OFF' }
                },
                required: ['target', 'state']
              }
            },
            {
              name: 'rename_outlet',
              description: 'Save the friendly device name connected to a port (1 to 4), e.g., مروحة الغرفة.',
              parameters: {
                type: 'OBJECT',
                properties: {
                  outlet_id: { type: 'INTEGER', description: 'Port number 1..4' },
                  name: { type: 'STRING', description: 'Device name in Arabic or English' }
                },
                required: ['outlet_id', 'name']
              }
            },
            {
              name: 'get_device_status',
              description: 'Get the latest real-time status of all 4 outlets (names, ON/OFF states, current amps), temperature, total amps, watts, online status, and any active safety lock or protection trip (activeTrip). Always call this before answering any status question.',
              parameters: { type: 'OBJECT', properties: {} }
            }
          ]
        }
      ];

      const token = await this._withRaceTimeout(
        client.authTokens.create({
          config: {
            uses: 1,
            expireTime,
            newSessionExpireTime,
            liveConnectConstraints: {
              model: liveModel,
              config: {
                sessionResumption: {},
                responseModalities: ['AUDIO'],
                systemInstruction: { parts: [{ text: systemPrompt }] },
                tools,
                inputAudioTranscription: {},
                outputAudioTranscription: {},
                speechConfig: {
                  voiceConfig: {
                    prebuiltVoiceConfig: { voiceName: liveVoice }
                  }
                }
              }
            }
          }
        }),
        timeoutMs,
        'Gemini Live Token'
      );

      return {
        ok: true,
        token: token.name,
        model: liveModel,
        voice: liveVoice,
        expireTime,
        wsUrl: 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained'
      };
    } catch (err) {
      const info = this._classifyGeminiError(err);
      return {
        ok: false,
        reason: info.reason || 'token_error',
        message: info.message || 'Failed to provision live voice token'
      };
    }
  }

  /**
   * Verify live connectivity with Gemini Interactions API (+ optional TTS) without touching hardware relays.
   */
  async testConnection({ speak = true, language = 'ar' } = {}) {
    const client = this._getClient();
    const ttsModel = config.gemini?.ttsModel || 'gemini-3.8-flash-lite-tts';
    const thinkingLevel = config.gemini?.thinkingLevel || 'low';
    const isEn = String(language || '').toLowerCase().startsWith('en');

    if (!client) {
      return {
        ok: false,
        reason: 'no_api_key',
        message: 'GEMINI_API_KEY غير مضاف بعد في ملف .env أو متغيرات الاستضافة.'
      };
    }

    this.geminiCooldownUntil = 0;
    const timeoutMs = config.gemini?.timeoutMs || 10000;
    const started = Date.now();

    try {
      const { interaction, usedModel } = await this._runWithModelFallback(
        client,
        (modelName) => {
          const genConfig = this._buildThinkingGenerationConfig(modelName);
          return {
            model: modelName,
            system_instruction: isEn
              ? 'Reply in one short, friendly English sentence confirming ElectroNova voice assistant is online and ready.'
              : 'Reply in one short friendly Egyptian Arabic sentence confirming ElectroNova voice assistant is connected.',
            input: isEn
              ? 'ElectroNova connection test: confirm readiness in one friendly English sentence.'
              : 'اختبار اتصال ElectroNova: أكد الجاهزية بالعامية المصرية في جملة واحدة.',
            ...(genConfig ? { generation_config: genConfig } : {})
          };
        },
        timeoutMs,
        'Gemini Test'
      );

      const { text } = this._extractInteractionContent(interaction);
      const safeText = text && !CJK_REGEX.test(text) ? text.trim() : '';
      const replyText = safeText || (
        isEn
          ? 'Hello! ElectroNova smart voice assistant is online and ready to help.'
          : 'أهلاً بيك، مساعد ElectroNova الصوتي جاهز تحت أمرك.'
      );
      let audio = null;
      if (speak) {
        audio = await this.synthesizeSpeech(replyText, { language: isEn ? 'en' : 'ar' });
      }

      this.lastFallbackReason = null;
      this.lastGeminiError = null;

      return {
        ok: true,
        model: usedModel,
        ttsModel,
        voice: config.gemini?.voice || 'ar-eg-assistant-3',
        thinkingLevel,
        latencyMs: Date.now() - started,
        replyText,
        ttsOk: Boolean(audio),
        audioBase64: audio?.data || null,
        mimeType: audio?.mimeType || null
      };
    } catch (err) {
      const info = this._classifyGeminiError(err);
      this.lastFallbackReason = info.reason;
      this.lastGeminiError = info.message;
      if (info.openCircuit) {
        this.geminiCooldownUntil = Date.now() + (config.gemini?.cooldownMs || 15000);
      }
      return {
        ok: false,
        reason: info.reason,
        status: info.status,
        latencyMs: Date.now() - started,
        message: info.message
      };
    }
  }

  getStatus() {
    return {
      geminiConfigured: Boolean((config.gemini?.apiKey || '').trim()),
      model: config.gemini?.model || 'gemini-4-hydrogen',
      fallbackModels: config.gemini?.fallbackModels || [],
      ttsModel: config.gemini?.ttsModel || 'gemini-3.8-flash-lite-tts',
      voice: config.gemini?.voice || 'ar-eg-assistant-3',
      liveModel: config.gemini?.liveModel || 'gemini-3.8-live',
      liveVoice: config.gemini?.liveVoice || 'Orus',
      thinkingLevel: config.gemini?.thinkingLevel || 'low',
      timeoutMs: config.gemini?.timeoutMs || 10000,
      circuitOpen: Date.now() < this.geminiCooldownUntil,
      cooldownRemainingMs: Math.max(0, this.geminiCooldownUntil - Date.now()),
      ttsCircuitOpen: Date.now() < this.ttsCooldownUntil,
      ttsCooldownRemainingMs: Math.max(0, this.ttsCooldownUntil - Date.now()),
      lastFallbackReason: this.lastFallbackReason,
      lastError: this.lastGeminiError,
      fallbackEngine: 'dual-language-nlp-v2'
    };
  }
}

module.exports = new VoiceService();
