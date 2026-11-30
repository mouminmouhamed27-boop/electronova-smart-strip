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

async function handleVoiceTurn(req, res, next, { defaultSpeak = false, defaultFastFirst = true } = {}) {
  try {
    const {
      transcript,
      audioBase64,
      audioMimeType,
      previousInteractionId,
      language,
      speak,
      fastFirst
    } = req.body || {};

    const cleanTranscript = typeof transcript === 'string' ? transcript.trim() : '';
    const hasAudio = Boolean(audioBase64 && audioMimeType);

    if (!cleanTranscript && !hasAudio) {
      return res.status(400).json({
        success: false,
        message: 'Provide either "transcript" or "audioBase64" + "audioMimeType".'
      });
    }

    const parsed = await voiceService.converseWithVoice({
      transcript: cleanTranscript,
      audioBase64: hasAudio ? audioBase64 : '',
      audioMimeType: hasAudio ? audioMimeType : '',
      previousInteractionId: previousInteractionId || '',
      language: language || 'auto',
      speak: speak !== undefined ? Boolean(speak) : defaultSpeak,
      fastFirst: fastFirst !== undefined ? Boolean(fastFirst) : defaultFastFirst
    });

    const resolvedSpoken = parsed.spoken || cleanTranscript || '';
    const isAr = language === 'ar' || (language !== 'en' && /[\u0600-\u06FF]/.test(resolvedSpoken || parsed.feedbackAr || ''));

    if (!parsed.matched) {
      const noMatchMsg = parsed.fallbackReason === 'no_api_key' && hasAudio && !cleanTranscript
        ? (isAr ? 'مفتاح GEMINI_API_KEY غير مضاف؛ استخدم المايك المباشر أو اكتب الأمر.' : 'GEMINI_API_KEY is not configured for raw audio; use live speech or text.')
        : (parsed.message || (isAr ? 'لم يتم فهم الأمر، جرّب: شغل الراوتر أو اطفي الكل' : 'Command not recognized'));

      return res.status(422).json({
        success: false,
        aiPowered: Boolean(parsed.aiPowered),
        fallbackUsed: Boolean(parsed.fallbackUsed),
        fallbackReason: parsed.fallbackReason || null,
        message: noMatchMsg,
        feedbackSpeech: noMatchMsg,
        spoken: resolvedSpoken
      });
    }

    const actions = Array.isArray(parsed.actions) && parsed.actions.length > 0
      ? parsed.actions
      : (parsed.type === 'all' || parsed.type === 'outlet'
          ? [{ type: parsed.type, id: parsed.id, state: parsed.state }]
          : []);

    if (parsed.statusOnly || actions.length === 0) {
      const feedback = isAr ? parsed.feedbackAr : parsed.feedbackEn;
      return res.json({
        success: true,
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
        command: { type: 'status', actions: [] },
        deviceState: storage.getDeviceState()
      });
    }

    let commandResult = null;
    let executionError = null;
    let executionStatus = 403;
    const actionSource = parsed.aiPowered ? 'ai_voice' : 'voice_fast';

    try {
      for (const act of actions) {
        if (act.type === 'rename') {
          const updated = renameOutletSafe(act.id, act.name, actionSource);
          commandResult = commandResult || { mqttDispatched: false, renamed: updated };
        } else if (act.type === 'all') {
          commandResult = mqttService.setAllOutlets(act.state, actionSource);
        } else if (act.type === 'outlet') {
          commandResult = mqttService.setOutletState(act.id, act.state, actionSource);
        }
      }
    } catch (err) {
      commandResult = null;
      executionError = err.message;
      executionStatus = err.status || 403;
    }

    if (!commandResult) {
      return res.status(executionStatus).json({
        success: false,
        aiPowered: Boolean(parsed.aiPowered),
        fallbackUsed: Boolean(parsed.fallbackUsed),
        fallbackReason: parsed.fallbackReason || null,
        interactionId: parsed.interactionId || null,
        spoken: resolvedSpoken,
        message: executionError || 'Command blocked by safety engine or device offline!',
        feedbackSpeech: executionError || 'Command blocked by safety engine or device offline!',
        parsed
      });
    }

    const feedback = isAr ? parsed.feedbackAr : parsed.feedbackEn;

    return res.json({
      success: true,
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
        mimeType: null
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
    const result = await voiceService.createLiveVoiceToken();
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
  const { name, args = {} } = req.body || {};
  if (!name || typeof name !== 'string') {
    return res.status(400).json({ ok: false, error: 'Missing tool name' });
  }

  try {
    if (name === 'get_strip_status') {
      return res.json({ ok: true, deviceState: storage.getDeviceState() });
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
        result = mqttService.setAllOutlets(desiredState, 'gemini_live');
      } else {
        const outletId = parseInt(target, 10);
        if (![1, 2, 3, 4].includes(outletId)) {
          return res.status(400).json({ ok: false, error: 'Invalid target (expected 1..4 or all)' });
        }
        result = mqttService.setOutletState(outletId, desiredState, 'gemini_live');
      }
      return res.json({
        ok: true,
        mqttDispatched: Boolean(result?.mqttDispatched),
        deviceState: storage.getDeviceState()
      });
    }

    return res.status(400).json({ ok: false, error: `Unknown tool: ${name}` });
  } catch (err) {
    return res.status(err.status || 403).json({
      ok: false,
      error: err.message || 'Blocked by safety engine or device offline',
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
    const result = await voiceService.testConnection({ speak });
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
