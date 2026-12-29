/* נבון – קול: הקשבה (דיבור לטקסט) והקראה (טקסט לדיבור).
   הקשבה: קודם זיהוי הדיבור של הדפדפן; אם אינו זמין (למשל באפליקציה ממסך הבית) – הקלטה ותמלול דרך המנוע. */
(function () {
  'use strict';

  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const canRecord = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder);

  let recognition = null;
  let recorder = null;
  let stream = null;
  let active = false;

  const Voice = {
    get listening() { return active; },
    mode(engineCanTranscribe) {
      if (SR) return 'browser';
      if (canRecord && engineCanTranscribe) return 'record';
      return 'none';
    },

    /* מתחיל הקשבה. handlers: onPartial(text), onFinal(text), onBlob(blob), onError(message), onEnd() */
    start(mode, handlers) {
      if (active) return;
      if (mode === 'browser') startBrowser(handlers);
      else if (mode === 'record') startRecord(handlers);
      else handlers.onError('הדיבור לא זמין כאן. אפשר להשתמש במיקרופון שבמקלדת האייפון.');
    },
    stop() {
      if (recognition) { try { recognition.stop(); } catch (e) {} }
      if (recorder && recorder.state !== 'inactive') { try { recorder.stop(); } catch (e) {} }
    },

    /* הקראה */
    unlock() {
      if (!window.speechSynthesis) return;
      try { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u); } catch (e) {}
    },
    speak(text, onDone) {
      if (!window.speechSynthesis) { if (onDone) onDone(); return; }
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(forSpeech(text));
      const voice = hebrewVoice();
      if (voice) u.voice = voice;
      u.lang = 'he-IL';
      u.rate = 1;
      let done = false;
      const finish = () => { if (!done) { done = true; if (onDone) onDone(); } };
      u.onend = finish; u.onerror = finish;
      speechSynthesis.speak(u);
    },
    hush() { if (window.speechSynthesis) speechSynthesis.cancel(); }
  };

  function startBrowser(h) {
    recognition = new SR();
    recognition.lang = 'he-IL';
    recognition.interimResults = true;
    recognition.continuous = false;
    let finalText = '';
    let failed = false;
    recognition.onresult = e => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript;
        if (e.results[i].isFinal) finalText += t; else interim += t;
      }
      h.onPartial((finalText + interim).trim());
    };
    recognition.onerror = e => {
      failed = true;
      if (e.error === 'no-speech' || e.error === 'aborted') h.onError('');
      else if (e.error === 'not-allowed' || e.error === 'service-not-allowed') h.onError('אין הרשאה למיקרופון. אשר אותה בהגדרות האייפון: Safari ← מיקרופון.');
      else h.onError('לא הצלחתי לשמוע. נסה שוב.');
    };
    recognition.onend = () => {
      active = false; recognition = null;
      if (!failed && finalText.trim()) h.onFinal(finalText.trim());
      h.onEnd();
    };
    try { recognition.start(); active = true; }
    catch (e) { active = false; h.onError('לא הצלחתי להפעיל את המיקרופון.'); h.onEnd(); }
  }

  async function startRecord(h) {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (e) {
      h.onError('אין הרשאה למיקרופון. אשר אותה בהגדרות האייפון.'); h.onEnd(); return;
    }
    const type = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg'].find(t => MediaRecorder.isTypeSupported(t));
    const chunks = [];
    recorder = type ? new MediaRecorder(stream, { mimeType: type }) : new MediaRecorder(stream);
    recorder.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
    recorder.onstop = () => {
      active = false;
      stream.getTracks().forEach(t => t.stop());
      const blob = new Blob(chunks, { type: recorder.mimeType || type || 'audio/mp4' });
      recorder = null; stream = null;
      if (blob.size > 1200) h.onBlob(blob); else h.onError('');
      h.onEnd();
    };
    recorder.start();
    active = true;
  }

  function hebrewVoice() {
    const voices = speechSynthesis.getVoices() || [];
    return voices.find(v => /^he/i.test(v.lang) && /enhanced|premium/i.test(v.name)) || voices.find(v => /^he/i.test(v.lang)) || null;
  }
  if (window.speechSynthesis) { speechSynthesis.getVoices(); speechSynthesis.onvoiceschanged = () => speechSynthesis.getVoices(); }

  /* מנקה סימני עיצוב כדי שלא יוקראו בקול */
  function forSpeech(text) {
    return String(text)
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/[*_#`>]/g, '')
      .replace(/^\s*[-•]\s+/gm, '')
      .replace(/https?:\/\/\S+/g, 'קישור')
      .trim();
  }

  window.NavonVoice = Voice;
})();
