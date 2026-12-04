/**
 * Spoken Voice Output Player (Gemini Interactions API WAV audio with instant Web Speech API fallback)
 */

let currentAudio = null;
let currentAudioUrl = null;
let activeFinishHandler = null;
let isPlayingAudio = false;
let unlockedAudio = null;

// 1-sample silent WAV to synchronously unlock HTML5 Audio autoplay inside a user gesture
const SILENT_WAV_URI = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

export function unlockAudioPlayback() {
  try {
    if (typeof Audio === 'undefined') return;
    if (!unlockedAudio) {
      unlockedAudio = new Audio();
      unlockedAudio.preload = 'auto';
    }
    if (!isPlayingAudio) {
      unlockedAudio.src = SILENT_WAV_URI;
      unlockedAudio.volume = 0;
      const p = unlockedAudio.play();
      if (p && typeof p.then === 'function') {
        p.then(() => {
          if (!isPlayingAudio && unlockedAudio) {
            unlockedAudio.pause();
            unlockedAudio.volume = 1;
          }
        }).catch(() => {});
      }
    }
  } catch (_) {}
}

export function isSpeaking() {
  return isPlayingAudio || Boolean(
    (currentAudio && !currentAudio.paused && !currentAudio.ended) ||
    (typeof window !== 'undefined' && window.speechSynthesis && window.speechSynthesis.speaking)
  );
}

export function stopSpeaking() {
  isPlayingAudio = false;
  if (currentAudio) {
    try {
      currentAudio.pause();
      currentAudio.src = '';
    } catch (_) {}
    currentAudio = null;
  }
  if (currentAudioUrl) {
    try {
      URL.revokeObjectURL(currentAudioUrl);
    } catch (_) {}
    currentAudioUrl = null;
  }
  try {
    if (window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }
  } catch (_) {}
  if (activeFinishHandler) {
    const fn = activeFinishHandler;
    activeFinishHandler = null;
    try { fn(); } catch (_) {}
  }
}

function speakViaBrowserTts(text, lang = 'ar-EG', { onStart, onEnd } = {}) {
  try {
    const synth = window.speechSynthesis;
    if (!synth || !text) {
      onEnd?.();
      return false;
    }

    synth.cancel();
    const utter = new SpeechSynthesisUtterance(String(text));
    const isArabic = /[\u0600-\u06FF]/.test(text);
    utter.lang = isArabic ? 'ar-EG' : (lang || 'en-US');
    utter.rate = 1.05;
    utter.pitch = 1.0;

    const voices = synth.getVoices ? synth.getVoices() : [];
    const targetPrefix = isArabic ? 'ar' : 'en';
    const preferred = voices.find((v) => v.lang?.toLowerCase().startsWith(isArabic ? 'ar-eg' : 'en-us'))
      || voices.find((v) => v.lang?.toLowerCase().startsWith(targetPrefix));
    if (preferred) utter.voice = preferred;

    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      activeFinishHandler = null;
      onEnd?.();
    };
    activeFinishHandler = finish;

    utter.onstart = () => onStart?.();
    utter.onend = finish;
    utter.onerror = finish;

    onStart?.();
    synth.speak(utter);

    // Safety guard: browsers occasionally drop onend on long utterances
    setTimeout(finish, Math.min(14000, Math.max(3000, String(text).length * 110)));
    return true;
  } catch (_) {
    onEnd?.();
    return false;
  }
}

function base64ToBlob(base64, mimeType) {
  const bin = atob(base64);
  const len = bin.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType || 'audio/wav' });
}

/**
 * Play Gemini WAV reply if provided.
 * Only falls back to browser SpeechSynthesis when `allowBrowserTts` is explicitly true.
 */
export function playSpokenReply({ audioBase64, mimeType, text, lang = 'ar-EG', allowBrowserTts = false, onStart, onEnd } = {}) {
  stopSpeaking();

  if (audioBase64) {
    try {
      isPlayingAudio = true;
      const blob = base64ToBlob(audioBase64, mimeType || 'audio/wav');
      const url = URL.createObjectURL(blob);
      const audio = unlockedAudio || new Audio();
      audio.pause();
      audio.volume = 1;
      audio.src = url;
      currentAudio = audio;
      currentAudioUrl = url;

      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        isPlayingAudio = false;
        if (currentAudio === audio) currentAudio = null;
        if (currentAudioUrl === url) {
          URL.revokeObjectURL(url);
          currentAudioUrl = null;
        }
        activeFinishHandler = null;
        onEnd?.();
      };
      activeFinishHandler = finish;

      audio.onended = finish;
      audio.onerror = (ev) => {
        console.warn('[Voice TTS] Audio element playback error:', ev?.message || audio.error?.message || 'unknown');
        finish();
        if (allowBrowserTts && text) speakViaBrowserTts(text, lang, { onStart, onEnd });
      };

      onStart?.();
      const playPromise = audio.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch((err) => {
          console.warn('[Voice TTS] audio.play() blocked or failed:', err?.message || err);
          finish();
          if (allowBrowserTts && text) speakViaBrowserTts(text, lang, { onStart, onEnd });
        });
      }
      return true;
    } catch (err) {
      console.warn('[Voice TTS] Failed to decode/play WAV reply:', err?.message || err);
      stopSpeaking();
    }
  }

  if (allowBrowserTts && text) {
    return speakViaBrowserTts(text, lang, { onStart, onEnd });
  }
  if (text && !audioBase64) {
    console.warn('[Voice TTS] No audioBase64 returned and browserTtsFallback is disabled; reply skipped silently.');
  }
  onEnd?.();
  return false;
}
