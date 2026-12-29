/* נבון לאייפון – לוגיקת האפליקציה: מצב, שיחה, זיכרון, הגדרות ומצב נהיגה. */
(function () {
  'use strict';

  const Engines = window.NavonEngines;
  const Voice = window.NavonVoice;
  const $ = id => document.getElementById(id);
  const STORE = 'navon.v1';
  const CONTEXT_MESSAGES = 24;

  /* ---------- מצב שמור באייפון ---------- */
  const defaults = { name: 'רונן', engine: 'gemini', keys: {}, models: {}, modelLists: {}, speak: false, memory: [], chat: [] };
  let state = load();
  let busy = false;
  let driveOn = false;
  let wakeLock = null;

  function load() {
    try { return Object.assign({}, defaults, JSON.parse(localStorage.getItem(STORE) || '{}')); }
    catch (e) { return Object.assign({}, defaults); }
  }
  function save() {
    try { localStorage.setItem(STORE, JSON.stringify(state)); }
    catch (e) { setStatus('האחסון באייפון מלא. מחק שיחות ישנות דרך "שיחה חדשה".'); }
  }
  const engine = () => Engines.byId[state.engine] || Engines.list[0];
  const key = () => (state.keys[state.engine] || '').trim();

  /* ---------- ההנחיות של נבון ---------- */
  function systemPrompt() {
    const now = new Date();
    const date = now.toLocaleDateString('he-IL', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    const time = now.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' });
    const mem = state.memory.length ? state.memory.map(m => '- ' + m.text).join('\n') : '(עדיין ריק)';
    return [
      'אתה נבון, עוזר אישי בעברית של ' + (state.name || 'המשתמש') + '. אתה פועל מתוך האייפון שלו.',
      'ענה בעברית פשוטה, חמה וקצרה. הוא שומע אותך לעתים קרובות בקול, לכן העדף משפטים קצרים ובלי טבלאות.',
      'אם אינך יודע משהו או שאינך בטוח, אמור זאת. אל תמציא עובדות, מספרים או שעות.',
      'אין לך כרגע גישה לדואר, ליומן, לטלפון או לאינטרנט. אם מבקשים פעולה כזו, אמור שעוד לא חיברו לך אותה והצע מה כן אפשר לעשות עכשיו.',
      'היום ' + date + ', השעה ' + time + '.',
      '',
      'זיכרון: אלה הדברים שאתה זוכר עליו:',
      mem,
      '',
      'כשהוא מבקש שתזכור משהו, או מספר עובדה קבועה וחשובה על עצמו, הוסף בסוף התשובה שורה נפרדת בדיוק בתבנית:',
      '[[זכור: העובדה במשפט קצר אחד]]',
      'אל תשמור כך סיסמאות, מספרי כרטיס אשראי, פרטי חשבון בנק או מספרי זהות. אל תזכיר את התבנית עצמה בתשובה.'
    ].join('\n');
  }

  /* ---------- תצוגת השיחה ---------- */
  const thread = $('thread');

  function render() {
    thread.innerHTML = '';
    if (!state.chat.length) { thread.appendChild(helloView()); return; }
    state.chat.forEach(m => thread.appendChild(messageView(m)));
    scrollDown(false);
  }

  function helloView() {
    const el = document.createElement('section');
    el.className = 'hello';
    const hasKey = !!key();
    el.innerHTML =
      '<svg class="hello-mark" aria-hidden="true"><use href="#mark"/></svg>' +
      '<h1>שלום, ' + esc(state.name || 'רונן') + '</h1>';
    if (!hasKey) {
      const e = engine();
      const box = document.createElement('div');
      box.className = 'setup';
      box.innerHTML =
        '<p style="color:var(--text);margin:0 0 12px"><strong>צעד אחד לפני שמתחילים</strong></p>' +
        '<ol><li>פתח את <a class="link" target="_blank" rel="noopener" href="' + e.keyUrl + '"><bdi>' + e.keyUrl.replace('https://', '') + '</bdi></a> וצור מפתח חינמי.</li>' +
        '<li>העתק את המפתח.</li><li>הדבק אותו כאן בהגדרות.</li></ol>';
      const b = document.createElement('button');
      b.className = 'btn'; b.textContent = 'פתח את ההגדרות';
      b.onclick = () => openSheet('settings');
      box.appendChild(b);
      el.appendChild(box);
      return el;
    }
    const p = document.createElement('p');
    p.textContent = 'אני כאן. כתוב לי או הקש על המיקרופון.';
    el.appendChild(p);
    const list = document.createElement('div');
    list.className = 'starters';
    ['תזכור שביום חמישי בערב יש לי אספת הורים', 'עזור לי לנסח הודעה קצרה ומנומסת למורה', 'תסביר לי בפשטות מה ההבדל בין ריבית לריבית דריבית']
      .forEach(t => {
        const b = document.createElement('button');
        b.className = 'starter'; b.textContent = t;
        b.onclick = () => send(t);
        list.appendChild(b);
      });
    el.appendChild(list);
    return el;
  }

  function messageView(m) {
    const el = document.createElement('article');
    if (m.role === 'user') {
      el.className = 'msg user'; el.dir = 'auto'; el.textContent = m.text;
      return el;
    }
    el.className = 'msg bot' + (m.error ? ' err' : '');
    el.innerHTML = '<svg class="dot" aria-hidden="true"><use href="#mark"/></svg><div class="body" dir="auto"></div>';
    const body = el.querySelector('.body');
    body.innerHTML = markdown(m.text);
    const tools = document.createElement('div');
    tools.className = 'msg-tools';
    (m.saved || []).forEach(() => {
      const c = document.createElement('span');
      c.className = 'chip'; c.textContent = 'נשמר בזיכרון';
      tools.appendChild(c);
    });
    if (m.error) {
      const r = document.createElement('button');
      r.className = 'retry'; r.textContent = 'נסה שוב';
      r.onclick = retry;
      tools.appendChild(r);
    } else if (window.speechSynthesis) {
      const s = document.createElement('button');
      s.className = 'mini-btn'; s.setAttribute('aria-label', 'הקרא בקול');
      s.innerHTML = '<svg><use href="#i-speaker"/></svg>';
      s.onclick = () => Voice.speak(m.text);
      tools.appendChild(s);
    }
    if (tools.children.length) body.appendChild(tools);
    return el;
  }

  function typingView() {
    const el = document.createElement('article');
    el.className = 'msg bot'; el.id = 'typing';
    el.innerHTML = '<svg class="dot" aria-hidden="true"><use href="#mark"/></svg><div class="typing" aria-label="נבון חושב"><i></i><i></i><i></i></div>';
    return el;
  }
  function scrollDown(smooth) {
    requestAnimationFrame(() => thread.scrollTo({ top: thread.scrollHeight, behavior: smooth === false ? 'auto' : 'smooth' }));
  }

  /* ---------- עיצוב טקסט בטוח ---------- */
  function esc(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function inline(s) {
    return esc(s)
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  }
  function markdown(text) {
    const out = [];
    const blocks = String(text).split(/```/);
    blocks.forEach((block, i) => {
      if (i % 2) { out.push('<pre><code>' + esc(block.replace(/^[a-zA-Z0-9]*\n/, '')) + '</code></pre>'); return; }
      let list = null;
      const close = () => { if (list) { out.push('</' + list + '>'); list = null; } };
      block.split(/\n/).forEach(line => {
        const ul = line.match(/^\s*[-*•]\s+(.*)/);
        const ol = line.match(/^\s*\d+[.)]\s+(.*)/);
        if (ul || ol) {
          const want = ul ? 'ul' : 'ol';
          if (list !== want) { close(); out.push('<' + want + '>'); list = want; }
          out.push('<li>' + inline((ul || ol)[1]) + '</li>');
        } else if (line.trim()) {
          close();
          out.push('<p>' + inline(line.replace(/^#+\s*/, '')) + '</p>');
        } else close();
      });
      close();
    });
    return out.join('');
  }

  /* ---------- שליחה וקבלת תשובה ---------- */
  async function ensureModel() {
    const e = engine();
    if (state.models[e.id]) return state.models[e.id];
    try {
      const list = await e.listModels(key());
      state.modelLists[e.id] = list;
      state.models[e.id] = e.pickDefault(list);
    } catch (err) {
      state.models[e.id] = e.fallbackModel;
    }
    save();
    return state.models[e.id];
  }

  async function send(text, opts) {
    text = String(text || '').trim();
    if (!text || busy) return;
    if (!key()) { openSheet('settings'); return; }
    Voice.hush();
    if (!(opts && opts.again)) {
      state.chat.push({ role: 'user', text });
      save();
    }
    input.value = ''; fit(); syncSend();
    render();
    busy = true; syncSend();
    thread.appendChild(typingView()); scrollDown();
    setDrive('thinking', text);

    let reply;
    try {
      const model = await ensureModel();
      const history = state.chat.filter(m => !m.error).slice(-CONTEXT_MESSAGES).map(m => ({ role: m.role, text: m.text }));
      const raw = await engine().chat({ key: key(), model, system: systemPrompt(), messages: history });
      const parsed = takeMemories(raw);
      reply = { role: 'bot', text: parsed.text || 'שמרתי.', saved: parsed.saved };
    } catch (err) {
      reply = { role: 'bot', text: (err && err.message) || 'משהו השתבש. נסה שוב.', error: true };
    }
    busy = false;
    state.chat.push(reply);
    save();
    render(); scrollDown(); syncSend();
    if (reply.saved && reply.saved.length) renderMemory();

    if (driveOn) {
      setDrive('speaking', reply.text);
      Voice.speak(reply.text, () => { if (driveOn) { setDrive('idle'); if (Voice.mode(engine().canTranscribe) === 'browser' && !reply.error) listen(); } });
    } else if (state.speak && !reply.error) {
      Voice.speak(reply.text);
    }
  }

  function retry() {
    if (busy) return;
    while (state.chat.length && state.chat[state.chat.length - 1].role !== 'user') state.chat.pop();
    const last = state.chat[state.chat.length - 1];
    if (last) send(last.text, { again: true });
  }

  function takeMemories(raw) {
    const saved = [];
    const text = String(raw).replace(/\[\[\s*זכור\s*:\s*([^\]]+?)\s*\]\]/g, (_, fact) => {
      if (addMemory(fact)) saved.push(fact);
      return '';
    }).replace(/\n{3,}/g, '\n\n').trim();
    return { text, saved };
  }

  /* ---------- זיכרון ---------- */
  function addMemory(text) {
    text = String(text || '').trim();
    if (!text || state.memory.some(m => m.text === text)) return false;
    state.memory.push({ id: Date.now() + '-' + Math.random().toString(36).slice(2, 7), text });
    save();
    return true;
  }
  function renderMemory() {
    const list = $('memList');
    list.innerHTML = '';
    state.memory.forEach(m => {
      const li = document.createElement('li');
      const span = document.createElement('span');
      span.dir = 'auto'; span.textContent = m.text;
      const del = document.createElement('button');
      del.className = 'icon-btn'; del.setAttribute('aria-label', 'מחק מהזיכרון');
      del.innerHTML = '<svg><use href="#i-trash"/></svg>';
      del.onclick = () => { state.memory = state.memory.filter(x => x.id !== m.id); save(); renderMemory(); };
      li.append(span, del);
      list.appendChild(li);
    });
    $('memEmpty').hidden = state.memory.length > 0;
  }

  /* ---------- הגדרות ---------- */
  function renderSettings() {
    const e = engine();
    $('setName').value = state.name;
    $('setSpeak').checked = !!state.speak;
    document.querySelectorAll('#engineSeg button').forEach(b => b.classList.toggle('is-on', b.dataset.engine === e.id));
    $('engineHint').textContent = e.hint;
    $('setKey').value = state.keys[e.id] || '';
    const link = $('keyLink');
    link.href = e.keyUrl; link.textContent = e.keyLabel;
    $('testResult').textContent = ''; $('testResult').className = 'result';
    fillModels();
    if (key() && !(state.modelLists[e.id] || []).length) refreshModels();
  }

  function fillModels() {
    const e = engine();
    const sel = $('setModel');
    const list = (state.modelLists[e.id] || []).slice();
    const current = state.models[e.id] || '';
    if (current && !list.includes(current)) list.unshift(current);
    sel.innerHTML = '';
    if (!list.length) {
      const o = document.createElement('option');
      o.value = ''; o.textContent = key() ? '…' : '—';
      sel.appendChild(o);
      $('modelHint').textContent = key() ? 'טוען את רשימת המודלים…' : 'הרשימה תופיע אחרי שתדביק מפתח.';
      return;
    }
    list.forEach(n => {
      const o = document.createElement('option');
      o.value = n; o.textContent = n; o.selected = n === current;
      sel.appendChild(o);
    });
    $('modelHint').textContent = 'נבון בחר את המודל המתאים. אפשר להחליף אם מופיעה הודעת מכסה.';
  }

  async function refreshModels() {
    const e = engine();
    if (!key() && e.id !== 'openrouter') { fillModels(); return; }
    try {
      const list = await e.listModels(key());
      state.modelLists[e.id] = list;
      if (!state.models[e.id] || !list.includes(state.models[e.id])) state.models[e.id] = e.pickDefault(list);
      save();
      if (engine().id === e.id) fillModels();
    } catch (err) {
      if (engine().id === e.id) $('modelHint').textContent = err.message;
    }
  }

  async function testConnection() {
    const out = $('testResult');
    const btn = $('btnTest');
    if (!key()) { out.className = 'result bad'; out.textContent = 'קודם הדבק מפתח בשדה שלמעלה.'; return; }
    btn.disabled = true; btn.textContent = 'בודק…';
    out.className = 'result'; out.textContent = '';
    try {
      const model = await ensureModel();
      await engine().chat({ key: key(), model, system: 'ענה במילה אחת.', messages: [{ role: 'user', text: 'אמור שלום' }] });
      out.className = 'result ok'; out.textContent = 'החיבור עובד. נבון מוכן.';
      fillModels();
    } catch (err) {
      out.className = 'result bad'; out.textContent = err.message;
    }
    btn.disabled = false; btn.textContent = 'בדוק חיבור';
  }

  /* ---------- תפריט ---------- */
  function openSheet(tab) {
    $('scrim').hidden = false; $('sheet').hidden = false;
    showTab(tab || 'memory');
  }
  function closeSheet() {
    $('scrim').hidden = true; $('sheet').hidden = true;
    render();
  }
  function showTab(tab) {
    document.querySelectorAll('.tab').forEach(t => {
      const on = t.dataset.tab === tab;
      t.classList.toggle('is-on', on); t.setAttribute('aria-selected', on);
    });
    $('panel-memory').hidden = tab !== 'memory';
    $('panel-settings').hidden = tab !== 'settings';
    if (tab === 'memory') renderMemory(); else renderSettings();
  }

  /* ---------- קול ---------- */
  function setStatus(text) {
    const s = $('status');
    s.textContent = text || ''; s.hidden = !text;
  }

  function listen() {
    if (busy) return;
    if (Voice.listening) { Voice.stop(); return; }
    if (!key()) { openSheet('settings'); return; }
    Voice.hush(); Voice.unlock();
    const mode = Voice.mode(engine().canTranscribe);
    const mic = $('btnMic');
    Voice.start(mode, {
      onPartial(t) { input.value = t; fit(); setDrive('listening', t); },
      onFinal(t) { send(t); },
      async onBlob(blob) {
        setStatus('מתמלל…'); setDrive('thinking');
        try {
          const model = await ensureModel();
          const t = await engine().transcribe({ key: key(), model, blob });
          setStatus('');
          if (t) send(t); else setDrive('idle');
        } catch (err) { setStatus(err.message); setDrive('idle'); }
      },
      onError(msg) { if (msg) setStatus(msg); setDrive('idle'); },
      onEnd() {
        mic.classList.remove('is-live');
        mic.innerHTML = '<svg><use href="#i-mic"/></svg>';
        if ($('status').textContent.indexOf('מקשיב') === 0) setStatus('');
      }
    });
    if (Voice.listening || mode === 'record') {
      mic.classList.add('is-live');
      mic.innerHTML = '<svg><use href="#i-stop"/></svg>';
      setStatus(mode === 'record' ? 'מקשיב… הקש שוב כשסיימת' : 'מקשיב…');
      setDrive('listening');
    }
  }

  /* ---------- מצב נהיגה ---------- */
  const driveLabels = { idle: 'הקש ודבר', listening: 'מקשיב…', thinking: 'חושב…', speaking: 'נבון עונה' };
  function setDrive(stateName, text) {
    if (!driveOn) return;
    const d = $('drive');
    d.dataset.state = stateName;
    $('driveLabel').textContent = stateName === 'listening' && Voice.mode(engine().canTranscribe) === 'record' ? 'מקשיב… הקש לסיום' : driveLabels[stateName];
    if (text !== undefined) $('driveText').textContent = text;
    else if (stateName === 'idle') $('driveText').textContent = '';
  }
  async function openDrive() {
    if (!key()) { openSheet('settings'); return; }
    driveOn = true;
    $('drive').hidden = false;
    setDrive('idle', '');
    Voice.unlock();
    try { if (navigator.wakeLock) wakeLock = await navigator.wakeLock.request('screen'); } catch (e) {}
  }
  function closeDrive() {
    driveOn = false;
    Voice.stop(); Voice.hush();
    $('drive').hidden = true;
    if (wakeLock) { try { wakeLock.release(); } catch (e) {} wakeLock = null; }
  }
  function driveTap() {
    const st = $('drive').dataset.state;
    if (st === 'thinking') return;
    if (st === 'speaking') { Voice.hush(); setDrive('idle'); }
    listen();
  }

  /* ---------- שדה הכתיבה ---------- */
  const input = $('input');
  function fit() { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 140) + 'px'; }
  function syncSend() { $('btnSend').disabled = busy || !input.value.trim(); }

  /* ---------- חיבור אירועים ---------- */
  input.addEventListener('input', () => { fit(); syncSend(); });
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && matchMedia('(pointer: fine)').matches) { e.preventDefault(); send(input.value); }
  });
  $('btnSend').onclick = () => { Voice.unlock(); send(input.value); };
  $('btnMic').onclick = listen;
  $('btnMenu').onclick = () => openSheet('memory');
  $('btnCloseSheet').onclick = closeSheet;
  $('scrim').onclick = closeSheet;
  document.querySelectorAll('.tab').forEach(t => t.onclick = () => showTab(t.dataset.tab));
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { if (driveOn) closeDrive(); else if (!$('sheet').hidden) closeSheet(); } });

  $('memForm').onsubmit = e => {
    e.preventDefault();
    if (addMemory($('memInput').value)) { $('memInput').value = ''; renderMemory(); }
  };
  $('btnNewChat').onclick = () => {
    if (!state.chat.length || confirm('להתחיל שיחה חדשה? השיחה הנוכחית תימחק, הזיכרון נשאר.')) {
      state.chat = []; save(); closeSheet();
    }
  };

  $('setName').onchange = e => { state.name = e.target.value.trim(); save(); input.placeholder = placeholder(); };
  $('setSpeak').onchange = e => { state.speak = e.target.checked; save(); if (state.speak) Voice.unlock(); };
  document.querySelectorAll('#engineSeg button').forEach(b => b.onclick = () => { state.engine = b.dataset.engine; save(); renderSettings(); });
  $('setKey').onchange = e => {
    const id = state.engine;
    state.keys[id] = e.target.value.trim();
    state.modelLists[id] = []; delete state.models[id];
    save(); fillModels(); refreshModels();
  };
  $('setModel').onchange = e => { if (e.target.value) { state.models[state.engine] = e.target.value; save(); } };
  $('btnTest').onclick = testConnection;

  $('btnDrive').onclick = openDrive;
  $('btnDriveClose').onclick = closeDrive;
  $('driveBtn').onclick = driveTap;

  function placeholder() { return state.name ? 'מה צריך, ' + state.name + '?' : 'מה צריך?'; }

  /* ---------- הפעלה ---------- */
  input.placeholder = placeholder();
  render();
  syncSend();
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
