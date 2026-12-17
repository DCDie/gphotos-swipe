// Photos Swipe v22 — минималистичный UI в духе Linear/Notion: чистый тёмный фон, одна карточка, pill-бар
(function () {
  if (window.__gsLoaded) return; window.__gsLoaded = true;
  // prefers-reduced-motion: все повороты/счётчики свайпа гасятся, остаётся только кросс-фейд (WCAG 2.3.3)
  var REDUCE = false;
  try { REDUCE = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) {}
  // подсказка появляется при каждом РЕАЛЬНОМ входе в приложение (новый процесс WebView), до первого свайпа.
  // sessionStorage живёт до закрытия приложения → при SPA-навигациях Google флаг не сбрасываем.
  try {
    if (!sessionStorage.getItem('gs_session')) { sessionStorage.setItem('gs_session', '1'); localStorage.removeItem('gs_hint_done'); }
  } catch (e) {}
  var pol = null;
  try { pol = trustedTypes.createPolicy('gs-swipe', { createHTML: function (h) { return h; } }); }
  catch (e) { pol = { createHTML: function (h) { return h; } }; }
  function ins(el, h) { try { el.insertAdjacentHTML('beforeend', pol.createHTML(h)); } catch (e) { el.innerHTML = pol.createHTML(h); } }
  function $(id) { return document.getElementById(id); }

  // ===== КОНФИГ =====
  var CFG = {
    logTarget: 'http://192.168.0.55:8799/', // живая доставка логов; переопределяется через localStorage 'gs_log_target'
    swipeMin: 150,    // порог свайпа-действия (px)
    tapMax: 30,       // тап = открытие оригинала при |dx| <=
    vertMax: 60,      // |dy| > этого = прокрутка, не свайп
    chainDelay: 6000, useDirectRpc: false, // старт цепочки корзины после BOOT (проверено: при 0.8с диалог не появлялся)
    bootVerify: 8000, // BOOT-верификация бейджа «30 дней»
    navPoll: 700,     // поллинг смены location.href
    thumbPoll: 500, thumbTries: 20, thumbConcurrency: 6, thumbRetries: 3,
    refreshInterval: 20000 // фоновый рефреш превью без хороших URL
  };
  try { CFG.logTarget = localStorage.getItem('gs_log_target') || CFG.logTarget; } catch (e) {}
  var LOG_HOST = (CFG.logTarget.match(/\/\/([^\/:]+)/) || ['', ''])[1];

  // ===== ЛОГИРОВАНИЕ =====
  var LOGS = [];
  try { LOGS = JSON.parse(localStorage.getItem('gs_log_v1') || '[]') || []; } catch (e) { LOGS = []; }
  function pushLog(tag, msg) {
    var line = new Date().toISOString().slice(11, 23) + ' [' + tag + '] ' + msg;
    LOGS.push(line);
    if (LOGS.length > 400) LOGS = LOGS.slice(LOGS.length - 400);
    // живая доставка логов на Mac (debug-режим): каждая запись сразу летит на сервер
    try { fetch(CFG.logTarget, { method: 'POST', body: line, keepalive: true }); } catch (e) {}
    try { localStorage.setItem('gs_log_v1', JSON.stringify(LOGS)); } catch (e) {}
  }
  function dumpLogs() { return LOGS.join('\n'); }
  // лог ошибок
  window.addEventListener('error', function (e) { pushLog('ERR', (e.message || '?') + ' @ ' + (e.filename || '?') + ':' + (e.lineno || '?')); });
  // лог всех сетевых запросов (fetch + XHR)
  var origFetch = window.fetch;
  if (origFetch) window.fetch = function () {
    var url = (arguments[0] && arguments[0].url) ? arguments[0].url : String(arguments[0]).slice(0, 120);
    var selfUrl = LOG_HOST && url.indexOf(LOG_HOST) !== -1; // не логируем собственные POST-ы логов (иначе петля)
    if (!selfUrl) pushLog('NET', 'fetch ' + url.slice(0, 140));
    // логируем тело запроса для batchexecute RPC
    var opts = arguments[1];
    if (/batchexecute/.test(url)) {
      var rpcMatch = url.match(/rpcids=([^&]+)/);
      var rpcId = rpcMatch ? rpcMatch[1].slice(0, 20) : '?';
      var reqObj = arguments[0];
      var bodyPromise;
      if (opts && opts.body) bodyPromise = Promise.resolve(String(opts.body));
      else if (reqObj && typeof reqObj.clone === 'function') bodyPromise = reqObj.clone().text().catch(function () { return 'REQ_TEXT_ERR'; });
      else bodyPromise = Promise.resolve('NONE(opts=' + (opts ? Object.keys(opts).join(',') : 'null') + ')');
      bodyPromise.then(function (b) {
        var bodyPreview = String(b).replace(/\n/g, '\\n').slice(0, 2500);
        pushLog('NET', 'RPC ' + rpcId + ' body=' + bodyPreview);
        try {
          var cap = JSON.parse(localStorage.getItem('gs_rpc_capture') || '[]');
          cap.push({ t: Date.now(), rpc: rpcId, url: String(url).slice(0, 600), body: bodyPreview });
          if (cap.length > 40) cap = cap.slice(-40);
          localStorage.setItem('gs_rpc_capture', JSON.stringify(cap));
        } catch (e) {}
      });
    }
    var p = origFetch.apply(this, arguments);
    if (/batchexecute/.test(url)) {
      p.then(function (r) {
        try {
          r.clone().text().then(function (t) {
            var iek = t.match(/IEK[A-Za-z0-9_-]{20,30}/g) || [];
            var ids = t.match(/AF1Qip[A-Za-z0-9_-]{8,22}/g) || [];
            pushLog('NET', 'RESP ' + rpcId + ' iek=' + iek.length + ' ids=' + ids.length + (iek.length ? ' first=' + iek[0].slice(0, 28) : ''));
            // пара «id фото → mediaKey» из ответа (сетка или фото-страница): скан по каждому id, первый валидный токен после него
            try {
              var tt = t.split('\\"').join('"');
              var pm = {}; var reId = /"(AF1Qip[A-Za-z0-9_-]{20,44})"/g; var mId;
              while ((mId = reId.exec(tt))) {
                var seg = tt.slice(mId.index + mId[0].length, mId.index + mId[0].length + 500);
                var reT = /"([A-Za-z][A-Za-z0-9_-]{19,31})"/g; var mT;
                while ((mT = reT.exec(seg))) {
                  var tk = mT[1];
                  if (tk.indexOf('://') !== -1 || tk.indexOf('AF1Qip') === 0 || /^\d/.test(tk)) continue;
                  if (!pm[mId[1]]) pm[mId[1]] = tk;
                  break;
                }
              }
              var pk = Object.keys(pm);
              if (pk.length) {
                window.__gsMediaMap = window.__gsMediaMap || {};
                var n2 = 0; for (var k2 of pk) { window.__gsMediaMap[k2] = pm[k2]; if (++n2 >= 200) break; }
                try {
                  var mm = JSON.parse(localStorage.getItem('gs_media_map') || '{}');
                  for (var k3 of pk) mm[k3] = pm[k3];
                  var ks = Object.keys(mm); if (ks.length > 300) ks.slice(0, ks.length - 300).forEach(function (x) { delete mm[x]; });
                  localStorage.setItem('gs_media_map', JSON.stringify(mm));
                } catch (e) {}
              }
            } catch (e) {}
            try {
              var rc = JSON.parse(localStorage.getItem('gs_resp_capture') || '[]');
              rc.push({ t: Date.now(), rpc: rpcId, iek: iek.slice(0, 8), ids: ids.slice(0, 8) });
              if (rc.length > 20) rc = rc.slice(-20);
              localStorage.setItem('gs_resp_capture', JSON.stringify(rc));
              if (t.indexOf('AF1Qip') !== -1) {
                var ft = JSON.parse(localStorage.getItem('gs_full_capture') || '[]');
                if (/zy0IHe/.test(rpcId)) ft = ft.filter(function (e2) { return !/zy0IHe/.test(e2.rpc || ''); });
                ft.push({ t: Date.now(), rpc: rpcId, text: t.slice(0, 30000) });
                if (ft.length > 6) ft = ft.slice(-6);
                localStorage.setItem('gs_full_capture', JSON.stringify(ft));
                if (/zy0IHe/.test(rpcId)) { try { render(); } catch (e2) {} }
              }
            } catch (e) {}
          }).catch(function () {});
        } catch (e) {}
      }).catch(function () {});
    }
    return p.then(function (r) {
      if (!selfUrl) pushLog('NET', '→ ' + r.status + ' ' + url.slice(0, 100));
      if (r.status === 200 && /rpcids=zy0IHe/.test(url)) { window.__gsZyTs = Date.now(); pushLog('TRASH', 'RPC zy0IHe 200 → фото в корзине'); }
      if (r.status === 200 && /rpcids=XwAOJf/.test(url)) {
        window.__gsTrashRpcTs = Date.now();
        // точный id фото, которое Google реально переместил — из source-path запроса
        try { var spm = url.match(/source-path=[^&]*photo%2F([A-Za-z0-9_-]{10,})/); if (spm) window.__gsTrashRpcId = spm[1]; } catch (e) {}
        pushLog('TRASH', 'RPC корзины XwAOJf 200 → перемещение подтверждено' + (window.__gsTrashRpcId ? ', id=' + window.__gsTrashRpcId.slice(0, 12) : ''));
      }
      return r;
    });
  };
  var origOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (m, u) { this.__gsUrl = String(u); if (LOG_HOST && this.__gsUrl.indexOf(LOG_HOST) === -1) pushLog('NET', 'xhr ' + m + ' ' + this.__gsUrl.slice(0, 140)); return origOpen.apply(this, arguments); };
  var origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function (b) {
    try {
      if (b && /batchexecute/.test(this.__gsUrl || '')) {
        var rm = (this.__gsUrl || '').match(/rpcids=([^&]+)/);
        var rid = rm ? rm[1].slice(0, 20) : '?';
        pushLog('NET', 'RPC ' + rid + ' xhrbody=' + String(b).replace(/\n/g, '\\n').slice(0, 1500));
        var cap = JSON.parse(localStorage.getItem('gs_rpc_capture') || '[]');
        cap.push({ t: Date.now(), rpc: rid, url: String(this.__gsUrl || "").slice(0, 600), body: String(b).replace(/\n/g, '\\n').slice(0, 1500) });
        if (cap.length > 40) cap = cap.slice(-40);
        localStorage.setItem('gs_rpc_capture', JSON.stringify(cap));
      }
    } catch (e) {}
    return origSend.apply(this, arguments);
  };
  // лог изменений URL
  var lastHref = location.href;
  setInterval(function () { if (location.href !== lastHref) { pushLog('NAV', lastHref.slice(0, 90) + ' → ' + location.href.slice(0, 90)); lastHref = location.href; try { render(); } catch (e) { pushLog('ERR', 'render NAV: ' + (e && e.message ? e.message : e) + ' @ ' + (e && e.lineNumber ? e.lineNumber : '?')); } } }, CFG.navPoll);

  var store = {};
  try { store = JSON.parse(localStorage.getItem('gphoto_swipe_v1') || '{}') || {}; } catch (e) { store = {}; }
  store.kept = store.kept || {}; store.done = store.done || {};
  function save() { try { localStorage.setItem('gphoto_swipe_v1', JSON.stringify(store)); } catch (e) {} }
  function pendChain(id) {
    try {
      var arr = JSON.parse(localStorage.getItem('gs_pending_chain') || '[]');
      if (arr.indexOf(id) === -1) { arr.push(id); localStorage.setItem('gs_pending_chain', JSON.stringify(arr)); }
      return arr;
    } catch (e) { return []; }
  }
  function shiftPend(id) {
    try {
      var arr = JSON.parse(localStorage.getItem('gs_pending_chain') || '[]');
      arr = arr.filter(function (x) { return x !== id; });
      localStorage.setItem('gs_pending_chain', JSON.stringify(arr));
    } catch (e) {}
  }

  var queue = [], seen = {}, collecting = false, thumbCache = {};
  var stats = { fetch: 0, pass2: 0, dom: 0, delay: 0, finish: 0 };
  var lastPass = 1;
  var lastShown = null;
  try {
    var q0 = JSON.parse(localStorage.getItem('gphoto_q_v1') || '[]') || [];
    for (var i0 = 0; i0 < q0.length; i0++) { if (q0[i0] && q0[i0].id && !seen[q0[i0].id] && !store.done[q0[i0].id] && !store.kept[q0[i0].id]) { seen[q0[i0].id] = 1; queue.push(q0[i0]); } }
  } catch (e) {}
  try { window.__gsMediaMap = JSON.parse(localStorage.getItem('gs_media_map') || '{}') || {}; } catch (e) {}
  function saveQ() { try { localStorage.setItem('gphoto_q_v1', JSON.stringify(queue)); } catch (e) {} }
  // зачистка фейковых «done» (RPC 200 без реального перемещения): обнуляем и перепроверяем через бейджи корзины
  try {
    if (localStorage.getItem('gs_purge_fake') === '1') {
      store.done = {}; save();
      queue = []; saveQ();
      localStorage.removeItem('gs_purge_fake');
      pushLog('BOOT', 'purge: done обнулён, очередь пересобирается сканом сетки, верификация через бейдж корзины');
    }
  } catch (e) {}
  // пустая очередь на сетке → автоскан без клика «Собрать»
  try {
    if (!queue.length && !/\/photo\//.test(location.pathname) && !/\/trash/.test(location.pathname)) {
      pushLog('BOOT', 'очередь пуста на сетке → автоскан через 1.5с');
      setTimeout(function () { try { collect(); autoScroll(); } catch (e) {} }, 1500);
    }
  } catch (e) {}
  // префетч превью первых 24 карточек очереди при старте документа — когда render их выберет, картинка уже в кэше
  try {
    for (var pf0 = 0; pf0 < queue.length && pf0 < 24; pf0++) {
      var pt = queue[pf0].thumb;
      if (pt) { try { var pimg = new Image(); pimg.src = pt; queue[pf0].pf = 1; } catch (e) {} }
    }
  } catch (e) {}
  pushLog('BOOT', 'href=' + location.pathname + ' queue=' + queue.length + ' done=' + Object.keys(store.done || {}).length + ' kept=' + Object.keys(store.kept || {}).length);
  // верификация на BOOT: если есть pending-фото и тост «перемещено» / бейдж «30 дней» — подтверждаем;
  // на фото-странице без сигнала оставляем pending — цепочка через 20с перейдёт на сетку, где будет второй шанс
  setTimeout(function () {
    try {
      var pv = sessionStorage.getItem('gs_pending_verify');
      if (!pv) return;
      if (window.__gsChainRunning) return; // цепочка ещё работает — верификация после её завершения (на следующем BOOT)
      var bt = document.body.innerText || '';
      if (bt.length < 200) { setTimeout(arguments.callee, 2500); return; } // DOM ещё не отрисован (ранняя инъекция) — подождём
      var toastMatch = bt.match(/(\d+)\ фото перемещено в корзину/);
      var onPhoto = /\/photo\//.test(location.pathname);
      if (toastMatch || /осталось 30 дней|восстановить/i.test(bt)) {
        sessionStorage.removeItem('gs_pending_verify');
        if (!store.done[pv]) {
          store.done[pv] = 1; save();
          pushLog('TRASH', 'подтверждено на BOOT (тост/бейдж), id=' + pv.slice(0, 12));
          nextItem(pv);
          render();
        }
        if (onPhoto) location.href = '/u/0/';
      } else if (!onPhoto) {
        sessionStorage.removeItem('gs_pending_verify');
        if (!store.done[pv]) {
          store.done[pv] = 1; save();
          pushLog('CHAIN', 'BOOT на сетке без тоста → done без подтверждения, id=' + pv.slice(0, 12));
          nextItem(pv);
          render();
        } else { location.href = '/u/0/'; }
      } else {
        // на фото-странице нет сигнала → полная перезагрузка страницы (бейдж появляется только при свежем рендере)
        var key = 'gs_va_' + pv;
        var tries = parseInt(sessionStorage.getItem(key) || '0', 10);
        if (tries < 2) {
          sessionStorage.setItem(key, String(tries + 1));
          sessionStorage.setItem('gs_pending_verify', pv);
          pushLog('CHAIN', 'перезагрузка фото-страницы для проверки бейджа (попытка ' + (tries + 1) + '), id=' + pv.slice(0, 12));
          location.href = '/u/0/photo/' + pv;
        } else {
          sessionStorage.removeItem('gs_pending_verify');
          if (!store.done[pv]) {
            store.done[pv] = 1; save();
            pushLog('CHAIN', 'бейджа нет после 2 перезагрузок → done без подтверждения, id=' + pv.slice(0, 12));
            nextItem(pv);
            render();
          }
          location.href = '/u/0/';
        }
      }
    } catch (e) {}
  }, CFG.bootVerify);

  function badThumb(u) {
    if (!u) return true;
    return u.indexOf('/AAAAAAAAAAI/') !== -1 || u.indexOf('/ogw/') !== -1;
  }

  // Единый резолв превью: img/src → data-src → srcset[0] → CSS-фон, по каждому уровню от корня до depth.
  // Раньше эта логика дублировалась в collect(), pass2 и resolveThumb с расхождениями (то srcset, то нет).
  function findThumbUp(root, depth) {
    var card = root;
    for (var d = 0; d <= depth && card; d++) {
      var im = card.querySelector ? card.querySelector('img') : null;
      if (im) {
        var s = im.src || im.getAttribute('data-src') || (im.srcset ? im.srcset.split(',')[0].trim().split(' ')[0] : '');
        if (s && !badThumb(s)) return s;
      }
      var bg = card.getAttribute('style') || '';
      var bm = bg.match(/url\((['"]?)(.*?)\1\)/);
      if (bm && bm[2] && !badThumb(bm[2])) return bm[2];
      card = card.parentElement;
    }
    return '';
  }

  var tq = [], active = 0;
  function pump() {
    while (active < CFG.thumbConcurrency && tq.length) {
      var it = tq.shift();
      if (!it) continue;
      if (it.thumb && !badThumb(it.thumb)) continue;
      if (badThumb(it.thumb)) it.thumb = '';
      active++;
      ensureThumb(it.id, function (s) {
        active--;
        if (s && !badThumb(s) && !it.thumb) { it.thumb = s; it.src = 'iframe'; saveQ(); updateBg(it); }
        else if (!s && (it.retried || 0) < CFG.thumbRetries) { it.retried = (it.retried || 0) + 1; tq.push(it); }
        pump();
      });
    }
  }
  function queueThumb(it) { if (tq.indexOf(it) === -1) tq.push(it); pump(); }
  var shownHist = [];
  setInterval(function () {
    for (var i = 0; i < queue.length; i++) {
      var it = queue[i];
      if (!it.thumb || badThumb(it.thumb)) queueThumb(it);
    }
  }, CFG.refreshInterval);

  function ensureThumb(id, cb) {
    if (thumbCache[id] !== undefined) { if (cb) cb(thumbCache[id]); return; }
    var uPart = (location.href.match(/\/u\/\d+/) || ['/u/0'])[0];
    var base = location.href.split('/u/')[0].replace(/\/+$/, '');
    var ifr = document.createElement('iframe');
    ifr.style.cssText = 'position:fixed;left:-9999px;top:0;width:390px;height:640px;';
    ifr.src = base + uPart + '/photo/' + id;
    document.body.appendChild(ifr);
    var tries = 0;
    var t = setInterval(function () {
      tries++;
      var src = '';
      try {
        var doc = ifr.contentDocument;
        if (doc) {
          var imgs = doc.querySelectorAll('img');
          for (var i = 0; i < imgs.length; i++) {
            var s = imgs[i].src || '';
            if (s.indexOf('https://photos.fife.usercontent.google.com/pw/') === 0) { src = s; break; }
          }
          if (!src) {
            var all = doc.body ? (doc.body.innerHTML.match(/https:\/\/lh3\.googleusercontent\.com\/[A-Za-z0-9_\-\/+=]+/g) || []) : [];
            var cand = all.filter(function (u) { return u.indexOf('/ogw/') === -1 && u.indexOf('/AAAAAAAAAAI/') === -1 && u.indexOf('=w') !== -1; });
            if (cand.length) { cand.sort(function (a, b) { return b.length - a.length; }); src = cand[0]; }
          }
        }
      } catch (e) {}
      if (src || tries >= CFG.thumbTries) {
        clearInterval(t);
        if (src) thumbCache[id] = src;
        try { document.body.removeChild(ifr); } catch (e) {}
        if (cb) cb(src);
      }
    }, CFG.thumbPoll);
  }

  function collect() {
    var links = document.querySelectorAll('a[href*="/photo/"]');
    if (!links.length) { var h = $('gs-hint'); if (h) h.textContent = 'ссылок в DOM нет — прокрути ленту вручную и жми «Собрать»'; return; }
    for (var i = 0; i < links.length; i++) {
      var href = links[i].getAttribute('href') || '';
      var m = href.split('/photo/')[1]; if (!m) continue;
      var id = m.split('?')[0].split('/')[0];
      if (!id || seen[id]) continue; seen[id] = 1;
      if (store.done[id] || store.kept[id]) continue;
      // прямой img у ссылки — главный источник аватара аккаунта, findThumbUp фильтрует его сам
      var thumb = findThumbUp(links[i], 4);
      var vid = false;
      var ce = links[i];
      for (var v = 0; v < 3 && ce.parentElement; v++) {
        ce = ce.parentElement;
        // строгая проверка: точный чип длительности («0:30» отдельным элементом) или <video>/кнопка воспроизведения
        // (старый регексп ловил любые «16:24» в метадатах → ложные бейджи ВИДЕО)
        var exactChip = false;
        var kids = ce.querySelectorAll('*');
        for (var k = 0; k < kids.length && k < 300; k++) {
          var kt = (kids[k].textContent || '').trim();
          if (/^\d{1,2}:\d{2}$/.test(kt)) { exactChip = true; break; }
        }
        var hasVideo = !!(ce.querySelector('video') || ce.querySelector('[aria-label*="оспроизвед"]'));
        if (exactChip || hasVideo) { vid = true; break; }
      }
      queue.push({ id: id, thumb: thumb, video: vid });
      saveQ();
      var it = queue[queue.length - 1];
      queueThumb(it);
      // префетч превью первых 30 карточек документа: когда render выберет их — картинка уже в кэше, чёрного окна нет
      try {
        if (thumb && (window.__gsPfN = (window.__gsPfN || 0) + 1) <= 30) { var pf = new Image(); pf.src = thumb; it.pf = 1; }
      } catch (e) {}
    }
  }

  function resolveThumb(id) {
    var link = document.querySelector('a[href*="/photo/' + id + '"]');
    if (!link) return '';
    return findThumbUp(link, 6);
  }

  function autoScroll(pass) {
    if (collecting) return; collecting = true; lastPass = pass || 1;
    var els = [];
    var all = document.querySelectorAll('*');
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      if (el.scrollHeight - el.clientHeight > 150 && el.clientHeight > 150) els.push(el);
    }
    var maxY = 0;
    for (var j = 0; j < els.length; j++) maxY = Math.max(maxY, els[j].scrollHeight);
    var y = 0, stable = 0;
    scrollTimer = setInterval(function () {
      y += window.innerHeight * 0.85;
      window.scrollTo(0, y);
      for (var k = 0; k < els.length; k++) els[k].scrollTop = y;
      collect();
      if (pass === 2) {
        var links = document.querySelectorAll('a[href*="/photo/"]');
        for (var m = 0; m < links.length; m++) {
          var href = links[m].getAttribute('href') || '';
          var mm = href.split('/photo/')[1]; if (!mm) continue;
          var id = mm.split('?')[0].split('/')[0];
          var item = null;
          for (var q = 0; q < queue.length; q++) if (queue[q].id === id) { item = queue[q]; break; }
          if (!item || item.thumb) continue;
          var t2 = findThumbUp(links[m], 5);
          if (t2) { item.thumb = t2; item.src = 'pass2'; stats.pass2++; saveQ(); }
        }
      }
      render();
      if (y > maxY) {
        stable++;
        if (stable > 2) {
          clearInterval(scrollTimer); scrollTimer = null; collecting = false;
          if ((pass || 1) === 1) setTimeout(function () { autoScroll(2); }, 1500);
          else setTimeout(finishThumbs, 2000);
        }
      }
    }, 600);
  }

  var scrollTimer = null;
  function stopScroll() {
    if (scrollTimer) { clearInterval(scrollTimer); scrollTimer = null; }
    collecting = false;
  }

  function finishThumbs() {
    for (var i = 0; i < queue.length; i++) queueThumb(queue[i]);
    render();
  }

  function hideHint() {
    try { localStorage.setItem('gs_hint_done', '1'); } catch (e) {}
    var h = $('gs-hint');
    if (!h || h.style.display === 'none') return;
    h.style.transition = 'opacity .6s ease';
    h.style.opacity = '0';
    setTimeout(function () { h.style.display = 'none'; }, 650);
  }

  function setCardBg(item) {
    var card = $('gs-swipe');
    if (!card) return;
    var orig = (item.thumb || '').replace(/"/g, '%22').replace(/\\/g, '%5C').replace(/\s/g, '');
    // качество: просим крупный вариант (fife/lh3: =s250->=s1600, =w->=w1600)
    var big = orig;
    if (orig && orig.indexOf('photos.fife.usercontent.google.com') !== -1) {
      big = orig.replace(/=s\d+/, '=s1600').replace(/=w$/, '=w1600');
    } else if (orig && orig.indexOf('lh3.googleusercontent.com') !== -1) {
      big = orig.replace(/=s\d+/, '=s1600');
    }
    // мгновенный кадр из сессии (сохранён при свайпе на сетке, уже в HTTP-кэше) — пока грузится big
    try {
      var snt = sessionStorage.getItem('gs_next_thumb') || '';
      var snid = sessionStorage.getItem('gs_next_id') || '';
      if (snt && snid === item.id) {
        card.style.backgroundImage = 'url("' + snt + '")';
        card.style.backgroundSize = 'cover'; card.style.backgroundRepeat = 'no-repeat'; card.style.backgroundPosition = 'center';
        sessionStorage.removeItem('gs_next_thumb'); sessionStorage.removeItem('gs_next_id');
      }
    } catch (e) {}
    function apply(u) {
      if (u) { card.style.backgroundImage = 'url("' + u + '")'; card.style.backgroundSize = 'cover'; card.style.backgroundRepeat = 'no-repeat'; card.style.backgroundPosition = 'center'; card.dataset.bgSet = '1';
        // горизонтальные фото показываем целиком (contain), вертикальные — заполняем карточку (cover)
        var img = new Image();
        img.onload = function () {
          try {
            var r = card.getBoundingClientRect();
            if (!r.width || !r.height || !img.naturalWidth || !img.naturalHeight) return;
            card.style.backgroundSize = (img.naturalWidth / img.naturalHeight) > (r.width / r.height) ? 'contain' : 'cover';
          } catch (e) {}
        };
        img.src = u; }
      else { card.style.backgroundImage = 'none'; card.dataset.bgSet = ''; }
    }
    // big ставим только после успешной загрузки, чтобы не стирать мгновенный сессионный кадр чёрным пустым фоном
    if (!big || big === orig) {
      apply(big || orig);
    } else {
      var imP = new Image();
      imP.onload = function () { if (card.dataset.cur === item.id) apply(big); };
      imP.src = big;
    }
    // подписанный fife-URL может работать только с исходным размером (большой → 403): откат на orig, потом рефреш через iframe
    if (big && big !== orig) {
      var im = new Image();
      im.onerror = function () {
        if (card.dataset.cur !== item.id) return;
        pushLog('RENDER', 's1600 мертв (403?) → откат на исходный превью, id=' + item.id.slice(0, 12));
        apply(orig);
        var im2 = new Image();
        im2.onerror = function () {
          if (card.dataset.cur !== item.id) return;
          pushLog('RENDER', 'исходное превью тоже мертво → рефреш через iframe');
          item.thumb = ''; saveQ(); queueThumb(item); render();
        };
        im2.src = orig;
      };
      im.src = big;
    }
    var hint = $('gs-hint');
    if (hint) {
      // DOM-конструкция без innerHTML: на фото-страницах Google действует Trusted Types
      hint.textContent = '';
      function sp(txt, color, bold, size) {
        var s = document.createElement('span');
        s.textContent = txt;
        if (color) s.style.color = color;
        if (bold) s.style.fontWeight = '700';
        if (size) s.style.fontSize = size;
        return s;
      }
      if (!item.thumb) hint.textContent = 'превью грузится…';
      else {
        hint.appendChild(sp('←', '#ff5c5c', true));
        hint.appendChild(document.createTextNode(' удалить  ·  '));
        hint.appendChild(sp('→', '#34d399', true));
        hint.appendChild(document.createTextNode(' оставить'));
      }
      try { if (localStorage.getItem('gs_hint_done') === '1') { hint.style.transition = 'none'; hint.style.opacity = '0'; hint.style.display = 'none'; } } catch (e) {}
    }
  }
  function updateBg(it) {
    var card = $('gs-swipe');
    if (!card || card.dataset.cur !== it.id) return;
    if (card.dataset.bgSet === '1') return; // фон уже установлен — не дёргать карточку
    setCardBg(it);
  }

  var lastRenderQLen = -1;
  function render() {
    var doneN = Object.keys(store.done).length;
    var keptN = Object.keys(store.kept).length;
    var tc = $('gs-topcnt');
    var topEl = $('gs-top');
    if (tc) {
      if (onPhoto) {
        // на фото-странице пилюля переезжает влево, рядом с ← (там нет места справа: иконки Google)
        tc.style.display = '';
        tc.style.marginLeft = '10px';
        if (topEl) topEl.style.justifyContent = 'flex-start';
      } else {
        tc.style.display = '';
        tc.style.marginLeft = '';
        if (topEl) topEl.style.justifyContent = 'space-between';
      }
      tc.textContent = queue.length + ' фото · ' + doneN + ' в корзине';
    }
    var card = $('gs-swipe');
    if (!card) return;
    var onPhoto = /\/photo\//.test(location.pathname);
    var onTrash = /\/trash/.test(location.pathname);
    var barE = $('gs-bar2');
    if (barE) barE.style.display = 'flex'; // по умолчанию нижняя панель видна; в просмотре оригинала скроем ниже
    var m = location.pathname.match(/\/photo\/([^\/?]+)/);
    var pv0 = ''; try { pv0 = sessionStorage.getItem('gs_pending_verify') || ''; } catch (e) {}
    var pend = [];
    try { pend = JSON.parse(localStorage.getItem('gs_pending_chain') || '[]'); } catch (e) {}
    var pid = null;
    for (var pi = 0; pi < pend.length; pi++) { if (!store.done[pend[pi]]) { pid = pend[pi]; break; } }
    if (!pid && pend.length) { localStorage.setItem('gs_pending_chain', '[]'); pend = []; }
    if (pid && !store.done[pid] && !window.__gsAutoTrash && !window.__gsChainRunning) {
      if (m && m[1] === pid) {
        var attKey = 'gs_att_' + pid;
        var attN = parseInt(sessionStorage.getItem(attKey) || '0', 10);
        if (attN >= 4) {
          pushLog('CHAIN', '4 цепочки на ' + pid.slice(0, 12) + ' исчерпаны → done без подтверждения');
          store.done[pid] = 1; save(); shiftPend(pid); nextItem(pid); location.href = '/u/0/'; return;
        }
        sessionStorage.setItem(attKey, String(attN + 1));
        pushLog('AUTOTRASH', 'фото ' + pid.slice(0, 18) + '… не в корзине → цепочка через 6с (попытка ' + (attN + 1) + '/4)');
        window.__gsAutoTrash = true;
        setTimeout(function () {
          try {
            var alreadyTrashed = /осталось 30 дней|восстановить/i.test(document.body.innerText || '');
            if (alreadyTrashed) { pushLog('AUTOTRASH', 'бейдж уже есть → цепочка не нужна, id=' + pid.slice(0, 12)); shiftPend(pid); return; }
            if (store.done[pid] || window.__gsChainRunning) return;
            // photo-direct: mediaKey из lcxiM-ответа этой страницы + свежий at → XwAOJf своим fetch.
            // Без диалога Google, без его перезагрузки на сетку — ноль вспышек, страница остаётся под оверлеем.
            var mkD2 = (window.__gsMediaMap || {})[pid] || '';
            var atD2 = '', urlD2 = '';
            try {
              var capD2 = JSON.parse(localStorage.getItem('gs_rpc_capture') || '[]');
              var lastD2 = capD2[capD2.length - 1];
              if (lastD2) { urlD2 = lastD2.url || ''; var amD2 = (lastD2.body || '').match(/at=([^&]+)/); if (amD2) atD2 = decodeURIComponent(amD2[1]); }
            } catch (e) {}
            if (CFG.useDirectRpc && mkD2 && atD2 && urlD2) {
              var uD2 = urlD2.replace(/rpcids=[^&]+/, 'rpcids=XwAOJf');
              var bodyD2 = 'f.req=' + encodeURIComponent('[[["XwAOJf","[null,1,[\\"' + mkD2 + '\\",3,null,null,null,null,null,2]",null,"generic"]]]') + '&at=' + encodeURIComponent(atD2);
              pushLog('TRASH', 'photo-direct: XwAOJf key=' + mkD2.slice(0, 10) + ' id=' + pid.slice(0, 12) + ' url=' + uD2.slice(0, 260));
              fetch(uD2, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' }, body: bodyD2 }).then(function (r) {
                pushLog('TRASH', 'photo-direct XwAOJf ' + r.status + ' id=' + pid.slice(0, 12));
                try { r.clone().text().then(function (t) { pushLog('TRASH', 'photo-direct resp=' + t.slice(0, 400)); }).catch(function () {}); } catch (e) {}
                if (r.status === 200) { window.__gsTrashRpcTs = Date.now(); if (!store.done[pid]) { store.done[pid] = 1; save(); } shiftPend(pid); window.__gsChainRunning = false; }
                else trashChain(pid);
              }).catch(function (e) { pushLog('TRASH', 'photo-direct err: ' + (e && e.message ? e.message : e)); trashChain(pid); });
              return;
            }
            trashChain(pid);
          } catch (e) {}
        }, CFG.chainDelay);
      } else {
        var navKey = 'gs_nav_' + pid;
        var navN = parseInt(sessionStorage.getItem(navKey) || '0', 10);
        if (navN < 3) {
          sessionStorage.setItem(navKey, String(navN + 1));
          pushLog('BOOT', 'цепочка удаления: перехожу на фото-страницу ' + pid.slice(0, 12) + ' (попытка ' + (navN + 1) + '/3, очередь ' + pend.length + ')');
          location.href = '/u/0/photo/' + pid;
          return;
        }
      }
    }
    // защита от двойной смены картинки: если карточка уже показана и очередь не менялась — не рендерим заново
    if (!onTrash && card.style.display === 'flex' && card.dataset.cur && queue.length === lastRenderQLen
        && queue.some(function (x) { return x.id === card.dataset.cur; })) return;
    lastRenderQLen = queue.length;
    if (onTrash) {
      // на странице корзины карточку прячем (фон плотный) — иначе двойная смена: здесь + при возврате в сетку
      var tl = document.querySelectorAll('a[href*="/photo/"]').length;
      // DOM-счёт ленивый (первый экран) — берём полный список корзины из свежей zy0IHe-ответа
      try {
        var ft0 = JSON.parse(localStorage.getItem('gs_full_capture') || '[]');
        for (var zi = ft0.length - 1; zi >= 0; zi--) {
          if (/zy0IHe/.test(ft0[zi].rpc || '')) {
            var seenT = {}; var cnt = 0;
            (ft0[zi].text.match(/AF1Qip[A-Za-z0-9_-]{20,44}/g) || []).forEach(function (x) { if (!seenT[x]) { seenT[x] = 1; cnt++; } });
            if (cnt > 0) tl = cnt;
            break;
          }
        }
      } catch (e) {}
      if (tc) tc.textContent = 'корзина: ' + tl + ' · ещё ' + queue.length;
      // свой запрос списка корзины (страница не всегда шлёт zy0IHe при входе) — один раз на просмотр
      if (!window.__zyDone) {
        window.__zyDone = true;
        try {
          var capZ = JSON.parse(localStorage.getItem('gs_rpc_capture') || '[]');
          var lastZ = capZ[capZ.length - 1];
          if (lastZ && lastZ.url && lastZ.body) {
            var atZ = (lastZ.body.match(/at=([^&]+)/) || [])[1] || '';
            var urlZ = lastZ.url.replace(/rpcids=[^&]+/, 'rpcids=zy0IHe');
            var bodyZ = 'f.req=' + encodeURIComponent('[[["zy0IHe","[]",null,"1"]]]') + '&at=' + encodeURIComponent(decodeURIComponent(atZ)) + '&';
            fetch(urlZ, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' }, body: bodyZ }).then(function (r) {
              if (r.status !== 200) return;
              r.text().then(function (t2) {
                var seenZ = {}; var cntZ = 0;
                (t2.match(/AF1Qip[A-Za-z0-9_-]{20,44}/g) || []).forEach(function (x) { if (!seenZ[x]) { seenZ[x] = 1; cntZ++; } });
                if (cntZ > 0) {
                  tl = cntZ;
                  if (tc) tc.textContent = 'корзина: ' + cntZ + ' · ещё ' + queue.length;
                  pushLog('TRASH', 'свой zy0IHe: корзина=' + cntZ);
                }
              }).catch(function () {});
            }).catch(function () {});
          }
        } catch (e) {}
      }
      // карточку НЕ прячем: на корзине пользователь продолжает свайпы поверх тёмного фона — иначе чёрный экран
      pushLog('RENDER', 'trash-страница: корзина=' + tl + ', карточка показана поверх');
    }
    if (onPhoto) {
      // обычный просмотр оригинала (тап по карточке без свайпа) — прячем оверлей И тёмный фон, фото/видео видно целиком
      if (!(m && pv0 === m[1])) {
        card.style.display = 'none'; card.style.transform = '';
        var bgE = $('gs-bg'); if (bgE) bgE.style.display = 'none';
        var barE2 = $('gs-bar2'); if (barE2) barE2.style.display = 'none'; // в оригинале фото/видео на весь экран, без кнопок
        // прячем верхнюю панель самого Google (шеринг/меню/корзина) — остаются только наш ← и пилюля счётчика
        var gh = document.querySelectorAll('button,[role="button"]');
        for (var gi = 0; gi < gh.length; gi++) {
          var ge = gh[gi];
          if (ge.closest('#gs-top') || ge.closest('#gs-bar2')) continue;
          var gr = ge.getBoundingClientRect();
          if (gr.y < 90 && gr.height > 0 && gr.width > 0) { ge.style.opacity = '0'; ge.style.pointerEvents = 'none'; }
        }
        pushLog('RENDER', 'просмотр оригинала: карточка+фон+панель скрыты, фото/видео целиком');
        return;
      }
      // фоновое удаление (pending совпадает) — тёмный фон должен быть виден под карточкой
      var bgE2 = $('gs-bg'); if (bgE2 && pv0 === m[1]) bgE2.style.display = 'block';
    }
    if (!queue.length) { card.style.display = 'none'; return; }
    // на сетке держим текущую карточку (память в localStorage) — после возврата из корзины не скачет;
    // на странице фото сразу показываем СЛЕДУЮщее (показывать то же фото не надо)
    var item = null;
    if (!onPhoto) {
      var cur = null; try { cur = localStorage.getItem('gs_cur'); } catch (e) {}
      if (cur) { for (var z = 0; z < queue.length; z++) if (queue[z].id === cur) { item = queue[z]; break; } }
    }
    if (!item) {
      // на фото-странице сначала пробуем фото, сохранённое при свайпе с сетки — его превью уже в кэше, покажем мгновенно
      var sni = ''; try { sni = sessionStorage.getItem('gs_next_id') || ''; } catch (e) {}
      if (sni) { for (var sz = 0; sz < queue.length; sz++) if (queue[sz].id === sni && queue[sz].thumb && !badThumb(queue[sz].thumb)) { item = queue[sz]; break; } }
    }
    if (!item) {
      var withT = [];
      for (var w = 0; w < queue.length; w++) if (queue[w].thumb && !badThumb(queue[w].thumb)) withT.push(queue[w]);
      if (shownHist.length) withT = withT.filter(function (x) { return shownHist.indexOf(x.id) === -1; });
      // приоритет карточкам с префетченными превью — мгновенный показ без чёрного окна
      var pfT = withT.filter(function (x) { return x.pf; });
      if (pfT.length) withT = pfT;
      item = withT.length ? withT[Math.floor(Math.random() * withT.length)] : queue[Math.floor(Math.random() * queue.length)];
    }
    try { localStorage.setItem('gs_cur', item.id); } catch (e) {}
    shownHist.push(item.id); if (shownHist.length > 4) shownHist.shift();
    lastShown = item.id;
    var prevCur = card.dataset.cur || '';
    var wasFlex = card.style.display === 'flex';
    card.dataset.cur = item.id;
    pushLog('RENDER', 'карточка ' + item.id.slice(0, 16) + ' thumb=' + (item.thumb ? 'есть' : 'НЕТ') + ' queue=' + queue.length + ' counter=' + queue.length + '/' + doneN);
    if (!item.thumb || badThumb(item.thumb)) {
      if (badThumb(item.thumb)) { item.thumb = ''; saveQ(); }
      var r = resolveThumb(item.id);
      if (r && !badThumb(r)) { item.thumb = r; item.src = 'dom'; stats.dom++; saveQ(); }
      else queueThumb(item);
    }
    card.style.display = 'flex';
    card.style.transform = '';
    card.style.opacity = '1';
    // мягкий вход новой карточки: scale .98→1 + кросс-фейд 300мс ease-out (под редьюс-моушеном — просто мгновенно)
    if (!REDUCE && prevCur !== item.id && wasFlex) {
      card.style.transition = 'none';
      card.style.transform = 'scale(.98)'; card.style.opacity = '.72';
      void card.offsetWidth;
      card.style.transition = 'transform .3s cubic-bezier(.22,.9,.32,1), opacity .3s ease-out';
      card.style.transform = ''; card.style.opacity = '1';
    }
    var vb = document.getElementById('gs-vbadge');
    if (!vb) {
      var d = document.createElement('div');
      d.id = 'gs-vbadge';
      d.style.cssText = 'position:absolute;top:14px;left:14px;background:rgba(0,0,0,.65);color:#fff;font-size:12px;letter-spacing:.05em;padding:5px 12px;border-radius:12px;z-index:5;display:none';
      card.appendChild(d);
      vb = d;
    }
    vb.textContent = item.video ? 'ВИДЕО' : '';
    vb.style.display = item.video ? 'block' : 'none';
    setCardBg(item);
  }

  function nextItem(id) {
    var cur = id || $('gs-swipe').dataset.cur;
    var ix = queue.findIndex(function (x) { return x.id === cur; });
    if (ix >= 0) queue.splice(ix, 1);
    saveQ();
    render();
  }

  // цепочка корзины (v82): попытки кликов (иконка → повтор → текст-панель → меню) + наблюдатель
  // подтверждает по СВЕЖЕМУ сигналу после клика: NAV /trash, рост тоста «N фото перемещено», появление бейджа «30 дней».
  function trashChain(id) {
    function btnMatch(re, root) {
      var cands = (root || document).querySelectorAll('button, [role=button], a[href], li, [role=menuitem]');
      for (var i = 0; i < cands.length; i++) {
        var t = ((cands[i].textContent || '') + ' ' + (cands[i].getAttribute('aria-label') || '')).trim();
        if (re.test(t)) return cands[i];
      }
      return null;
    }
    function toastCount() {
      var m = (document.body.innerText || '').match(/(\d+)\ фото перемещено в корзину/);
      return m ? parseInt(m[1], 10) : 0;
    }
    function badgePresent() {
      return /осталось 30 дней|восстановить/i.test(document.body.innerText || '');
    }
    function clickEl(el, label) {
      if (!el) return false;
      try {
        var r = el.getBoundingClientRect();
        if (r.height > 0) {
          try {
            var tch = new Touch({ identifier: 1, target: el, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2 });
            el.dispatchEvent(new TouchEvent('touchstart', { touches: [tch], targetTouches: [tch], changedTouches: [tch], bubbles: true, cancelable: true }));
            el.dispatchEvent(new TouchEvent('touchend', { touches: [], targetTouches: [], changedTouches: [tch], bubbles: true, cancelable: true }));
          } catch (e) {}
          try { el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2 })); } catch (e) {}
          try { el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); } catch (e) {}
          try { el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); } catch (e) {}
          el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        } else el.click();
        pushLog('CHAIN', 'КЛИК «' + label + '»');
        return true;
      } catch (e) { try { el.click(); pushLog('CHAIN', 'КЛИК «' + label + '» (просто)'); return true; } catch (e2) { return false; } }
    }
    var done = false;
    var tBefore = toastCount();
    var tTs = Date.now();
    try { sessionStorage.setItem('gs_pending_verify', id); } catch (e) {}
    // жёсткий фолбэк: если через 15с на фото-странице нет подтверждения корзины — возвращаемся на сетку, не сидим в просмотре
    setTimeout(function () {
      if (!store.done[id] && /\/photo\//.test(location.pathname)) {
        pushLog('CHAIN', 'нет подтверждения за 22с на фото-странице → возврат на сетку');
        location.href = '/u/0/';
      }
    }, 22000);
    if (location.pathname.indexOf(id) < 0) {
      var nk = 'gs_nav_' + id;
      var nc = parseInt(sessionStorage.getItem(nk) || '0', 10);
      if (nc >= 3) {
        pushLog('CHAIN', '3 перехода на фото-страницу без успеха → done без подтверждения, id=' + id.slice(0, 12));
        store.done[id] = 1; save(); nextItem(id); location.href = '/u/0/'; return;
      }
      sessionStorage.setItem(nk, String(nc + 1));
      pushLog('CHAIN', 'страница не про ' + id.slice(0, 12) + ' → перехожу на её фото-страницу (попытка ' + (nc + 1) + '/3)');
      location.href = '/u/0/photo/' + id;
      return;
    }
    function freshSignal() {
      var bt = document.body.innerText || '';
      // главный сигнал — бейдж корзины на фото-странице самого фото (единственный надёжный признак реального перемещения)
      if (badgePresent() && /\/photo\//.test(location.pathname)) return 'бейдж корзины на фото-странице';
      if (/\/trash/.test(location.pathname)) return 'NAV на /trash';
      if (window.__gsTrashRpcTs && window.__gsTrashRpcTs > tTs) return 'RPC корзины XwAOJf 200';
      var m = bt.match(/(\d+)\ фото перемещено в корзину/);
      if (m && parseInt(m[1], 10) > tBefore) return 'тост: ' + m[1] + ' фото перемещено';
      return null;
    }
    function confirm(sig) {
      if (done) return; done = true;
      clearInterval(watch);
      window.__gsChainRunning = false;
      try { sessionStorage.removeItem('gs_pending_verify'); } catch (e) {}
      // приоритет: точный id из RPC корзины (source-path), потом URL страницы, потом id свайпа
      var actual = id;
      var src = 'свайп';
      if (window.__gsTrashRpcTs && window.__gsTrashRpcTs > tTs && window.__gsTrashRpcId) { actual = window.__gsTrashRpcId; src = 'RPC'; }
      else { var mm = location.pathname.match(/\/photo\/([A-Za-z0-9_-]{10,})/); if (mm && mm[1]) { actual = mm[1]; src = 'URL'; } }
      store.done[actual] = 1; save();
      shiftPend(actual);
      pushLog('TRASH', 'подтверждено (' + sig + ', ' + src + '), id=' + actual.slice(0, 12) + (actual !== id ? ' (свайп был ' + id.slice(0, 12) + ')' : ''));
      nextItem(actual);
      if (/\/trash/.test(location.pathname) || /\/photo\//.test(location.pathname)) location.href = '/u/0/';
    }
    var watch = setInterval(function () {
      if (done) return;
      var sig = freshSignal();
      if (sig) { confirm(sig); return; }
      var dlg = document.querySelector('[role=dialog]');
      if (dlg && dlg.offsetHeight > 0) {
        var db = btnMatch(/переместить|продолжить|подтвердить|удалить/i, dlg);
        if (db) {
          if (!window.__gsDlgClicked) { window.__gsDlgClicked = true; window.__gsDlgTime = Date.now(); clickEl(db, 'Удалить в диалоге'); }
          else if (Date.now() - (window.__gsDlgTime || 0) > 3000) { window.__gsDlgTime = Date.now(); clickEl(db, 'Удалить в диалоге (повтор)'); }
        }
      }
      var menuOvs = [...document.querySelectorAll('[role=menu]')].filter(function (m) { return m.offsetHeight > 0; });
      var menuOv = null, mi = null;
      for (var mo = 0; mo < menuOvs.length; mo++) {
        var c = btnMatch(/только текущее фото|в корзину/i, menuOvs[mo]);
        if (c) { menuOv = menuOvs[mo]; mi = c; break; }
      }
      if (menuOv && !window.__gsMenuClicked) {
        window.__gsMenuClicked = true; clickEl(mi, (mi.textContent || '').trim().slice(0, 24) + ' из меню');
      }
    }, 400);
    // попытка 1: иконка (проверено живьём — перемещает, тост появляется на сетке после редиректа)
    var icon = document.querySelector('[aria-label="В корзину"]');
    if (icon) { clickEl(icon, 'В корзину (иконка)'); }
    else { var tb = btnMatch(/^в корзину$/i, document); if (tb) { clickEl(tb, 'В корзину (текст)'); } }
    // попытка 2 (+5с): лонг-пресс по фото → контекст-меню → «Только текущее фото»
    // (клик по «Доп. действия» в текущем UI открывает пустое меню; рабочий триггер — лонг-пресс, проверено на живом юзере 17.12)
    function longPressPhoto() {
      try {
        var cx = Math.round(window.innerWidth / 2), cy = Math.round(window.innerHeight * 0.42);
        var el = document.elementFromPoint(cx, cy) || document.body;
        var t = new Touch({ identifier: 71, target: el, clientX: cx, clientY: cy });
        el.dispatchEvent(new TouchEvent('touchstart', { touches: [t], targetTouches: [t], changedTouches: [t], bubbles: true, cancelable: true }));
        pushLog('CHAIN', 'ЛОНГ-ПРЕСС по фото → ждём контекст-меню');
        setTimeout(function () {
          if (done) return;
          el.dispatchEvent(new TouchEvent('touchend', { touches: [], targetTouches: [], changedTouches: [t], bubbles: true, cancelable: true }));
          pushLog('CHAIN', 'ЛОНГ-ПРЕСС: touchend');
        }, 1100);
      } catch (e) {}
    }
    setTimeout(function () { if (!done) longPressPhoto(); }, 5000);
    // попытка 3 (+10с): повтор иконки
    setTimeout(function () {
      if (done) return;
      var i2 = document.querySelector('[aria-label="В корзину"]');
      if (i2) { i2.click(); pushLog('CHAIN', 'КЛИК «В корзину (повтор иконки)»'); }
    }, 10000);
    // попытка 4 (+12с): второй лонг-пресс (если первое меню не сработало)
    setTimeout(function () { if (!done) longPressPhoto(); }, 12000);
    // финал (+20с): нет свежих сигналов → на сетку, BOOT-верификация по тосту
    setTimeout(function () {
      if (done) return;
      var sig = freshSignal();
      if (sig) { confirm(sig); return; }
      pushLog('CHAIN', 'нет сигнала за 20с → верификация на свежей фото-странице (бейдж), id=' + id.slice(0, 12));
      location.href = '/u/0/photo/' + id;
    }, 20000);
    window.__gsDlgClicked = false;
    window.__gsMenuClicked = false;
    window.__gsChainRunning = true;
  }

  function doTrash(id) {
    hideHint();
    stopScroll();
    // помечаем, что фото попало сюда из-за свайпа влево — BOOT AUTOTRASH должен цепочку именно для него
    try { sessionStorage.setItem('gs_pending_verify', id); } catch (e) {}
    pendChain(id); // персистентная очередь удаления: даже при быстром свайпе подряд фото не потеряется
    // ПРЯМОЕ удаление с текущей страницы: mediaKey из перехваченного ответа сетки + свежий at из последнего RPC.
    // Нет фото-страницы, нет диалога Google, нет его перезагрузки — одно движение, ноль миганий.
    var mkD = (window.__gsMediaMap || {})[id] || '';
    var atD = '', urlD = '';
    try {
      var capD = JSON.parse(localStorage.getItem('gs_rpc_capture') || '[]');
      var lastD = capD[capD.length - 1];
      if (lastD) { urlD = lastD.url || ''; var amD = (lastD.body || '').match(/at=([^&]+)/); if (amD) atD = decodeURIComponent(amD[1]); }
    } catch (e) {}
    if (CFG.useDirectRpc && mkD && atD && urlD) {
      var uD = urlD.replace(/rpcids=[^&]+/, 'rpcids=XwAOJf');
      var bodyD = 'f.req=' + encodeURIComponent('[[["XwAOJf","[null,1,[\\"' + mkD + '\\",3,null,null,null,null,null,2]",null,"generic"]]]') + '&at=' + encodeURIComponent(atD);
      pushLog('TRASH', 'grid-direct: XwAOJf mediaKey=' + mkD.slice(0, 10) + ' id=' + id.slice(0, 12) + ' url=' + uD.slice(0, 260));
      fetch(uD, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' }, body: bodyD }).then(function (r) {
        pushLog('TRASH', 'grid-direct XwAOJf ' + r.status + ' id=' + id.slice(0, 12));
        try { r.clone().text().then(function (t) { pushLog('TRASH', 'grid-direct resp=' + t.slice(0, 400)); }).catch(function () {}); } catch (e) {}
        if (r.status === 200) { window.__gsTrashRpcTs = Date.now(); if (!store.done[id]) { store.done[id] = 1; save(); } shiftPend(id); }
        else pendChain(id);
      }).catch(function (e) { pushLog('TRASH', 'grid-direct err: ' + (e && e.message ? e.message : e)); pendChain(id); });
      try { nextItem(id); render(); } catch (e) {}
      return;
    }
    // уже на странице фото — запускаем цепочку сразу (меню → корзина → диалог → удалить → сетка)
    if (/\/photo\//.test(location.pathname)) {
      if (window.__gsChainRunning) {
        // цепочка уже идёт — подождём её завершения и запустим для этого ID
        pushLog('TRASH', 'цепочка идёт → отложен запуск для ' + id.slice(0, 12) + ' через 2.5с');
        setTimeout(function () { trashChain(id); }, 2500);
        return;
      }
      pushLog('TRASH', 'на странице фото → цепочка сразу, id=' + id.slice(0, 12)); trashChain(id); return;
    }
    var link = document.querySelector('a[href*="/photo/' + id + '"]');
    // единый надёжный путь: сразу показываем следующее фото, редирект на фото-страницу,
    // BOOT AUTOTRASH через 6с удалит текущее — удаление идёт в фоне под оверлеем
    try { nextItem(id); render(); } catch (e) {}
    // мгновенный фолбэк-кадр: превью следующего фото рисуем НА СЕТКЕ сразу (до редиректа) и сохраняем в сессию для фото-страницы
    try {
      var el = $('gs-swipe'); var nid = el && el.dataset.cur;
      if (nid) {
        var ni = null; for (var qz = 0; qz < queue.length; qz++) if (queue[qz].id === nid) { ni = queue[qz]; break; }
        if (ni && ni.thumb) {
          sessionStorage.setItem('gs_next_thumb', ni.thumb);
          sessionStorage.setItem('gs_next_id', nid);
          try { var pre = new Image(); pre.src = ni.thumb; } catch (e2) {}
          // рисую прямо сейчас на сеточной карточке — чёрного окна во время редиректа нет
          el.style.backgroundImage = 'url("' + ni.thumb + '")';
          el.style.backgroundSize = 'cover'; el.style.backgroundRepeat = 'no-repeat'; el.style.backgroundPosition = 'center';
          el.dataset.bgSet = '1';
        }
      }
    } catch (e) {}
    pendChain(id);
    var b = location.href.split('/u/')[0].replace(/\/$/, ''); var u = (location.pathname.match(/\/u\/(\d+)/) || [,'0'])[1];
    pushLog('TRASH', 'фон: следующее фото показано, фото ' + id.slice(0, 12) + ' в очереди удаления (попыток: ' + (JSON.parse(localStorage.getItem('gs_pending_chain') || '[]').length) + ')');
    location.href = b + '/u/' + u + '/photo/' + id;
  }

  function build() {
    if ($('gs-swipe')) return; // onPageStarted мог уже повесить #gs-bg — переиспользуем, не дублируем
    var host = document.body || document.documentElement;
    if (!host) return;
    // единый style-блок: press-состояния, focus-кольца, tabular-nums для счётчика, tap-highlight
    var styleEl = document.createElement('style');
    styleEl.textContent =
      '#gs-bar2 button,#gs-top button,#gs-logov button{transition:transform .15s ease-out;-webkit-tap-highlight-color:transparent}' +
      '#gs-bar2 button:active,#gs-top button:active,#gs-logov button:active{transform:scale(.96)}' +
      '#gs-swipe button:active{transform:scale(.96);-webkit-tap-highlight-color:transparent}' +
      '#gs-back:focus-visible,#gs-collect:focus-visible,#gs-next:focus-visible,#gs-out:focus-visible,#gs-ok:focus-visible,#gs-logov button:focus-visible{outline:2px solid #4c8dff;outline-offset:2px}' +
      '#gs-topcnt{font-variant-numeric:tabular-nums}';
    (document.head || host).appendChild(styleEl);
    var bg = $('gs-bg');
    if (!bg) {
      bg = document.createElement('div'); bg.id = 'gs-bg';
      bg.style.cssText = 'position:fixed;inset:0;z-index:99990;background:#0d0f12;';
      host.appendChild(bg);
    }

    var top = document.createElement('div'); top.id = 'gs-top';
    top.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:99995;padding:16px 20px;display:flex;align-items:center;justify-content:space-between;pointer-events:none;background:rgba(13,15,18,.97);';
    ins(top, '<button id="gs-back" aria-label="Назад" style="pointer-events:auto;width:40px;height:40px;border:none;border-radius:999px;background:#16181c;border:1px solid #22262c;color:#aab2bd;font-size:18px;font-weight:800;margin-right:10px;display:flex;align-items:center;justify-content:center;line-height:1;padding-bottom:2px">←</button>' +
      '<div id="gs-topcnt" role="status" aria-live="polite" style="font-size:12px;color:#9aa3af;background:#16181c;border:1px solid #22262c;border-radius:999px;padding:6px 12px;pointer-events:none">—</div>');
    host.appendChild(top);
    var gb = $('gs-back');
    if (gb) gb.onclick = function () { if (window.history.length > 1) history.back(); else location.href = 'https://photos.google.com/u/0/'; };

    // лонг-пресс верхней панели (800мс) → оверлей с логами + кнопки «Скопировать»/«Скачать»
    var lpTimer = null;
    top.addEventListener('touchstart', function () { lpTimer = setTimeout(showLogs, 800); });
    top.addEventListener('touchend', function () { if (lpTimer) { clearTimeout(lpTimer); lpTimer = null; } });
    top.addEventListener('touchmove', function () { if (lpTimer) { clearTimeout(lpTimer); lpTimer = null; } });
    function showLogs() {
      var old = $('gs-logov'); if (old) old.remove();
      var ov = document.createElement('div'); ov.id = 'gs-logov';
      ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-label', 'Логи приложения');
      ov.style.cssText = 'position:fixed;inset:0;z-index:99999;background:#0d0f12;display:flex;flex-direction:column;padding:14px;';
      var hd = document.createElement('div');
      hd.style.cssText = 'display:flex;align-items:center;gap:10px;margin-bottom:10px;flex:none;';
      var ttl = document.createElement('div'); ttl.textContent = 'Логи (' + LOGS.length + ')'; ttl.style.cssText = 'font-size:14px;font-weight:700;color:#e6e8eb;flex:1;';
      var bCopy = document.createElement('button'); bCopy.textContent = 'Скопировать'; bCopy.style.cssText = 'padding:9px 16px;border:none;border-radius:999px;background:#2f6feb;color:#fff;font-size:13px;font-weight:600;';
      var bDl = document.createElement('button'); bDl.textContent = 'Скачать'; bDl.style.cssText = 'padding:9px 16px;border:none;border-radius:999px;background:#22252b;color:#9aa3af;font-size:13px;font-weight:600;';
      var bClose = document.createElement('button'); bClose.textContent = '✕'; bClose.style.cssText = 'width:38px;height:38px;border:none;border-radius:999px;background:#22252b;color:#ff5c5c;font-size:16px;font-weight:800;display:flex;align-items:center;justify-content:center;line-height:1';
      hd.appendChild(ttl); hd.appendChild(bCopy); hd.appendChild(bDl); hd.appendChild(bClose);
      var pre = document.createElement('pre');
      pre.style.cssText = 'flex:1;overflow:auto;overscroll-behavior:contain;background:#16181c;border:1px solid #22262c;border-radius:14px;padding:12px;font-size:11px;line-height:1.5;color:#aab2bd;white-space:pre-wrap;word-break:break-all;margin:0;';
      pre.textContent = dumpLogs();
      ov.appendChild(hd); ov.appendChild(pre);
      host.appendChild(ov);
      bClose.onclick = function () { ov.remove(); };
      bCopy.onclick = function () {
        try { navigator.clipboard.writeText(dumpLogs()); bCopy.textContent = 'Скопировано ✓'; setTimeout(function () { bCopy.textContent = 'Скопировать'; }, 1500); }
        catch (e) { pre.textContent = dumpLogs(); }
      };
      bDl.onclick = function () {
        try {
          var blob = new Blob([dumpLogs()], { type: 'text/plain' });
          var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'gphotos-swipe-logs.txt'; a.click();
          bDl.textContent = 'Скачано ✓'; setTimeout(function () { bDl.textContent = 'Скачать'; }, 1500);
        } catch (e) { pushLog('LOGERR', 'скачивание: ' + e.message); }
      };
      pushLog('LOGS', 'оверлей открыт, записей=' + LOGS.length);
      bClose.focus();
    }
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { var o = $('gs-logov'); if (o) o.remove(); }
    });

    var card = document.createElement('div'); card.id = 'gs-swipe';
    card.style.cssText = 'position:fixed;left:18px;right:18px;top:64px;bottom:118px;z-index:99991;border-radius:28px;background:#14161a center/cover no-repeat;display:none;flex-direction:column;justify-content:flex-end;touch-action:pan-y;overflow:hidden;box-shadow:0 22px 60px rgba(0,0,0,.55);transition:transform .12s ease-out;';
    ins(card, '<div id="gs-overlay" style="position:absolute;inset:0;pointer-events:none;opacity:0;background:rgba(255,77,79,.0);transition:opacity .45s ease-out, background .3s ease"></div>' +
      '<div id="gs-badge-l" style="position:absolute;top:24px;left:20px;transform:rotate(-12deg);border:2px solid #ff5c5c;color:#ff5c5c;padding:7px 16px;border-radius:12px;font-size:13px;font-weight:800;letter-spacing:.05em;opacity:0;background:rgba(10,12,14,.5)">УДАЛИТЬ</div>' +
      '<div id="gs-badge-r" style="position:absolute;top:24px;right:20px;transform:rotate(12deg);border:2px solid #34d399;color:#34d399;padding:7px 16px;border-radius:12px;font-size:13px;font-weight:800;letter-spacing:.05em;opacity:0;background:rgba(10,12,14,.5)">ОСТАВИТЬ</div>' +
      '<div style="background:linear-gradient(180deg,rgba(0,0,0,0) 0%,rgba(8,10,12,.82) 100%);padding:26px 16px 14px;text-align:center">' +
      '<div id="gs-hint" style="display:inline-block;font-size:12px;color:#aab2bd;background:rgba(16,18,22,.72);border:1px solid #23272e;border-radius:999px;padding:7px 14px">← удалить · → оставить</div></div>');
    host.appendChild(card);
    var onPhoto = /\/photo\//.test(location.pathname);
    var onTrash = /\/trash/.test(location.pathname);
    if (onPhoto || onTrash) card.style.display = 'none';
    var x0 = null, y0 = null;
    // единый путь действия: свайп и кнопки делают одно и то же (альтернатива жесту одним тапом, WCAG 2.5.7)
    function fireDir(dir, viaBtn) {
      var id = card.dataset.cur; if (!id) return;
      pushLog('SWIPE', (dir < 0 ? '← УДАЛИТЬ' : '→ ОСТАВИТЬ') + (viaBtn ? ' (кнопка)' : '') + ' card=' + id.slice(0, 12));
      if (REDUCE) {
        card.style.transition = 'opacity .2s ease-out';
        card.style.transform = 'scale(.98)';
        card.style.opacity = '0';
      } else {
        card.style.transition = 'transform .35s cubic-bezier(.22,.9,.32,1)';
        card.style.transform = 'translateX(' + (dir * 150) + '%) rotate(' + (dir * 14) + 'deg) scale(.92)';
      }
      setTimeout(function () {
        card.style.transition = 'none'; card.style.transform = ''; card.style.opacity = '1';
        if (dir < 0) doTrash(id); else { store.kept[id] = 1; save(); hideHint(); nextItem(id); }
      }, 220);
    }
    var al = $('gs-act-l'), ar = $('gs-act-r');
    if (al) { al.ontouchend = function (e) { e.stopPropagation(); }; al.onclick = function (e) { e.stopPropagation(); fireDir(-1, true); }; }
    if (ar) { ar.ontouchend = function (e) { e.stopPropagation(); }; ar.onclick = function (e) { e.stopPropagation(); fireDir(1, true); }; }
    card.ontouchstart = function (e) { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; card.style.transition = 'none'; pushLog('TOUCH', 'start x=' + x0 + ' y=' + y0 + ' card=' + (card.dataset.cur || '?').slice(0, 12)); };
    card.ontouchmove = function (e) {
      if (x0 == null) return;
      var dx = e.touches[0].clientX - x0;
      card.style.transform = 'translateX(' + dx + 'px)' + (REDUCE ? '' : ' rotate(' + (dx / 22) + 'deg)');
      var ov = $('gs-overlay');
      if (ov) {
        var level = Math.min(0.85, Math.abs(dx) / 220);
        ov.style.opacity = String(level);
        ov.style.background = dx < 0 ? 'rgba(255,77,79,' + level + ')' : 'rgba(46,204,113,' + level + ')';
      }
      var bl = $('gs-badge-l'), br = $('gs-badge-r');
      if (bl) { bl.style.opacity = dx < -50 ? '1' : '0'; bl.style.transition = REDUCE ? 'opacity .15s ease' : 'opacity .15s ease, transform .18s cubic-bezier(.34,1.56,.64,1)'; bl.style.transform = (dx < -50 && !REDUCE) ? 'rotate(-12deg) scale(1.12)' : (REDUCE ? 'rotate(-12deg)' : 'rotate(-12deg) scale(1)'); }
      if (br) { br.style.opacity = dx > 50 ? '1' : '0'; br.style.transition = REDUCE ? 'opacity .15s ease' : 'opacity .15s ease, transform .18s cubic-bezier(.34,1.56,.64,1)'; br.style.transform = (dx > 50 && !REDUCE) ? 'rotate(12deg) scale(1.12)' : (REDUCE ? 'rotate(12deg)' : 'rotate(12deg) scale(1)'); }
    };
    card.ontouchend = function (e) {
      if (x0 == null) return;
      var dx = e.changedTouches[0].clientX - x0;
      var dy = e.changedTouches[0].clientY - y0;
      x0 = null;
      var ov = $('gs-overlay');
      if (ov) { ov.style.transition = 'opacity .45s ease-out'; ov.style.opacity = '0'; }
      var bl = $('gs-badge-l'), br = $('gs-badge-r');
      if (bl) bl.style.opacity = '0'; if (br) br.style.opacity = '0';
      var id = card.dataset.cur; if (!id) return;
      var adx = Math.abs(dx), ady = Math.abs(dy);
      // доминанта решает: у человека большой свайп всегда сопровождается дрейфом пальца по вертикали —
      // старый порог |dy|>60 съедал горизонтальные свайпы с дрейфом 100+px (живой тест 17.12)
      if (adx <= CFG.tapMax && ady <= CFG.vertMax) {
        pushLog('SWIPE', 'TAP → оригинал card=' + id.slice(0, 12) + ' dx=' + dx + ' dy=' + dy);
        card.style.transform = '';
        var uPart = (location.href.match(/\/u\/\d+/) || ['/u/2'])[0];
        var base = location.href.split('/u/')[0];
        location.href = base + uPart + '/photo/' + id;
      } else if (ady > adx) {
        // вертикаль доминирует — это скролл/прокрутка, не свайп
        card.style.transition = 'transform .12s ease-out';
        card.style.transform = '';
        pushLog('SWIPE', 'VERT игнор dy=' + Math.round(dy) + ' dx=' + Math.round(dx));
      } else if (dx < -CFG.swipeMin) {
        pushLog('SWIPE', '← УДАЛИТЬ card=' + id.slice(0, 12) + ' dx=' + Math.round(dx));
        fireDir(-1, false);
      } else if (dx > CFG.swipeMin) {
        pushLog('SWIPE', '→ ОСТАВИТЬ card=' + id.slice(0, 12) + ' dx=' + Math.round(dx));
        fireDir(1, false);
      } else {
        // слабый горизонтальный жест ниже порога — карточка возвращается на место
        card.style.transition = 'transform .12s ease-out';
        card.style.transform = '';
        pushLog('SWIPE', 'слабый горизонт dx=' + Math.round(dx) + ' → возврат');
      }
    };

    var bar = document.createElement('div'); bar.id = 'gs-bar2';
    bar.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);bottom:22px;z-index:99992;display:flex;align-items:center;gap:10px;background:rgba(13,15,18,.92);border:1px solid #1c2026;border-radius:999px;padding:10px 14px;backdrop-filter:blur(14px);box-shadow:0 10px 30px rgba(0,0,0,.35);';
    ins(bar, '<button id="gs-collect" style="padding:14px 26px;border:none;border-radius:999px;background:linear-gradient(135deg,#2f6feb,#2456c4);color:#fff;font-size:14px;font-weight:700">Собрать</button>' +
      '<button id="gs-next" aria-label="Обновить очередь" style="width:64px;height:64px;border:none;border-radius:999px;background:#22252b;color:#34d399;font-size:28px;font-weight:700;display:flex;align-items:center;justify-content:center;line-height:1">⟳</button>' +
      '<button id="gs-out" style="font-size:13px;color:#8b93a1;background:none;border:none;padding:12px 10px">Выйти</button>');
    host.appendChild(bar);
    $('gs-collect').onclick = function () { if (onPhoto || onTrash) location.href = 'https://photos.google.com/'; else autoScroll(); };
    $('gs-next').onclick = function () { if (onPhoto || onTrash) location.href = 'https://photos.google.com/'; else autoScroll(); };
    $('gs-out').onclick = function () {
      try { window.AndroidSwipe.logout(); }
      catch (e) { location.href = 'https://accounts.google.com/signin/v2/identifier?continue=https%3A%2F%2Fphotos.google.com%2F&hl=ru'; }
    };

    if (!localStorage.getItem('gs_first21')) {
      var ov = document.createElement('div'); ov.id = 'gs-ov';
      ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-label', 'Как пользоваться приложением');
      ov.style.cssText = 'position:fixed;inset:0;z-index:99993;background:#0d0f12;display:flex;align-items:center;justify-content:center;padding:24px;';
      ins(ov, '<div style="max-width:320px;background:#16181c;border-radius:18px;padding:26px 24px;text-align:center">' +
        '<div style="font-size:20px;font-weight:700;color:#e6e8eb;margin-bottom:14px">Photos Swipe</div>' +
        '<div style="font-size:13px;color:#9aa3af;line-height:1.7;margin-bottom:20px">1. «Выйти» — войти в свой Google-аккаунт.<br>2. «Собрать» — собрать очередь.<br>3. Свайп: влево = корзина (30 дней откат), вправо = оставить.</div>' +
        '<button id="gs-ok" style="padding:12px 28px;border:none;border-radius:999px;background:#2f6feb;color:#fff;font-size:14px;font-weight:600">Начать</button></div>');
      host.appendChild(ov);
      var okBtn = $('gs-ok');
      if (okBtn) okBtn.focus();
      $('gs-ok').onclick = function () { localStorage.setItem('gs_first21', '1'); ov.style.display = 'none'; collect(); render(); autoScroll(); };
    }
    try { render(); } catch (e) { var hh = $('gs-hint'); if (hh) hh.textContent = 'RENDER ERR: ' + (e && e.message ? e.message : String(e)); }
    // страховка: подсказка скрыта после первого действия; на фото-странице каждые 0.5с прячем хром Google,
    // который успевает отрендериться после нашего редиректа и мелькает до первого render()
    setInterval(function () {
      try {
        // хром Google прячем на ВСЕХ страницах (верхняя зона), не только на фото
        var gh2 = document.querySelectorAll('button,[role="button"]');
        for (var g2 = 0; g2 < gh2.length; g2++) {
          var ge2 = gh2[g2];
          if (ge2.closest('#gs-top') || ge2.closest('#gs-bar2') || ge2.closest('#gs-swipe') || ge2.closest('#gs-logov')) continue;
          var gr2 = ge2.getBoundingClientRect();
          // opacity:0 вместо display:none — кнопка невидима для пользователя, но JS-цепочка её кликает
          if (gr2.y >= 0 && gr2.y < 200 && gr2.height > 0 && gr2.width > 0) { ge2.style.opacity = '0'; ge2.style.pointerEvents = 'none'; }
        }
        // диалог Google «Удалить» — нулевая прозрачность: цепочка кликает его JS-кнопки, визуально его нет
        var dlg2 = document.querySelectorAll('[role="dialog"],[role="alertdialog"]');
        for (var d2 = 0; d2 < dlg2.length; d2++) { dlg2[d2].style.opacity = '0'; dlg2[d2].style.pointerEvents = 'none'; }
        // тост «N фото перемещено в корзину» — прячем верхнюю полосу
        var tv2 = document.querySelectorAll('div,span');
        for (var t2 = 0; t2 < tv2.length && t2 < 400; t2++) {
          var tr2 = tv2[t2].getBoundingClientRect();
          if (tr2.y < 160 && tr2.height > 0) {
            var tx2 = tv2[t2].textContent || '';
            if (/перемещено в корзину/.test(tx2) && tx2.length < 90) tv2[t2].style.display = 'none';
          }
        }
        if (localStorage.getItem('gs_hint_done') === '1') {
          var h = $('gs-hint');
          if (h && getComputedStyle(h).display !== 'none') { h.style.transition = 'none'; h.style.opacity = '0'; h.style.display = 'none'; }
        }
      } catch (e) {}
    }, 500);
  }
  build();
  try { document.documentElement.setAttribute('data-gsv', '50'); } catch (e) {}
})();