/**
 * Spoken Voice Output Player (Gemini Interactions API WAV audio with instant Web Speech API fallback)
 */

let currentAudio = null;
let currentAudioUrl = null;
let activeFinishHandler = null;
let isPlayingAudio = false;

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
      const audio = new Audio(url);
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
      audio.onerror = () => {
        finish();
        if (allowBrowserTts && text) speakViaBrowserTts(text, lang, { onStart, onEnd });
      };

      onStart?.();
      const playPromise = audio.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {
          finish();
          if (allowBrowserTts && text) speakViaBrowserTts(text, lang, { onStart, onEnd });
        });
      }
      return true;
    } catch (_) {
      stopSpeaking();
    }
  }

  if (allowBrowserTts && text) {
    return speakViaBrowserTts(text, lang, { onStart, onEnd });
  }
  onEnd?.();
  return false;
}
