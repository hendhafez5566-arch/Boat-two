(function () {
  'use strict';
  var script = document.currentScript || document.querySelector('script[data-key][src*="widget.js"]');
  if (!script) return;
  var key = script.getAttribute('data-key');
  if (!key) return;
  var base = script.src.replace(/\/widget\.js.*$/, '');
  var STORE = 'cb_visitor_' + key;
  var st = { open: false, visitorId: null, token: null, lastSeq: 0, cfg: null, started: false, unread: 0, timer: null };

  function readSession() {
    try { return JSON.parse(sessionStorage.getItem(STORE) || 'null'); } catch { return null; }
  }
  function saveSession(data) {
    try { sessionStorage.setItem(STORE, JSON.stringify(data)); } catch { /* Storage may be disabled. */ }
  }

  function uid() {
    var a = new Uint8Array(12);
    (window.crypto || window.msCrypto).getRandomValues(a);
    return Array.prototype.map.call(a, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
  }
  function req(path, method, body) {
    var headers = { 'Content-Type': 'application/json' };
    if (st.token) headers['x-visitor-token'] = st.token;
    return fetch(base + path, { method: method || 'GET', headers: headers, body: body ? JSON.stringify(body) : undefined })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (d) {
          if (!r.ok) {
            var error = new Error(d.message || 'request failed');
            error.status = r.status;
            throw error;
          }
          return d;
        });
      });
  }
  function h(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  var host = h('div');
  document.body.appendChild(host);
  var root = host.attachShadow({ mode: 'open' });
  var ui = {};

  function build(cfg) {
    var side = cfg.position === 'left' ? 'left' : 'right';
    var css =
      ':host{all:initial}' +
      '*{box-sizing:border-box;font-family:system-ui,-apple-system,Segoe UI,Tahoma,sans-serif}' +
      '.launcher{position:fixed;bottom:20px;' + side + ':20px;width:56px;height:56px;border-radius:50%;border:0;cursor:pointer;color:#fff;font-size:26px;background:' + cfg.color + ';box-shadow:0 4px 14px rgba(0,0,0,.25);z-index:2147483646}' +
      '.badge{position:absolute;top:-4px;' + (side === 'left' ? 'right' : 'left') + ':-4px;background:#ef4444;color:#fff;border-radius:10px;font-size:12px;min-width:20px;height:20px;line-height:20px;text-align:center;display:none}' +
      '.panel{position:fixed;bottom:90px;' + side + ':20px;width:360px;max-width:calc(100vw - 24px);height:520px;max-height:calc(100vh - 110px);background:#fff;border-radius:14px;box-shadow:0 8px 30px rgba(0,0,0,.25);display:none;flex-direction:column;overflow:hidden;z-index:2147483647}' +
      '.panel.open{display:flex}' +
      '.head{background:' + cfg.color + ';color:#fff;padding:14px 16px;font-weight:600;display:flex;justify-content:space-between;align-items:center}' +
      '.close{background:none;border:0;color:#fff;font-size:20px;cursor:pointer}' +
      '.msgs{flex:1;overflow-y:auto;padding:12px;background:#f5f6f8;display:flex;flex-direction:column;gap:8px}' +
      '.m{max-width:80%;padding:8px 12px;border-radius:14px;font-size:14px;line-height:1.5;white-space:pre-wrap;word-break:break-word}' +
      '.m.them{align-self:flex-start;background:#fff;color:#111;border:1px solid #e5e7eb}' +
      '.m.me{align-self:flex-end;background:' + cfg.color + ';color:#fff}' +
      '.m img{max-width:100%;border-radius:8px;display:block;margin-bottom:4px}' +
      '.chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px}' +
      '.chip{border:1px solid ' + cfg.color + ';color:' + cfg.color + ';background:#fff;border-radius:16px;padding:5px 12px;font-size:13px;cursor:pointer}' +
      '.chip[disabled]{opacity:.45;cursor:default}' +
      '.sec{font-size:12px;color:#6b7280;width:100%;margin-top:4px}' +
      'form{display:flex;border-top:1px solid #e5e7eb;background:#fff}' +
      'input{flex:1;border:0;padding:14px;font-size:14px;outline:none;background:transparent}' +
      '.send{border:0;background:none;color:' + cfg.color + ';font-weight:700;padding:0 16px;cursor:pointer;font-size:14px}';
    var style = h('style');
    style.textContent = css;

    ui.launcher = h('button', 'launcher', '\uD83D\uDCAC');
    ui.launcher.setAttribute('aria-label', cfg.title);
    ui.badge = h('span', 'badge');
    ui.launcher.appendChild(ui.badge);

    ui.panel = h('div', 'panel');
    ui.panel.setAttribute('dir', cfg.direction || 'rtl');
    var head = h('div', 'head');
    head.appendChild(h('span', '', cfg.title));
    ui.close = h('button', 'close', '\u00D7');
    head.appendChild(ui.close);
    ui.msgs = h('div', 'msgs');
    ui.form = h('form');
    ui.input = h('input');
    ui.input.setAttribute('maxlength', '2000');
    ui.input.setAttribute('autocomplete', 'off');
    ui.send = h('button', 'send', '\u27A4');
    ui.send.type = 'submit';
    ui.form.appendChild(ui.input);
    ui.form.appendChild(ui.send);
    ui.panel.appendChild(head);
    ui.panel.appendChild(ui.msgs);
    ui.panel.appendChild(ui.form);

    root.appendChild(style);
    root.appendChild(ui.launcher);
    root.appendChild(ui.panel);

    ui.launcher.onclick = function () { toggle(!st.open); };
    ui.close.onclick = function () { toggle(false); };
    ui.form.onsubmit = function (e) {
      e.preventDefault();
      var t = ui.input.value.trim();
      if (!t) return;
      ui.input.value = '';
      send({ text: t });
    };
  }

  function disableChips() {
    var all = ui.msgs.querySelectorAll('.chip');
    for (var i = 0; i < all.length; i++) all[i].disabled = true;
  }

  function addBubble(who, content) {
    var b = h('div', 'm ' + who);
    content = content || {};
    if (content.media) {
      var u = content.media.url;
      if (u && /^https?:\/\//i.test(u)) {
        if (content.media.kind === 'image') {
          var img = h('img'); img.src = u; b.appendChild(img);
        } else {
          var a = h('a', '', content.media.filename || u); a.href = u; a.target = '_blank'; a.rel = 'noopener';
          b.appendChild(a);
        }
      }
      if (content.media.caption) b.appendChild(document.createTextNode(content.media.caption));
    }
    if (content.text) b.appendChild(document.createTextNode(content.text));
    if (content.location) b.appendChild(document.createTextNode('\uD83D\uDCCD ' + (content.location.name || 'Location')));

    var options = [];
    if (content.buttons) options = options.concat(content.buttons.map(function (x) { return { id: x.id, title: x.title }; }));
    var chips = h('div', 'chips');
    if (content.list) {
      content.list.sections.forEach(function (s) {
        if (s.title) chips.appendChild(h('div', 'sec', s.title));
        s.rows.forEach(function (r) { options.push({ id: r.id, title: r.title }); });
      });
    }
    if (options.length) {
      disableChips();
      options.forEach(function (o) {
        var c = h('button', 'chip', o.title);
        c.type = 'button';
        c.onclick = function () { disableChips(); send({ reply: { id: o.id, title: o.title } }); };
        chips.appendChild(c);
      });
      b.appendChild(chips);
    }
    ui.msgs.appendChild(b);
    ui.msgs.scrollTop = ui.msgs.scrollHeight;
  }

  function showRetry() {
    if (!ui.retry) ui.retry = h('div', '', 'Please try again in a moment.');
    if (!ui.retry.parentNode) ui.msgs.appendChild(ui.retry);
  }

  function poll(retry) {
    if (!st.token) return Promise.resolve();
    return req('/widget/' + key + '/messages?visitorId=' + encodeURIComponent(st.visitorId) + '&after=' + st.lastSeq)
      .then(function (d) {
        if (ui.retry) ui.retry.remove();
        var fresh = 0;
        (d.messages || []).forEach(function (m) {
          if (m.seq <= st.lastSeq) return;
          st.lastSeq = m.seq;
          addBubble(m.senderType === 'contact' ? 'me' : 'them', m.content);
          if (m.senderType !== 'contact') fresh++;
        });
        if (fresh && !st.open) {
          st.unread += fresh;
          ui.badge.textContent = String(st.unread);
          ui.badge.style.display = 'block';
        }
      })
      .catch(function (error) {
        if (error.status === 401 && retry !== false) {
          return refreshSession().then(function () { return poll(false); }).catch(showRetry);
        }
        showRetry();
      });
  }

  function send(payload) {
    payload.clientMsgId = uid();
    req('/widget/' + key + '/messages?visitorId=' + encodeURIComponent(st.visitorId), 'POST', payload).then(poll).catch(function () {
      addBubble('them', { text: '\u26A0 Message not sent, please try again.' });
    });
  }

  var renewal = null;
  function refreshSession() {
    if (renewal) return renewal;
    renewal = req('/widget/' + key + '/session', 'POST', { visitorId: st.visitorId || undefined }).then(function (d) {
      if (st.visitorId && d.visitorId !== st.visitorId) {
        st.lastSeq = 0;
        ui.msgs.textContent = '';
      }
      st.visitorId = d.visitorId;
      st.token = d.token;
      saveSession({ visitorId: d.visitorId, token: d.token });
    }).finally(function () { renewal = null; });
    return renewal;
  }

  function start() {
    if (st.started) return Promise.resolve();
    st.started = true;
    var saved = readSession();
    if (saved && saved.visitorId && saved.token) {
      st.visitorId = saved.visitorId;
      st.token = saved.token;
    }
    return refreshSession()
      .then(function () { return poll(false); })
      .then(function () {
        if (!st.lastSeq) addBubble('them', { text: st.cfg.welcomeMessage });
      }).catch(function () { st.started = false; showRetry(); });
  }

  function schedule() {
    clearTimeout(st.timer);
    st.timer = setTimeout(function () { poll().then(schedule); }, st.open ? 3000 : 15000);
  }

  function toggle(open) {
    st.open = open;
    ui.panel.classList.toggle('open', open);
    if (open) {
      st.unread = 0;
      ui.badge.style.display = 'none';
      start().then(function () { ui.input.focus(); });
    }
    schedule();
  }

  function loadConfig() {
    root.textContent = '';
    return req('/widget/' + key + '/config')
      .then(function (cfg) {
        st.cfg = cfg;
        build(cfg);
        if (readSession()) { start().then(schedule); }
      })
      .catch(function () {
        var retry = h('button', '', 'Chat unavailable. Please try again.');
        retry.type = 'button';
        retry.style.cssText = 'position:fixed;bottom:20px;right:20px;z-index:2147483646';
        retry.addEventListener('click', loadConfig);
        root.appendChild(retry);
      });
  }
  loadConfig();
})();
