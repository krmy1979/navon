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
  let actx = null;        // נפתח בהקשה הראשונה, ומשמש לזיהוי "סיימת לדבר"
  let vadTimer = null;
  let keepMic = false;    // במצב נהיגה המיקרופון נשאר פתוח בין משפט למשפט, כדי שהאייפון לא יבקש אישור בכל פעם
  let held = null;
  let dropNext = false;   // ההקלטה הנוכחית בוטלה (למשל המשתמש הקיש על כפתור) ולא תישלח
  let patience = 9000;    // כמה זמן מחכים לתחילת דיבור לפני שמפסיקים להקשיב

  function micLive(s) { return !!(s && s.getAudioTracks().some(t => t.readyState === 'live')); }
  function releaseMic() {
    if (held) { try { held.getTracks().forEach(t => t.stop()); } catch (e) {} }
    held = null;
  }

  /* אחרי הקשה אחת של המשתמש אפשר למדוד את עוצמת הקול מהמיקרופון, וכך לעצור את ההקלטה לבד. */
  function canAutoStop() { return !!(actx && actx.state === 'running'); }

  const Voice = {
    get listening() { return active; },
    /* true כשההקלטה נעצרת לבד בסוף הדיבור (בלי הקשה שנייה) */
    get autoStop() { return canAutoStop(); },
    /* hold(true): משאיר את המיקרופון פתוח לכל השיחה (אישור אחד בלבד). hold(false): משחרר אותו. */
    /* עוצר להקשיב וזורק את מה שהוקלט, בלי לשלוח אותו */
    cancel() { if (active) { dropNext = true; this.stop(); } },
    hold(on) { keepMic = !!on; if (!keepMic && !active) releaseMic(); },
    rest() { if (!active) releaseMic(); },
    set patience(ms) { patience = Math.max(3000, Math.min(60000, ms | 0)); },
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
      try {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (AC && !actx) actx = new AC();
        if (actx && actx.state === 'suspended') actx.resume().catch(() => {});
      } catch (e) {}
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
      stream = micLive(held) ? held : await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (e) {
      h.onError('אין הרשאה למיקרופון. אשר אותה בהגדרות האייפון.'); h.onEnd(); return;
    }
    if (keepMic) held = stream; else if (held && held !== stream) releaseMic();
    stream.getAudioTracks().forEach(t => { t.enabled = true; });
    /* אם מדידת הקול נרדמה (קורה באייפון), מנסים להעיר אותה לרגע קצר לפני שמוותרים על עצירה אוטומטית */
    if (actx && actx.state !== 'running') {
      try { await Promise.race([actx.resume(), new Promise(r => setTimeout(r, 400))]); } catch (e) {}
    }
    const type = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg'].find(t => MediaRecorder.isTypeSupported(t));
    const chunks = [];
    recorder = type ? new MediaRecorder(stream, { mimeType: type }) : new MediaRecorder(stream);
    recorder.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
    let silent = false;     // לא נשמע דיבור בכלל: לא שולחים הקלטה ריקה לתמלול
    let watch = null;
    recorder.onstop = () => {
      active = false;
      if (vadTimer) { clearInterval(vadTimer); vadTimer = null; }
      if (watch) { try { watch.disconnect(); } catch (e) {} }
      if (keepMic && held === stream) stream.getAudioTracks().forEach(t => { t.enabled = false; });
      else { stream.getTracks().forEach(t => t.stop()); if (held === stream) held = null; }
      const blob = new Blob(chunks, { type: recorder.mimeType || type || 'audio/mp4' });
      recorder = null; stream = null;
      const dropped = dropNext; dropNext = false;
      if (dropped) h.onError('');
      else if (silent) { if (h.onSilent) h.onSilent(); else h.onError(''); }
      else if (blob.size > 1200) h.onBlob(blob); else h.onError('');
      h.onEnd();
    };
    dropNext = false;
    recorder.start();
    active = true;
    if (canAutoStop()) watch = watchForSilence(stream, kind => { silent = kind === 'silent'; Voice.stop(); });
  }

  /* מודד את עוצמת הקול כל עשירית שנייה. אחרי שנשמע דיבור ואז כשנייה וחצי של שקט – עוצר.
     אם לא נשמע דיבור בכלל במשך זמן ההמתנה (patience) – עוצר ומסמן "שקט". אף הקלטה לא נמשכת יותר מדקה. */
  function watchForSilence(mediaStream, done) {
    let src, an;
    try {
      src = actx.createMediaStreamSource(mediaStream);
      an = actx.createAnalyser(); an.fftSize = 1024;
      src.connect(an);
    } catch (e) { return null; }
    const buf = new Uint8Array(an.fftSize);
    const t0 = Date.now();
    let noise = 0, samples = 0, voiceMs = 0, lastVoice = 0, heard = false;
    vadTimer = setInterval(() => {
      an.getByteTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) { const v = (buf[i] - 128) / 128; sum += v * v; }
      const level = Math.sqrt(sum / buf.length);
      const now = Date.now() - t0;
      if (now < 350) { noise += level; samples++; return; }        // רעש הרקע (למשל ברכב)
      const floor = Math.min(samples ? noise / samples : 0.01, 0.05);
      if (level > Math.max(0.02, floor * 2.8)) {
        voiceMs += 100; lastVoice = now;
        if (voiceMs >= 300) heard = true;
      } else if (!heard) voiceMs = Math.max(0, voiceMs - 50);
      if (heard && now - lastVoice > 1500) done('spoke');
      else if (!heard && now > patience) done('silent');
      else if (now > 60000) done('spoke');
    }, 100);
    return src;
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
