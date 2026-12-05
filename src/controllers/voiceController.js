const voiceService = require('../services/voiceService');
const mqttService = require('../services/mqttService');
const storage = require('../services/storageService');

function renameOutletSafe(id, name, source = 'ai_voice') {
  const outletId = parseInt(id, 10);
  if (![1, 2, 3, 4].includes(outletId) || typeof name !== 'string' || !name.trim()) {
    const err = new Error('Invalid outlet_id (1-4) or empty name.');
    err.status = 400;
    throw err;
  }
  const updated = storage.updateOutletMeta(outletId, { name: name.trim() });
  if (!updated) {
    const err = new Error(`Outlet ${outletId} not found.`);
    err.status = 404;
    throw err;
  }
  storage.logEvent({
    source,
    action: 'outlet_meta_updated',
    details: { outletId, name: updated.name }
  });
  mqttService.emit('telemetry', storage.getDeviceState());
  return updated;
}

function formatSafetyErrorSpeech(err, isAr = true) {
  const msg = String(err?.message || '').toLowerCase();
  if (err?.status === 503 || msg.includes('offline') || msg.includes('connected') || msg.includes('broker')) {
    return isAr
      ? 'المشترك مش متصل بالموقع حالياً، اتأكد إنه متوصل بالكهرباء والنت وبعدين جرب تاني.'
      : 'The smart power strip is currently offline. Please connect it to power and Wi-Fi first.';
  }
  if (msg.includes('sensor')) {
    return isAr
      ? 'فيه عطل في حساس الحرارة أو التيار، ومش هينفع أشغل المخارج غير بعد فحص التوصيلات.'
      : 'Hardware sensor fault detected. Outlet power cannot be turned on safely.';
  }
  if (msg.includes('overheat') || msg.includes('65°c')) {
    return isAr
      ? 'درجة حرارة المشترك عالية جداً ومقفول للحماية، استنى يبرد تحت ستين درجة وجرب تاني.'
      : 'Overheat protection lock is active. Wait for the strip to cool below 60 degrees.';
  }
  if (msg.includes('latch')) {
    return isAr
      ? 'المشترك مقفول بسبب زيادة تيار متكررة، افحص الأحمال وفك القفل من الشاشة الأول.'
      : 'Three-trip overcurrent latch is active. Inspect loads and unlock manually first.';
  }
  if (msg.includes('overload') || msg.includes('16a')) {
    return isAr
      ? 'الأحمال عدّت الحد الأقصى للتيار، افصل جهاز تقيل الأول وبعدين جرب تاني.'
      : 'Overload limit reached above 16 amps. Disconnect heavy loads first.';
  }
  const clean = String(err?.message || '').replace(/^[🚫🚨🔒⚡\s]+/, '').trim();
  return clean || (isAr ? 'تعذر تنفيذ الأمر بسبب نظام الأمان.' : 'Command blocked by safety engine.');
}

function resolveVoiceSource(parsed) {
  if (parsed?.source) return parsed.source;
  if (parsed?.aiPowered) return 'gemini';
  if (parsed?.fastPath || parsed?.fallbackUsed) return 'nlp';
  return 'server';
}

function sanitizeVoiceReply(textVal, fallbackText) {
  const str = String(textVal || '').trim();
  if (!str || voiceService.containsCjk(str)) return fallbackText;
  return str;
}

async function handleVoiceTurn(req, res, next, { defaultSpeak = false, defaultFastFirst = true } = {}) {
  try {
    const {
      text,
      transcript,
      audioBase64,
      audioMimeType,
      previousInteractionId,
      lang,
      language,
      source,
      speak,
      skipTts,
      fastFirst
    } = req.body || {};

    const rawText = typeof text === 'string' ? text : (typeof transcript === 'string' ? transcript : '');
    const cleanTranscript = rawText.trim();
    const hasAudio = Boolean(audioBase64 && audioMimeType);
    const resolvedLanguage = typeof lang === 'string' && lang.trim()
      ? lang.trim()
      : (typeof language === 'string' && language.trim() ? language.trim() : 'auto');
    const isMobileSource = String(source || '').trim().toLowerCase() === 'mobile';
    const shouldSkipTts = Boolean(skipTts) || isMobileSource;
    const isArHint = resolvedLanguage === 'ar' || (resolvedLanguage !== 'en' && /[\u0600-\u06FF]/.test(cleanTranscript));

    if (!hasAudio && cleanTranscript.length > 200) {
      const tooLongMsg = isArHint ? 'النص طويل جداً، الحد الأقصى 200 حرف' : 'Text exceeds 200 characters limit.';
      return res.status(400).json({
        ok: false,
        success: false,
        reply: tooLongMsg,
        message: tooLongMsg,
        source: 'guard'
      });
    }

    if (!hasAudio && (cleanTranscript.length < 2 || !voiceService.hasSupportedLetters(cleanTranscript))) {
      return res.status(400).json({
        ok: false,
        success: false,
        reply: 'مفهمتش',
        message: 'مفهمتش',
        source: 'guard'
      });
    }

    const wantsSpeak = shouldSkipTts ? false : (speak !== undefined ? Boolean(speak) : defaultSpeak);
    const parsed = await voiceService.converseWithVoice({
      transcript: cleanTranscript,
      audioBase64: hasAudio ? audioBase64 : '',
      audioMimeType: hasAudio ? audioMimeType : '',
      previousInteractionId: previousInteractionId || '',
      language: resolvedLanguage,
      speak: wantsSpeak,
      fastFirst: fastFirst !== undefined ? Boolean(fastFirst) : defaultFastFirst
    });

    const resolvedSpoken = parsed.spoken || cleanTranscript || '';
    const isAr = resolvedLanguage === 'ar' || (resolvedLanguage !== 'en' && /[\u0600-\u06FF]/.test(resolvedSpoken || parsed.feedbackAr || ''));
    const responseSource = resolveVoiceSource(parsed);

    if (!parsed.matched) {
      const noMatchMsg = parsed.guardBlocked
        ? 'مفهمتش'
        : (parsed.fallbackReason === 'no_api_key' && hasAudio && !cleanTranscript
            ? (isAr ? 'مفتاح GEMINI_API_KEY غير مضاف؛ استخدم المايك المباشر أو اكتب الأمر.' : 'GEMINI_API_KEY is not configured for raw audio; use live speech or text.')
            : (isMobileSource
                ? (isAr ? 'مفهمتش' : "I didn't understand")
                : (isAr ? 'مش فاهم قصدك يا باشا، جرب تقولي شغل الراوتر أو الجو حر أو الحرارة كام.' : (parsed.message || 'Command not recognized'))));

      let noMatchAudio = null;
      if (wantsSpeak && !parsed.guardBlocked) {
        noMatchAudio = await voiceService.synthesizeSpeech(noMatchMsg, { language: isAr ? 'ar' : 'en' });
      }

      return res.status(parsed.guardBlocked ? 400 : 422).json({
        ok: false,
        success: false,
        reply: noMatchMsg,
        source: parsed.guardBlocked ? 'guard' : responseSource,
        aiPowered: Boolean(parsed.aiPowered),
        fallbackUsed: Boolean(parsed.fallbackUsed),
        fallbackReason: parsed.fallbackReason || null,
        message: noMatchMsg,
        feedbackSpeech: noMatchMsg,
        replyAudioBase64: noMatchAudio?.data || null,
        replyAudioMimeType: noMatchAudio?.mimeType || null,
        ttsError: voiceService.lastTtsError || null,
        aiError: parsed.aiError || voiceService.lastGeminiError || null,
        spoken: resolvedSpoken
      });
    }

    const actions = Array.isArray(parsed.actions) && parsed.actions.length > 0
      ? parsed.actions
      : (parsed.type === 'all' || parsed.type === 'outlet'
          ? [{ type: parsed.type, id: parsed.id, state: parsed.state }]
          : []);

    if (parsed.statusOnly || actions.length === 0) {
      const feedback = sanitizeVoiceReply(
        isAr ? parsed.feedbackAr : parsed.feedbackEn,
        isAr ? 'تم التنفيذ' : 'Done'
      );
      return res.json({
        ok: true,
        success: true,
        reply: feedback,
        source: responseSource,
        aiPowered: Boolean(parsed.aiPowered),
        usedModel: parsed.usedModel || null,
        fallbackUsed: Boolean(parsed.fallbackUsed),
        fallbackReason: parsed.fallbackReason || null,
        resetInteraction: Boolean(parsed.resetInteraction),
        fastPath: Boolean(parsed.fastPath),
        interactionId: parsed.interactionId || null,
        mqttDispatched: false,
        spoken: resolvedSpoken,
        message: feedback,
        feedbackSpeech: feedback,
        replyAudioBase64: parsed.replyAudioBase64 || null,
        replyAudioMimeType: parsed.replyAudioMimeType || null,
        ttsError: parsed.ttsError || voiceService.lastTtsError || null,
        aiError: parsed.aiError || null,
        command: { type: 'status', actions: [] },
        deviceState: storage.getDeviceState()
      });
    }

    let commandResult = null;
    let executionErrObj = null;
    let executionStatus = 403;
    const actionSource = parsed.aiPowered ? 'ai_voice' : 'voice_fast';

    const actorName = req.user?.name || null;

    try {
      for (const act of actions) {
        if (act.type === 'rename') {
          const updated = renameOutletSafe(act.id, act.name, actionSource);
          commandResult = commandResult || { mqttDispatched: false, renamed: updated };
        } else if (act.type === 'all') {
          commandResult = mqttService.setAllOutlets(act.state, actionSource, actorName);
        } else if (act.type === 'outlet') {
          commandResult = mqttService.setOutletState(act.id, act.state, actionSource, actorName);
        }
      }
    } catch (err) {
      commandResult = null;
      executionErrObj = err;
      executionStatus = err.status || 403;
    }

    if (!commandResult) {
      const isOffline = executionStatus === 503 || /offline|غير متصل|connected|broker/i.test(executionErrObj?.message || '');
      const friendlySpeech = formatSafetyErrorSpeech(executionErrObj, isAr);
      let errorAudio = null;
      if (wantsSpeak) {
        errorAudio = await voiceService.synthesizeSpeech(friendlySpeech, { language: isAr ? 'ar' : 'en' });
      }
      if (isOffline) {
        const offlineReply = isAr ? 'الجهاز غير متصل حالياً' : 'Device is currently offline';
        return res.status(503).json({
          ok: false,
          success: false,
          deviceOffline: true,
          reply: offlineReply,
          source: 'device',
          aiPowered: Boolean(parsed.aiPowered),
          fallbackUsed: Boolean(parsed.fallbackUsed),
          fallbackReason: parsed.fallbackReason || null,
          interactionId: parsed.interactionId || null,
          spoken: resolvedSpoken,
          message: friendlySpeech,
          feedbackSpeech: friendlySpeech,
          replyAudioBase64: errorAudio?.data || null,
          replyAudioMimeType: errorAudio?.mimeType || null,
          ttsError: voiceService.lastTtsError || null,
          aiError: parsed.aiError || null,
          parsed
        });
      }
      return res.status(executionStatus).json({
        ok: false,
        success: false,
        reply: friendlySpeech,
        source: 'safety',
        aiPowered: Boolean(parsed.aiPowered),
        fallbackUsed: Boolean(parsed.fallbackUsed),
        fallbackReason: parsed.fallbackReason || null,
        interactionId: parsed.interactionId || null,
        spoken: resolvedSpoken,
        message: friendlySpeech,
        feedbackSpeech: friendlySpeech,
        replyAudioBase64: errorAudio?.data || null,
        replyAudioMimeType: errorAudio?.mimeType || null,
        ttsError: voiceService.lastTtsError || null,
        aiError: parsed.aiError || null,
        parsed
      });
    }

    const feedback = sanitizeVoiceReply(
      isAr ? parsed.feedbackAr : parsed.feedbackEn,
      isAr ? 'تم التنفيذ' : 'Done'
    );

    return res.json({
      ok: true,
      success: true,
      reply: feedback,
      source: responseSource,
      aiPowered: Boolean(parsed.aiPowered),
      usedModel: parsed.usedModel || null,
      fallbackUsed: Boolean(parsed.fallbackUsed),
      fallbackReason: parsed.fallbackReason || null,
      resetInteraction: Boolean(parsed.resetInteraction),
      fastPath: Boolean(parsed.fastPath),
      interactionId: parsed.interactionId || null,
      mqttDispatched: Boolean(commandResult.mqttDispatched),
      spoken: resolvedSpoken,
      message: feedback,
      feedbackSpeech: feedback,
      replyAudioBase64: parsed.replyAudioBase64 || null,
      replyAudioMimeType: parsed.replyAudioMimeType || null,
      ttsError: parsed.ttsError || voiceService.lastTtsError || null,
      aiError: parsed.aiError || null,
      command: {
        type: parsed.type,
        id: parsed.id || 'all',
        state: parsed.state,
        actions
      },
      deviceState: storage.getDeviceState()
    });
  } catch (err) {
    next(err);
  }
}

exports.processVoiceCommand = (req, res, next) =>
  handleVoiceTurn(req, res, next, { defaultSpeak: false, defaultFastFirst: true });

exports.converseVoice = (req, res, next) =>
  handleVoiceTurn(req, res, next, { defaultSpeak: true, defaultFastFirst: false });

exports.synthesizeSpeech = async (req, res, next) => {
  try {
    const { text, language } = req.body || {};
    if (!text || typeof text !== 'string' || !text.trim()) {
      return res.status(400).json({ success: false, message: 'Missing "text" field.' });
    }
    const audio = await voiceService.synthesizeSpeech(text, { language: language || 'ar' });
    if (!audio) {
      return res.json({
        success: true,
        fallbackToBrowserTts: true,
        audioBase64: null,
        mimeType: null,
        ttsError: voiceService.lastTtsError || null
      });
    }
    return res.json({
      success: true,
      fallbackToBrowserTts: false,
      audioBase64: audio.data,
      mimeType: audio.mimeType
    });
  } catch (err) {
    next(err);
  }
};

exports.createLiveToken = async (req, res, next) => {
  try {
    const language = req.body?.language || req.query?.language || 'ar';
    const result = await voiceService.createLiveVoiceToken({ language });
    if (!result.ok) {
      return res.status(result.reason === 'no_api_key' ? 503 : 502).json({
        success: false,
        fallback: true,
        reason: result.reason,
        message: result.message || 'Live voice token unavailable; using built-in fast fallback.'
      });
    }
    return res.json({
      success: true,
      token: result.token,
      model: result.model,
      voice: result.voice || null,
      wsUrl: result.wsUrl || null,
      expireTime: result.expireTime
    });
  } catch (err) {
    next(err);
  }
};

/**
 * Execute validated tool calls emitted by browser Gemini 3.8 Live sessions.
 */
exports.executeLiveAction = (req, res) => {
  const { name, args = {}, language } = req.body || {};
  const isAr = !String(language || args.language || 'ar').toLowerCase().startsWith('en');
  const actorName = req.user?.name || null;
  if (!name || typeof name !== 'string') {
    return res.status(400).json({ ok: false, error: 'Missing tool name' });
  }

  try {
    if (name === 'get_device_status' || name === 'get_strip_status') {
      const dev = storage.getDeviceState();
      const s = dev.safety || {};
      return res.json({
        ok: true,
        isOnline: Boolean(dev.isOnline),
        connectionMode: dev.connectionMode || 'offline',
        outlets: (dev.outlets || []).map((o) => ({
          id: o.id,
          name: o.name,
          state: Boolean(o.state),
          status: o.state ? 'ON' : 'OFF',
          currentAmps: Number(o.currentAmps || 0),
          priority: o.priority,
          isProtected: Boolean(o.isProtected)
        })),
        safety: {
          temperatureC: s.temperatureC,
          totalAmps: s.totalAmps,
          totalWatts: s.totalWatts,
          totalKwh: s.totalKwh,
          alert: s.alert || 'OK',
          isOverheatLocked: Boolean(s.isOverheatLocked),
          isOverloadBlocked: Boolean(s.isOverloadBlocked),
          isSensorFault: Boolean(s.isSensorFault),
          isOvercurrentLatched: Boolean(s.isOvercurrentLatched),
          activeTrip: s.activeTrip || null,
          lastTripReason: s.lastTripReason || null
        },
        deviceState: dev
      });
    }

    if (name === 'rename_outlet') {
      const updated = renameOutletSafe(args.outlet_id, args.name, 'gemini_live');
      return res.json({
        ok: true,
        outlet: updated,
        deviceState: storage.getDeviceState()
      });
    }

    if (name === 'control_outlet') {
      const target = String(args.target || '').trim().toLowerCase();
      const desiredState = Boolean(args.state);
      let result;
      if (target === 'all') {
        result = mqttService.setAllOutlets(desiredState, 'gemini_live', actorName);
      } else {
        const outletId = parseInt(target, 10);
        if (![1, 2, 3, 4].includes(outletId)) {
          return res.status(400).json({ ok: false, error: 'Invalid target (expected 1..4 or all)' });
        }
        result = mqttService.setOutletState(outletId, desiredState, 'gemini_live', actorName);
      }
      return res.json({
        ok: true,
        mqttDispatched: Boolean(result?.mqttDispatched),
        deviceState: storage.getDeviceState()
      });
    }

    return res.status(400).json({ ok: false, error: `Unknown tool: ${name}` });
  } catch (err) {
    const isOffline = err?.status === 503 || /offline|غير متصل/i.test(err?.message || '');
    if (isOffline) {
      return res.status(200).json({
        ok: false,
        deviceOffline: true,
        message: isAr ? 'المشترك غير متصل حالياً' : 'Power strip is currently offline',
        error: formatSafetyErrorSpeech(err, isAr),
        deviceState: storage.getDeviceState()
      });
    }
    return res.status(err.status || 403).json({
      ok: false,
      error: formatSafetyErrorSpeech(err, isAr),
      deviceState: storage.getDeviceState()
    });
  }
};

exports.getVoiceStatus = (req, res) => {
  return res.json({
    success: true,
    voice: voiceService.getStatus()
  });
};

exports.testGeminiVoice = async (req, res, next) => {
  try {
    const speak = req.body?.speak !== false;
    const language = req.body?.language || 'ar';
    const result = await voiceService.testConnection({ speak, language });
    if (!result.ok) {
      const statusCode = result.reason === 'no_api_key' ? 503 : (result.reason === 'auth_error' ? 401 : 502);
      return res.status(statusCode).json({
        success: false,
        ...result,
        voice: voiceService.getStatus()
      });
    }
    return res.json({
      success: true,
      ...result,
      voice: voiceService.getStatus()
    });
  } catch (err) {
    next(err);
  }
};
