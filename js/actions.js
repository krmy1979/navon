/* נבון – זרוע הפעולות. נבון מציע פעולה, והמשתמש מאשר בהקשה אחת.
   נבון אף פעם לא מחייג, שולח או קובע בעצמו: הוא רק מכין, והאייפון פותח את האפליקציה המתאימה. */
(function () {
  'use strict';

  const TYPES = ['call', 'sms', 'whatsapp', 'email', 'reminder', 'event'];
  const PATTERN = /\[\[\s*פעולה\s*:\s*(\{[\s\S]*?\})\s*\]\]/g;

  /* מוציא את הפעולות מתוך תשובת המנוע ומחזיר טקסט נקי */
  function parse(raw) {
    const actions = [];
    const text = String(raw).replace(PATTERN, (_, json) => {
      try {
        const a = clean(JSON.parse(json));
        if (a) actions.push(a);
      } catch (e) { /* פעולה לא תקינה – מדלגים */ }
      return '';
    });
    return { text, actions };
  }

  function clean(a) {
    if (!a || TYPES.indexOf(a.type) < 0) return null;
    const s = v => (v == null ? '' : String(v).trim());
    const out = { type: a.type, name: s(a.name), number: phone(a.number), text: s(a.text),
      to: s(a.to), subject: s(a.subject), title: s(a.title), start: s(a.start), end: s(a.end), location: s(a.location) };
    if (out.type === 'call' && !out.number) return null;
    if (out.type === 'email' && out.to && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.to)) out.to = '';
    if (out.type === 'reminder' || out.type === 'event') {
      if (!out.title || !toDate(out.start)) return null;
    }
    return out;
  }

  function phone(v) {
    const p = String(v == null ? '' : v).replace(/[^\d+]/g, '');
    return /^\+?\d{3,15}$/.test(p) ? p : '';
  }
  /* מספר בפורמט בינלאומי בלי פלוס, כפי ש-WhatsApp דורש (050… הופך ל-97250…) */
  function intl(p) {
    if (!p) return '';
    if (p[0] === '+') return p.slice(1);
    if (p[0] === '0') return '972' + p.slice(1);
    return p;
  }
  function toDate(v) {
    const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
    if (!m) return null;
    const d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
    return isNaN(d) ? null : d;
  }

  /* איך הפעולה מוצגת בכרטיס */
  function describe(a) {
    const who = a.name || a.number || a.to;
    const when = d => d.toLocaleString('he-IL', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
    switch (a.type) {
      case 'call': return { icon: 'i-phone', title: 'חיוג אל ' + who, detail: a.name ? a.number : '', cta: 'חייג', ltrDetail: true };
      case 'sms': return { icon: 'i-msg', title: 'הודעה' + (who ? ' אל ' + who : ''), detail: a.text, cta: 'פתח הודעה' };
      case 'whatsapp': return { icon: 'i-msg', title: 'וואטסאפ' + (who ? ' אל ' + who : ''), detail: a.text, cta: 'פתח בוואטסאפ' };
      case 'email': return { icon: 'i-mail', title: 'אימייל' + (who ? ' אל ' + who : ''), detail: (a.subject ? a.subject + '\n' : '') + a.text, cta: 'פתח אימייל' };
      case 'reminder': return { icon: 'i-bell', title: a.title, detail: when(toDate(a.start)), cta: 'הוסף תזכורת ליומן' };
      default: return { icon: 'i-cal', title: a.title, detail: when(toDate(a.start)) + (a.location ? ' · ' + a.location : ''), cta: 'הוסף ליומן' };
    }
  }

  /* הקישור שהאייפון פותח */
  function link(a, calendar) {
    const e = encodeURIComponent;
    switch (a.type) {
      case 'call': return 'tel:' + a.number;
      case 'sms': return 'sms:' + a.number + '&body=' + e(a.text);
      case 'whatsapp': return 'whatsapp://send?' + (a.number ? 'phone=' + intl(a.number) + '&' : '') + 'text=' + e(a.text);
      case 'email': {
        const q = [];
        if (a.subject) q.push('subject=' + e(a.subject));
        if (a.text) q.push('body=' + e(a.text));
        return 'mailto:' + e(a.to).replace(/%40/g, '@') + (q.length ? '?' + q.join('&') : '');
      }
      default:
        return calendar === 'google' ? googleLink(a) : 'data:text/calendar;charset=utf-8,' + e(ics(a));
    }
  }

  function span(a) {
    const start = toDate(a.start);
    const end = toDate(a.end) || new Date(start.getTime() + (a.type === 'reminder' ? 15 : 60) * 60000);
    return [start, end > start ? end : new Date(start.getTime() + 60 * 60000)];
  }
  function stamp(d) {
    const p = n => String(n).padStart(2, '0');
    return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + 'T' + p(d.getHours()) + p(d.getMinutes()) + '00';
  }
  function icsText(s) { return String(s).replace(/\\/g, '\\\\').replace(/([,;])/g, '\\$1').replace(/\r?\n/g, '\\n'); }

  /* קובץ יומן (.ics) – שעה מקומית, עם התראה */
  function ics(a) {
    const [start, end] = span(a);
    const lines = [
      'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Navon//HE', 'CALSCALE:GREGORIAN', 'BEGIN:VEVENT',
      'UID:' + Date.now() + '-' + Math.random().toString(36).slice(2) + '@navon',
      'DTSTAMP:' + stamp(new Date()),
      'DTSTART:' + stamp(start), 'DTEND:' + stamp(end),
      'SUMMARY:' + icsText(a.title)
    ];
    if (a.location) lines.push('LOCATION:' + icsText(a.location));
    lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + icsText(a.title),
      'TRIGGER:' + (a.type === 'reminder' ? 'PT0M' : '-PT30M'), 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR');
    return lines.join('\r\n');
  }
  function googleLink(a) {
    const [start, end] = span(a);
    const e = encodeURIComponent;
    return 'https://calendar.google.com/calendar/render?action=TEMPLATE&text=' + e(a.title) +
      '&dates=' + stamp(start) + '/' + stamp(end) + (a.location ? '&location=' + e(a.location) : '');
  }

  /* מבצע את הפעולה. נקרא רק אחרי אישור של המשתמש: הקשה, או "כן" בקול במצב נהיגה (byVoice).
     באישור קולי אין הקשה, והדפדפן חוסם פתיחת חלון חדש, לכן עוברים לקישור באותו חלון. */
  function run(a, calendar, byVoice) {
    const url = link(a, calendar);
    if ((a.type === 'reminder' || a.type === 'event') && calendar !== 'google') {
      const el = document.createElement('a');
      el.href = url; el.download = 'navon.ics';
      document.body.appendChild(el); el.click(); el.remove();
    } else if (/^https:/.test(url) && !byVoice) {
      window.open(url, '_blank', 'noopener');
    } else {
      window.location.href = url;
    }
  }

  window.NavonActions = { parse, describe, link, ics, run, phone };
})();
