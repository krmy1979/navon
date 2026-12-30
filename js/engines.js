/* נבון – המנועים. כל מנוע יודע: לרשום מודלים, לענות לשיחה, ואם אפשר – לתמלל הקלטה.
   כדי להוסיף מנוע חדש (למשל המודל המקומי על ה-Legion) מוסיפים כאן אובייקט נוסף באותו מבנה. */
(function () {
  'use strict';

  const TIMEOUT_MS = 30000;

  async function call(url, options) {
    let res;
    /* מנוע שלא עונה תוך 30 שניות נחשב "לא עונה", כדי שנבון יוכל לעבור למודל אחר במקום להיתקע */
    const ctl = window.AbortController ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), TIMEOUT_MS) : null;
    try {
      res = await fetch(url, ctl ? Object.assign({}, options, { signal: ctl.signal }) : options);
    } catch (e) {
      if (e && e.name === 'AbortError') throw new EngineError('timeout', 'המנוע לא ענה בזמן. נסה שוב בעוד רגע.');
      throw new EngineError('network', 'אין חיבור לאינטרנט, או שהשרת לא זמין כרגע.');
    } finally {
      if (timer) clearTimeout(timer);
    }
    let data = null;
    try { data = await res.json(); } catch (e) { /* גוף ריק */ }
    if (!res.ok) {
      const detail = (data && (data.error && (data.error.message || data.error))) || '';
      throw new EngineError(kindOf(res.status), messageFor(res.status), String(detail).slice(0, 300));
    }
    return data;
  }

  function kindOf(status) {
    if (status === 401 || status === 403) return 'key';
    if (status === 400) return 'request';
    if (status === 404) return 'model';
    if (status === 429) return 'quota';
    return 'server';
  }
  function messageFor(status) {
    switch (kindOf(status)) {
      case 'key': return 'המפתח לא התקבל. בדוק בהגדרות שהדבקת אותו במלואו.';
      case 'request': return 'המנוע דחה את הבקשה. בדוק את המפתח והמודל בהגדרות.';
      case 'model': return 'המודל שנבחר לא זמין. בחר מודל אחר בהגדרות.';
      case 'quota': return 'נגמרה המכסה החינמית לרגע זה. נסה שוב בעוד דקה, או החלף מודל או מנוע בהגדרות.';
      default: return 'המנוע לא הצליח לענות כרגע. נסה שוב בעוד רגע.';
    }
  }

  class EngineError extends Error {
    constructor(kind, message, detail) { super(message); this.kind = kind; this.detail = detail || ''; }
  }

  /* ---------- Gemini ---------- */
  const GEMINI = 'https://generativelanguage.googleapis.com/v1beta';
  const gemini = {
    id: 'gemini',
    label: 'Gemini',
    hint: 'ברירת המחדל. העברית הטובה ביותר מבין המנועים החינמיים.',
    keyUrl: 'https://aistudio.google.com/apikey',
    keyLabel: 'קבל מפתח חינם ב-Google AI Studio',
    fallbackModel: 'gemini-flash-latest',
    canTranscribe: true,

    async listModels(key) {
      const data = await call(GEMINI + '/models?pageSize=200', { headers: { 'x-goog-api-key': key } });
      return (data.models || [])
        .filter(m => (m.supportedGenerationMethods || []).includes('generateContent'))
        .map(m => m.name.replace(/^models\//, ''))
        .filter(n => /^gemini/.test(n) && !/(embedding|image|tts|audio|live|vision|robotics|computer)/.test(n));
    },
    pickDefault(models) {
      const plain = models.filter(n => /flash/.test(n) && !/(lite|preview|exp|thinking|latest)/.test(n));
      const pool = plain.length ? plain : models.filter(n => /flash/.test(n));
      return byVersionDesc(pool)[0] || models[0] || this.fallbackModel;
    },
    canSearchWeb: true,
    /* web=true מוסיף לנבון חיפוש בגוגל דרך Gemini. אם המפתח או המודל לא מאפשרים חיפוש, עונים בלי אינטרנט ומסמנים זאת. */
    async chat({ key, model, system, messages, web }) {
      const body = {
        systemInstruction: { parts: [{ text: system }] },
        contents: messages.map(m => ({ role: m.role === 'user' ? 'user' : 'model', parts: [{ text: m.text }] }))
      };
      const post = b => call(GEMINI + '/models/' + encodeURIComponent(model) + ':generateContent', {
        method: 'POST',
        headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
        body: JSON.stringify(b)
      });
      if (!web) return { text: geminiText(await post(body)), sources: [] };
      let data;
      try {
        data = await post(Object.assign({}, body, { tools: [{ google_search: {} }] }));
      } catch (err) {
        if (err.kind === 'network' || err.kind === 'key') throw err;
        return { text: geminiText(await post(body)), sources: [], webFailed: err.kind || 'server' };
      }
      return { text: geminiText(data), sources: geminiSources(data) };
    },
    async transcribe({ key, model, blob }) {
      const body = {
        contents: [{ role: 'user', parts: [
          { inlineData: { mimeType: cleanMime(blob.type), data: await toBase64(blob) } },
          { text: 'תמלל את ההקלטה מילה במילה, בשפה שבה היא נאמרה. החזר רק את התמלול, בלי שום תוספת.' }
        ] }]
      };
      const data = await call(GEMINI + '/models/' + encodeURIComponent(model) + ':generateContent', {
        method: 'POST',
        headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      return geminiText(data);
    }
  };

  function geminiText(data) {
    const cand = data && data.candidates && data.candidates[0];
    const parts = (cand && cand.content && cand.content.parts) || [];
    const text = parts.filter(p => !p.thought).map(p => p.text || '').join('').trim();
    if (!text) throw new EngineError('empty', 'המנוע החזיר תשובה ריקה. נסה לנסח אחרת.');
    return text;
  }

  /* המקורות שגוגל החזיר לחיפוש: כותרת האתר וקישור */
  function geminiSources(data) {
    const cand = data && data.candidates && data.candidates[0];
    const chunks = (cand && cand.groundingMetadata && cand.groundingMetadata.groundingChunks) || [];
    const seen = {}, out = [];
    chunks.forEach(c => {
      const w = c && c.web;
      if (!w || !/^https:\/\//.test(w.uri || '') || seen[w.title || w.uri]) return;
      seen[w.title || w.uri] = true;
      out.push({ title: String(w.title || 'מקור').slice(0, 80), url: w.uri });
    });
    return out.slice(0, 5);
  }

  /* ---------- מנועים בפורמט OpenAI (Groq, OpenRouter, ובעתיד מודל מקומי) ---------- */
  function openAiStyle(cfg) {
    return Object.assign({
      async chat({ key, model, system, messages }) {
        const data = await call(cfg.base + '/chat/completions', {
          method: 'POST',
          headers: { 'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model,
            messages: [{ role: 'system', content: system }]
              .concat(messages.map(m => ({ role: m.role === 'user' ? 'user' : 'assistant', content: m.text })))
          })
        });
        const text = (((data.choices || [])[0] || {}).message || {}).content;
        if (!text || !String(text).trim()) throw new EngineError('empty', 'המנוע החזיר תשובה ריקה. נסה לנסח אחרת.');
        return String(text).trim();
      }
    }, cfg);
  }

  const groq = openAiStyle({
    id: 'groq',
    label: 'Groq',
    hint: 'מודלים בקוד פתוח, מהירים מאוד. העברית פחות טובה מ-Gemini.',
    base: 'https://api.groq.com/openai/v1',
    keyUrl: 'https://console.groq.com/keys',
    keyLabel: 'קבל מפתח חינם ב-Groq',
    fallbackModel: 'llama-3.3-70b-versatile',
    canTranscribe: true,
    async listModels(key) {
      const data = await call(this.base + '/models', { headers: { 'Authorization': 'Bearer ' + key } });
      return (data.data || []).map(m => m.id)
        .filter(n => !/(whisper|guard|tts|orpheus|safeguard)/i.test(n)).sort();
    },
    pickDefault(models) {
      return models.find(n => n === this.fallbackModel) || models.find(n => /70b|120b/.test(n)) || models[0] || this.fallbackModel;
    },
    async transcribe({ key, blob }) {
      const form = new FormData();
      const ext = /mp4|m4a|aac/.test(blob.type) ? 'm4a' : (/ogg/.test(blob.type) ? 'ogg' : 'webm');
      form.append('file', blob, 'speech.' + ext);
      form.append('model', 'whisper-large-v3');
      const data = await call(this.base + '/audio/transcriptions', {
        method: 'POST', headers: { 'Authorization': 'Bearer ' + key }, body: form
      });
      return String(data.text || '').trim();
    }
  });

  const openrouter = openAiStyle({
    id: 'openrouter',
    label: 'OpenRouter',
    hint: 'מפתח אחד להרבה מודלים פתוחים. המודלים החינמיים מסומנים free.',
    base: 'https://openrouter.ai/api/v1',
    keyUrl: 'https://openrouter.ai/keys',
    keyLabel: 'קבל מפתח ב-OpenRouter',
    fallbackModel: 'openrouter/free',
    canTranscribe: false,
    async listModels() {
      const data = await call(this.base + '/models', {});
      const free = (data.data || []).map(m => m.id).filter(n => /:free$/.test(n)).sort();
      return ['openrouter/free'].concat(free);
    },
    pickDefault() { return 'openrouter/free'; }
  });

  /* ---------- עזרים ---------- */
  function byVersionDesc(names) {
    const ver = n => { const m = n.match(/(\d+(?:\.\d+)?)/); return m ? parseFloat(m[1]) : 0; };
    return names.slice().sort((a, b) => ver(b) - ver(a) || a.length - b.length);
  }
  function cleanMime(type) { return (type || 'audio/mp4').split(';')[0]; }
  function toBase64(blob) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result).split(',')[1]);
      r.onerror = () => reject(new EngineError('audio', 'לא הצלחתי לקרוא את ההקלטה.'));
      r.readAsDataURL(blob);
    });
  }

  /* מודלים חלופיים באותו מנוע, למקרה שהמודל הרגיל לא עונה (מכסה שנגמרה, עומס, מודל שהוסר) */
  function alternates(engine, models, current) {
    models = models || [];
    let pool = [];
    if (engine.id === 'gemini') {
      pool = byVersionDesc(models.filter(n => /flash/.test(n) && !/(preview|exp|thinking)/.test(n)))
        .concat(['gemini-flash-latest', 'gemini-flash-lite-latest']);
    } else if (engine.id === 'groq') {
      pool = models.filter(n => /(70b|120b|versatile|instant)/.test(n)).concat([engine.fallbackModel]);
    } else {
      pool = [engine.fallbackModel];
    }
    const out = [];
    pool.forEach(n => { if (n && n !== current && out.indexOf(n) < 0) out.push(n); });
    return out.slice(0, 3);
  }

  window.NavonEngines = { list: [gemini, groq, openrouter], byId: { gemini, groq, openrouter }, EngineError, alternates };
})();
