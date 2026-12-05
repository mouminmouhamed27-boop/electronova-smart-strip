/**
 * Real-Time Gemini 3.8 Live API WebSocket Voice Client (16kHz PCM mic -> 24kHz PCM playback + Tool Calling)
 */

const WORKLET_CODE = `
class PcmCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._buf = new Float32Array(2048);
    this._offset = 0;
  }
  process(inputs) {
    const ch = inputs?.[0]?.[0];
    if (ch && ch.length) {
      let i = 0;
      while (i < ch.length) {
        const space = this._buf.length - this._offset;
        const n = Math.min(space, ch.length - i);
        this._buf.set(ch.subarray(i, i + n), this._offset);
        this._offset += n;
        i += n;
        if (this._offset >= this._buf.length) {
          const out = this._buf.slice();
          this.port.postMessage(out, [out.buffer]);
          this._offset = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor('pcm-capture-processor', PcmCaptureProcessor);
`;

function downsampleFloat32ToInt16Base64(float32, inputRate, targetRate = 16000) {
  if (!float32 || !float32.length) return '';
  let samples = float32;
  if (inputRate && inputRate > targetRate) {
    // Box-average anti-aliasing filter when downsampling (e.g. 48kHz -> 16kHz)
    const ratio = inputRate / targetRate;
    const outLen = Math.max(1, Math.floor(float32.length / ratio));
    samples = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const start = Math.floor(i * ratio);
      const end = Math.min(float32.length, Math.max(start + 1, Math.floor((i + 1) * ratio)));
      let sum = 0;
      for (let j = start; j < end; j++) {
        sum += float32[j];
      }
      samples[i] = sum / (end - start);
    }
  } else if (inputRate && inputRate !== targetRate) {
    const ratio = inputRate / targetRate;
    const outLen = Math.max(1, Math.floor(float32.length / ratio));
    samples = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const idx = i * ratio;
      const i0 = Math.floor(idx);
      const i1 = Math.min(float32.length - 1, i0 + 1);
      const frac = idx - i0;
      samples[i] = float32[i0] + (float32[i1] - float32[i0]) * frac;
    }
  }

  const buf = new ArrayBuffer(samples.length * 2);
  const view = new DataView(buf);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }

  const bytes = new Uint8Array(buf);
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function base64Pcm24kToFloat32(base64) {
  const bin = atob(base64);
  const len = bin.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  const view = new DataView(bytes.buffer);
  const sampleCount = Math.floor(len / 2);
  const float32 = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    float32[i] = view.getInt16(i * 2, true) / 32768;
  }
  return float32;
}

/**
 * Start a bidirectional audio conversation session using an Ephemeral Token provisioned by the server.
 */
export function createLiveVoiceClient({
  token,
  model = 'gemini-3.8-live',
  wsUrl,
  outputAudioCtx = null,
  mutedOutput = false,
  onState,
  onTranscript,
  onToolCall,
  onError,
  onClose
}) {
  let ws = null;
  let micStream = null;
  let inputCtx = null;
  let outputCtx = outputAudioCtx || null;
  let outputGain = null;
  let captureNode = null;
  let workletBlobUrl = null;
  let nextPlayTime = 0;
  let speakEndTimer = null;
  let closed = false;
  let setupReady = false;
  const activeSources = new Set();

  let resumePromise = null;
  const pendingChunks = [];

  function ensureOutputCtxRunning() {
    if (!outputCtx) return Promise.resolve(false);
    if (outputCtx.state === 'running') return Promise.resolve(true);
    if (!resumePromise) {
      resumePromise = outputCtx.resume()
        .then(() => outputCtx?.state === 'running')
        .catch((err) => {
          console.warn('[Gemini Live] outputCtx.resume() failed:', err?.message || err);
          return false;
        })
        .finally(() => {
          resumePromise = null;
        });
    }
    return resumePromise;
  }

  function flushPlayback() {
    clearTimeout(speakEndTimer);
    pendingChunks.length = 0;
    for (const src of activeSources) {
      try { src.stop(); } catch (_) {}
    }
    activeSources.clear();
    nextPlayTime = 0;
  }

  function schedulePcm24kChunk(base64Data) {
    if (closed || !outputCtx) return;
    if (outputCtx.state === 'suspended') {
      pendingChunks.push(base64Data);
      ensureOutputCtxRunning().then((ok) => {
        if (closed) return;
        if (!ok) {
          pendingChunks.length = 0;
          console.warn('[Gemini Live] Audio playback skipped: outputCtx remains suspended.');
          return;
        }
        while (pendingChunks.length && !closed) {
          schedulePcm24kChunk(pendingChunks.shift());
        }
      });
      return;
    }
    const samples = base64Pcm24kToFloat32(base64Data);
    if (!samples.length) return;

    const now = outputCtx.currentTime;
    const isFreshTurn = activeSources.size === 0 || nextPlayTime <= now;
    if (isFreshTurn) {
      // Soft 3ms fade-in on fresh stream start to eliminate click/pop artifacts
      const fadeSamples = Math.min(72, samples.length);
      for (let i = 0; i < fadeSamples; i++) {
        samples[i] *= i / fadeSamples;
      }
    }

    const buffer = outputCtx.createBuffer(1, samples.length, 24000);
    buffer.copyToChannel(samples, 0);

    const src = outputCtx.createBufferSource();
    src.buffer = buffer;
    src.connect(outputGain || outputCtx.destination);

    // 140ms turn-start jitter buffer keeps back-to-back PCM chunks gapless over Wi-Fi
    const leadSec = isFreshTurn ? 0.14 : 0.005;
    const startAt = Math.max(now + leadSec, nextPlayTime);
    src.start(startAt);
    nextPlayTime = startAt + buffer.duration;

    activeSources.add(src);
    onState?.({ speaking: true });

    src.onended = () => {
      activeSources.delete(src);
      if (activeSources.size === 0 && !closed) {
        clearTimeout(speakEndTimer);
        speakEndTimer = setTimeout(() => {
          if (activeSources.size === 0 && !closed) {
            onState?.({ speaking: false });
          }
        }, 120);
      }
    };
  }

  async function setupMicCapture() {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('المتصفح لا يدعم الوصول للميكروفون.');
    }

    micStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1
      }
    });

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    // Use device native sampleRate so Windows/Chrome audio drivers avoid 16k/24k clock conflicts;
    // downsampleFloat32ToInt16Base64 converts cleanly from inputCtx.sampleRate -> 16000Hz.
    inputCtx = new AudioCtx();
    if (inputCtx.state === 'suspended') {
      await inputCtx.resume();
    }

    const source = inputCtx.createMediaStreamSource(micStream);
    const zeroGain = inputCtx.createGain();
    zeroGain.gain.value = 0;

    const sendFloatChunk = (chunk) => {
      if (closed || !setupReady || !ws || ws.readyState !== WebSocket.OPEN) return;
      const b64 = downsampleFloat32ToInt16Base64(chunk, inputCtx.sampleRate, 16000);
      if (b64) {
        ws.send(JSON.stringify({
          realtimeInput: {
            audio: { data: b64, mimeType: 'audio/pcm;rate=16000' }
          }
        }));
      }
    };

    if (inputCtx.audioWorklet) {
      try {
        workletBlobUrl = URL.createObjectURL(new Blob([WORKLET_CODE], { type: 'application/javascript' }));
        await inputCtx.audioWorklet.addModule(workletBlobUrl);
        captureNode = new AudioWorkletNode(inputCtx, 'pcm-capture-processor');
        captureNode.port.onmessage = (evt) => sendFloatChunk(evt.data);
        source.connect(captureNode);
        captureNode.connect(zeroGain);
        zeroGain.connect(inputCtx.destination);
        return;
      } catch (_) {
        // Fall through cleanly to ScriptProcessorNode if AudioWorklet fails
      }
    }

    const proc = inputCtx.createScriptProcessor(2048, 1, 1);
    proc.onaudioprocess = (e) => {
      sendFloatChunk(e.inputBuffer.getChannelData(0));
    };
    captureNode = proc;
    source.connect(proc);
    proc.connect(zeroGain);
    zeroGain.connect(inputCtx.destination);
  }

  function stop() {
    if (closed) return;
    closed = true;
    setupReady = false;
    flushPlayback();

    if (ws) {
      try {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }));
        }
        ws.close();
      } catch (_) {}
      ws = null;
    }

    if (captureNode) {
      try { captureNode.disconnect(); } catch (_) {}
      captureNode = null;
    }
    if (workletBlobUrl) {
      try { URL.revokeObjectURL(workletBlobUrl); } catch (_) {}
      workletBlobUrl = null;
    }
    if (micStream) {
      micStream.getTracks().forEach((t) => { try { t.stop(); } catch (_) {} });
      micStream = null;
    }
    if (inputCtx) {
      try { inputCtx.close(); } catch (_) {}
      inputCtx = null;
    }
    if (outputCtx) {
      try { outputCtx.close(); } catch (_) {}
      outputCtx = null;
    }
    onState?.({ connected: false, listening: false, speaking: false });
    onClose?.();
  }

  async function start() {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!outputCtx) {
      try {
        outputCtx = new AudioCtx({ sampleRate: 24000 });
      } catch (_) {
        outputCtx = new AudioCtx();
      }
    }
    if (outputCtx.state === 'suspended') {
      await ensureOutputCtxRunning();
    }
    outputGain = outputCtx.createGain();
    outputGain.gain.value = mutedOutput ? 0 : 1;
    outputGain.connect(outputCtx.destination);

    await setupMicCapture();

    const base = wsUrl || 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained';
    const fullUrl = `${base}?access_token=${encodeURIComponent(token)}`;
    const normalizedModel = model.startsWith('models/') ? model : `models/${model}`;

    await new Promise((resolve, reject) => {
      let settled = false;
      ws = new WebSocket(fullUrl);

      const failBeforeReady = (err) => {
        if (settled) return;
        settled = true;
        stop();
        reject(err);
      };

      const connectTimer = setTimeout(() => {
        failBeforeReady(new Error('انتهى وقت الاتصال بجلسة Gemini Live'));
      }, 9000);

      ws.onopen = () => {
        ws.send(JSON.stringify({ setup: { model: normalizedModel } }));
      };

      ws.onerror = () => {
        if (!setupReady) {
          clearTimeout(connectTimer);
          failBeforeReady(new Error('تعذر الاتصال بخادم Gemini Live'));
        } else {
          onError?.(new Error('انقطع اتصال الصوت المباشر'));
        }
      };

      ws.onclose = (ev) => {
        clearTimeout(connectTimer);
        if (!setupReady) {
          failBeforeReady(new Error(ev.reason || `تم إغلاق الاتصال (${ev.code})`));
          return;
        }
        if (!closed) {
          stop();
        }
      };

      ws.onmessage = async (evt) => {
        let msg;
        try {
          const textData = evt.data instanceof Blob ? await evt.data.text() : evt.data;
          msg = JSON.parse(textData);
        } catch (_) {
          return;
        }

        if (msg.setupComplete && !setupReady) {
          clearTimeout(connectTimer);
          setupReady = true;
          settled = true;
          onState?.({ connected: true, listening: true, speaking: false });
          resolve(true);
          return;
        }

        if (msg.serverContent?.interrupted) {
          flushPlayback();
          onState?.({ speaking: false });
        }

        if (msg.serverContent?.inputTranscription?.text) {
          onTranscript?.('user', msg.serverContent.inputTranscription.text);
        }
        if (msg.serverContent?.outputTranscription?.text) {
          onTranscript?.('model', msg.serverContent.outputTranscription.text);
        }

        const parts = msg.serverContent?.modelTurn?.parts;
        if (Array.isArray(parts)) {
          for (const part of parts) {
            if (part?.inlineData?.data) {
              schedulePcm24kChunk(part.inlineData.data);
            }
          }
        }

        if (msg.toolCall?.functionCalls?.length) {
          const responses = [];
          for (const fc of msg.toolCall.functionCalls) {
            let result;
            try {
              result = await onToolCall?.({ id: fc.id, name: fc.name, args: fc.args || {} });
            } catch (err) {
              result = { ok: false, error: err?.message || 'Execution failed' };
            }
            responses.push({
              id: fc.id,
              name: fc.name,
              response: { result: result || { ok: true } }
            });
          }
          if (ws && ws.readyState === WebSocket.OPEN && !closed) {
            ws.send(JSON.stringify({ toolResponse: { functionResponses: responses } }));
          }
        }
      };
    });
  }

  return {
    start,
    stop,
    isActive: () => setupReady && !closed,
    setMutedOutput(muted) {
      if (outputGain) outputGain.gain.value = muted ? 0 : 1;
    },
    sendText(text) {
      if (!closed && setupReady && ws && ws.readyState === WebSocket.OPEN && text) {
        ws.send(JSON.stringify({ realtimeInput: { text: String(text) } }));
        return true;
      }
      return false;
    },
    pushStateUpdate(summaryText, { urgent = false } = {}) {
      if (closed || !setupReady || !ws || ws.readyState !== WebSocket.OPEN) return false;
      const text = String(summaryText || '').trim();
      if (!text) return false;
      ws.send(JSON.stringify({
        clientContent: {
          turns: [{ role: 'user', parts: [{ text }] }],
          turnComplete: Boolean(urgent)
        }
      }));
      return true;
    }
  };
}
