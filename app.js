/* 사파리 톡투유: 화면을 잇고 운세를 계산하는 코드.
   화면 생김새는 index.html의 <template>에, 글은 data.js에 있어요.
   이름·생일·고민은 이 휴대폰 화면 안에서만 쓰이고 어디에도 저장하거나 보내지 않아요. */
(function () {
  'use strict';

  var D = window.SAFARI_DATA;
  var stage = document.getElementById('stage');
  /* 그림 주소 앞에 붙는 주소와, 타로 풀이를 받아 오는 서버 주소. 둘 다 비어 있으면 미리 써 둔 풀이만 쓴다. */
  var BASE = window.SAFARI_BASE || '';
  var API = window.SAFARI_API || '';
  function asset(p) { return BASE + p; }

  /* 영상(MP4)은 앞 화면을 보는 동안 미리 받아 둔다. 받아 둔 것은 다음 화면에서 곧바로 재생된다. */
  var CLIPS = ['gate-night', 'fairy', 'gate-open', 'jeep-board', 'pit', 'cat'];
  var clipUrl = {};
  (function () { for (var i = 0; i < CLIPS.length; i++) { clipUrl[CLIPS[i].replace('-', '_')] = asset('media/' + CLIPS[i] + '.mp4'); } })();
  var warming = false;
  function warmClips() {
    if (warming || !window.SAFARI_VIDEO || typeof fetch !== 'function' || !window.URL || !URL.createObjectURL) { return; }
    warming = true;
    var list = ['fairy', 'gate-open', 'jeep-board', 'pit', 'cat'];
    var i = 0;
    function next() {
      if (i >= list.length) { return; }
      var name = list[i++];
      fetch(asset('media/' + name + '.mp4')).then(function (r) { return r.ok ? r.blob() : null; }).then(function (b) {
        if (b && b.size > 1000) { clipUrl[name.replace('-', '_')] = URL.createObjectURL(b); }
        next();
      }).catch(next);
    }
    next();
  }
  /* 화면에 놓인 영상을 소리 없이 재생한다 (절전 모드 등으로 막히면 첫 장면 사진이 그대로 보인다) */
  function playVideos() {
    if (!rootEl) { return; }
    var vs = rootEl.querySelectorAll('video');
    for (var i = 0; i < vs.length; i++) {
      if (vs[i].paused) { try { var p = vs[i].play(); if (p && p.catch) { p.catch(function () {}); } } catch (e) {} }
    }
  }
  var BASE_W = 390;
  var MIN_H = 600;
  var MAX_H = 960;
  var stageH = 844;

  /* ---------- 방문자 한 명의 진행 상태 (메모리에만 있음) ---------- */
  var store;
  function resetStore() {
    store = { nick: '', by: '', bm: '', bd: '', bh: '', bn: '', noTime: false,
      animal: -1, hour: -1, course: '', worry: '', cards: null, ai: null, aiState: '' };
  }
  resetStore();

  /* ---------- 달력 계산 ---------- */
  /* 태양의 겉보기 황경(도). 한국 시각으로 받은 날짜·시각을 쓴다. (Meeus의 간략식, 오차 0.01도 안팎) */
  function sunLongitude(y, m, d, hh, mm) {
    var ms = Date.UTC(y, m - 1, d, hh - 9, mm);
    var jd = ms / 86400000 + 2440587.5;
    var T = (jd - 2451545.0) / 36525;
    var L0 = 280.46646 + 36000.76983 * T + 0.0003032 * T * T;
    var M = (357.52911 + 35999.05029 * T - 0.0001537 * T * T) * Math.PI / 180;
    var C = (1.914602 - 0.004817 * T - 0.000014 * T * T) * Math.sin(M) +
      (0.019993 - 0.000101 * T) * Math.sin(2 * M) + 0.000289 * Math.sin(3 * M);
    var om = (125.04 - 1934.136 * T) * Math.PI / 180;
    var lam = L0 + C - 0.00569 - 0.00478 * Math.sin(om);
    return ((lam % 360) + 360) % 360;
  }
  /* 월지: 입춘(황경 315도)부터 30도마다 호랑이, 토끼, 용 … 소. 시간을 모르면 낮 12시로 본다. */
  function monthAnimal(y, m, d, hh, mm) {
    var lam = sunLongitude(y, m, d, hh, mm);
    return Math.floor((((lam - 315) % 360) + 360) % 360 / 30);
  }
  /* 시진: 23~01시 자시(쥐)부터 두 시간씩 */
  function hourBranch(h) { return Math.floor(((h + 1) % 24) / 2); }

  /* ---------- 틀(template)을 화면으로 바꾸는 작은 엔진 ---------- */
  var HOLE = /\{\{\s*([\w.$]+)\s*\}\}/g;
  var ONE = /^\s*\{\{\s*([\w.$]+)\s*\}\}\s*$/;
  function look(path, scope) {
    if (path === 'true') { return true; }
    if (path === 'false') { return false; }
    var parts = path.split('.');
    var v = scope;
    for (var i = 0; i < parts.length; i++) {
      if (v == null) { return undefined; }
      v = v[parts[i]];
    }
    return v;
  }
  function fill(str, scope) {
    if (str.indexOf('{{') < 0) { return str; }
    return str.replace(HOLE, function (_, p) { var v = look(p, scope); return v == null ? '' : String(v); });
  }
  function one(str, scope) {
    var m = ONE.exec(str || '');
    return m ? look(m[1], scope) : undefined;
  }
  function kids(node, scope, out) {
    for (var c = node.firstChild; c; c = c.nextSibling) { build(c, scope, out); }
  }
  function build(node, scope, out) {
    if (node.nodeType === 3) { out.appendChild(document.createTextNode(fill(node.nodeValue, scope))); return; }
    if (node.nodeType !== 1) { return; }
    var tag = node.localName;
    if (tag === 'sc-if') {
      if (one(node.getAttribute('value'), scope)) { kids(node, scope, out); }
      return;
    }
    if (tag === 'sc-for') {
      var list = one(node.getAttribute('list'), scope) || [];
      var as = node.getAttribute('as') || 'item';
      for (var k = 0; k < list.length; k++) {
        var s = Object.create(scope);
        s[as] = list[k];
        kids(node, s, out);
      }
      return;
    }
    var el = document.createElementNS(node.namespaceURI, node.localName);
    if (tag === 'video') { el.muted = true; el.defaultMuted = true; el.playsInline = true; }
    var at = node.attributes;
    for (var i = 0; i < at.length; i++) {
      var name = at[i].name;
      if (name.indexOf('hint-') === 0) { continue; }
      if (/^on/i.test(name)) {
        var fn = one(at[i].value, scope);
        if (typeof fn === 'function') { (el.__h = el.__h || {})[name.slice(2).toLowerCase()] = fn; }
        continue;
      }
      el.setAttribute(name, fill(at[i].value, scope));
    }
    kids(node, scope, el);
    out.appendChild(el);
  }
  /* 새로 만든 화면과 지금 화면을 비교해 달라진 곳만 고친다. 입력 칸의 글과 재생 중인 영상은 건드리지 않는다. */
  function same(a, b) {
    if (a.nodeType !== b.nodeType) { return false; }
    if (a.nodeType !== 1) { return true; }
    if (a.localName !== b.localName) { return false; }
    if (a.getAttribute('data-k') !== b.getAttribute('data-k')) { return false; }
    if (a.localName === 'img' && a.getAttribute('src') !== b.getAttribute('src')) { return false; }
    return true;
  }
  function morph(a, b) {
    if (a.nodeType !== 1) {
      if (a.nodeValue !== b.nodeValue) { a.nodeValue = b.nodeValue; }
      return;
    }
    var i;
    var oa = a.attributes;
    for (i = oa.length - 1; i >= 0; i--) {
      if (!b.hasAttribute(oa[i].name)) { a.removeAttribute(oa[i].name); }
    }
    var na = b.attributes;
    for (i = 0; i < na.length; i++) {
      if (a.getAttribute(na[i].name) !== na[i].value) { a.setAttribute(na[i].name, na[i].value); }
    }
    a.__h = b.__h;
    if (a.localName === 'textarea' || a.localName === 'input') { return; }
    var oc = a.firstChild;
    var nc = b.firstChild;
    while (oc || nc) {
      var onext = oc && oc.nextSibling;
      var nnext = nc && nc.nextSibling;
      if (!nc) { a.removeChild(oc); }
      else if (!oc) { a.appendChild(nc); }
      else if (same(oc, nc)) { morph(oc, nc); }
      else { a.replaceChild(nc, oc); }
      oc = onext;
      nc = nnext;
    }
  }

  /* ---------- 화면 전환 ---------- */
  var cur = null;
  var rootEl = null;
  function renderInto(target) {
    var tpl = document.getElementById('t-' + cur.name);
    var v = cur.vals();
    /* 낮은 화면에서는 위쪽 여백을 줄인다 */
    v.pt56 = stageH < 720 ? '24px' : '56px';
    v.pt48 = stageH < 720 ? '22px' : '48px';
    v.clip = cur.clip;
    kids(tpl.content, v, target);
  }
  function render() {
    if (!cur || !rootEl) { return; }
    var fresh = document.createElement('div');
    renderInto(fresh);
    fresh.className = rootEl.className;
    fresh.setAttribute('data-screen', cur.name);
    morph(rootEl, fresh);
    playVideos();
  }
  function setState(patch) {
    if (!cur) { return; }
    for (var k in patch) { if (Object.prototype.hasOwnProperty.call(patch, k)) { cur.state[k] = patch[k]; } }
    render();
  }
  var SKEY = 'safari-talktoyou-v1';
  function snap() {
    if (!cur) { return {}; }
    if (cur.keep && rootEl) { cur.keep(); }
    return { screen: cur.name, store: store, state: cur.state, deck: cur.deck || null, t: Date.now() };
  }
  function save() {
    try { window.sessionStorage.setItem(SKEY, JSON.stringify(snap())); } catch (e) {}
  }
  function saved() {
    try {
      var d = JSON.parse(window.sessionStorage.getItem(SKEY) || 'null');
      return d && d.t && Date.now() - d.t < 30 * 60 * 1000 ? d : null;
    } catch (e) { return null; }
  }
  document.addEventListener('visibilitychange', function () { if (document.hidden) { save(); } });
  window.addEventListener('pagehide', save);

  function go(name) {
    closeSheet();
    if (cur && cur.unmount) { cur.unmount(); }
    if (rootEl && rootEl.parentNode) { rootEl.parentNode.removeChild(rootEl); }
    if (document.activeElement && document.activeElement.blur) { document.activeElement.blur(); }
    var def = SCREENS[name];
    /* 이 화면이 쓸 영상 주소는 들어올 때 정해 두고 바꾸지 않는다 (도중에 바뀌면 영상이 처음부터 다시 받아진다) */
    var clip = {};
    for (var c in clipUrl) { if (Object.prototype.hasOwnProperty.call(clipUrl, c)) { clip[c] = clipUrl[c]; } }
    cur = { name: name, state: {}, clip: clip };
    for (var k in def) { if (Object.prototype.hasOwnProperty.call(def, k)) { cur[k] = def[k]; } }
    if (cur.init) { cur.init(); }
    rootEl = document.createElement('div');
    rootEl.className = 'screen';
    rootEl.setAttribute('data-screen', name);
    renderInto(rootEl);
    stage.insertBefore(rootEl, stage.firstChild);
    if (cur.mount) { cur.mount(); }
    playVideos();
    fit();
    save();
  }
  function nav(to) {
    if (!SCREENS[to]) { return; }
    if (cur && cur.leave && cur.leave(to) === false) { return; }
    /* 결과 화면에서 처음으로 돌아가면 적은 내용을 모두 지운다 */
    if (to === 'Main' && cur && cur.name !== 'Birth') { resetStore(); }
    go(to);
  }
  stage.addEventListener('click', function (e) {
    var t = e.target;
    while (t && t !== stage) {
      if (t.__h && t.__h.click) { t.__h.click(e); return; }
      if (t.localName === 'a') {
        var m = /^(\w+)\.dc\.html$/.exec(t.getAttribute('href') || '');
        if (m) { e.preventDefault(); nav(m[1]); return; }
      }
      t = t.parentNode;
    }
  });
  /* 입력 칸에서 엔터를 누르면 그 화면의 다음 단추와 같게 동작 */
  stage.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter' || !cur || !e.target || e.target.localName !== 'input') { return; }
    e.preventDefault();
    if (cur.name === 'Birth') { nav('Ticket'); }
  });

  /* 다시 적기 시작하면 오류 글을 지운다 */
  var NEXT = { by: ['bm', 4], bm: ['bd', 2], bd: ['bh', 2], bh: ['bn', 2] };
  stage.addEventListener('input', function (e) {
    if (cur && cur.state && cur.state.err) { setState({ err: '' }); }
    /* 생년월일 칸을 다 채우면 다음 칸으로 넘어간다 */
    var t = e.target;
    var nx = t && cur && cur.name === 'Birth' ? NEXT[t.id] : null;
    if (nx && String(t.value).length >= nx[1]) {
      if (nx[0] === 'bh' && cur.state.noTime) { return; }
      var n = rootEl.querySelector('#' + nx[0]);
      if (n && !n.value) { try { n.focus(); } catch (err) {} }
    }
  });

  function val(id) {
    var el = rootEl && rootEl.querySelector('#' + id);
    return el ? String(el.value || '') : '';
  }
  function setVal(id, v) {
    var el = rootEl && rootEl.querySelector('#' + id);
    if (el) { el.value = v; }
  }
  function preload(list) {
    for (var i = 0; i < list.length; i++) { var im = new Image(); im.src = asset(list[i]); }
  }
  function digits(s) {
    /* 전각 숫자로 적어도 받아 준다 */
    s = String(s).trim().replace(/[０-９]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); });
    return /^\d+$/.test(s) ? parseInt(s, 10) : NaN;
  }
  function needStart() {
    /* 앞 단계 없이 들어온 경우 입구로 돌려보낸다 */
    if (!store.nick || store.animal < 0) { setTimeout(function () { go('Main'); }, 0); return true; }
    return false;
  }

  /* ---------- 화면별 동작 ---------- */
  var SCREENS = {};

  SCREENS.Main = {
    mount: function () {
      if (window.SAFARI_VIDEO) {
        preload(['media/fairy-p.webp', 'media/gate-open-p.webp', 'media/jeep-board-p.webp', 'media/pit-p.webp', 'media/cat-p.webp']);
        setTimeout(warmClips, 700);
      } else {
        preload(['media/fairy.webp']);
      }
    },
    vals: function () { return {}; }
  };

  SCREENS.Birth = {
    init: function () { this.state = { noTime: store.noTime, err: '' }; },
    mount: function () {
      setVal('nick', store.nick); setVal('by', store.by); setVal('bm', store.bm);
      setVal('bd', store.bd); setVal('bh', store.bh); setVal('bn', store.bn);
    },
    keep: function () {
      store.nick = val('nick').trim(); store.by = val('by').trim(); store.bm = val('bm').trim();
      store.bd = val('bd').trim(); store.bh = val('bh').trim(); store.bn = val('bn').trim();
      store.noTime = !!this.state.noTime;
    },
    leave: function (to) {
      this.keep();
      if (to !== 'Ticket') { return true; }
      var err = this.check();
      if (err) { setState({ err: err }); return false; }
      return true;
    },
    check: function () {
      if (!store.nick) { return '이름이나 닉네임을 알려 줘!'; }
      var y = digits(store.by), m = digits(store.bm), d = digits(store.bd);
      var now = new Date();
      var bad = '태어난 날짜를 다시 확인해 줘! (예: 2009 · 3 · 15)';
      if (isNaN(y) || isNaN(m) || isNaN(d)) { return '태어난 해, 월, 일을 숫자로 적어 줘!'; }
      if (y < 1900 || y > now.getFullYear() || m < 1 || m > 12 || d < 1) { return bad; }
      if (d > new Date(y, m, 0).getDate()) { return bad; }
      if (new Date(y, m - 1, d).getTime() > now.getTime()) { return bad; }
      var hh = 12, mm = 0;
      store.hour = -1;
      if (!store.noTime) {
        if (store.bh === '' && store.bn === '') { return '태어난 시간을 적거나 \u2018시간 몰라요\u2019를 눌러 줘!'; }
        hh = digits(store.bh);
        mm = store.bn === '' ? 0 : digits(store.bn);
        if (isNaN(hh) || isNaN(mm) || hh > 23 || mm > 59) { return '시간은 0~23시, 0~59분으로 적어 줘!'; }
        store.hour = hourBranch(hh);
      }
      store.animal = monthAnimal(y, m, d, hh, mm);
      return '';
    },
    vals: function () {
      var self = this;
      var noTime = !!this.state.noTime;
      return {
        toggleNoTime: function () { setState({ noTime: !self.state.noTime, err: '' }); },
        noTimeOn: noTime ? 'true' : 'false',
        timeOp: noTime ? '0.4' : '1',
        ntBg: noTime ? '#5A3B12' : 'rgba(255, 255, 255, 0.5)',
        ntFg: noTime ? '#F7EFD9' : '#2E2313',
        hasErr: !!this.state.err,
        err: this.state.err
      };
    }
  };

  SCREENS.Ticket = {
    init: function () { this.state = { course: '', used: false }; needStart(); },
    mount: function () { if (store.animal >= 0) { preload([D.animals[store.animal].img]); } },
    vals: function () {
      var st = this.state;
      var course = st.course || '';
      var used = !!st.used;
      var fOn = course === 'fortune';
      var tOn = course === 'tarot';
      /* 화면이 낮은 휴대폰에서는 티켓을 조금 줄여 단추와 겹치지 않게 한다 */
      var room = stageH - 228 - (stageH < 720 ? 24 : 56);
      var zoom = Math.max(0.5, Math.min(1, room / 538));
      return {
        nick: store.nick,
        tkZoom: zoom.toFixed(3),
        used: used, unused: !used, noCourse: !course && !used, ready: !!course && !used,
        usedFortune: used && fOn, usedTarot: used && tOn,
        pickFortune: function () { setState({ course: 'fortune' }); if (!window.SAFARI_VIDEO) { preload(['media/gate-open.webp', 'media/jeep-board.webp']); } },
        pickTarot: function () { setState({ course: 'tarot' }); if (!window.SAFARI_VIDEO) { preload(['media/pit.webp', 'media/cat.webp']); } },
        use: function () { if (course) { store.course = course; setState({ used: true }); } },
        fortuneOn: fOn ? 'true' : 'false', tarotOn: tOn ? 'true' : 'false',
        fortuneBg: fOn ? '#D9A441' : '#17110B', fortuneFg: fOn ? '#17110A' : '#F3E9D2',
        tarotBg: tOn ? '#D9A441' : '#17110B', tarotFg: tOn ? '#17110A' : '#F3E9D2',
        stampCourse: tOn ? '타로' : '신년 운세',
        stubT: used ? 'translateY(-14px) rotate(-4deg)' : 'none',
        bodyT: used ? 'translateY(18px) rotate(2.5deg)' : 'none',
        stampT: used ? 'scale(1) rotate(-12deg)' : 'scale(2.2) rotate(-12deg)',
        stampO: used ? '0.9' : '0'
      };
    }
  };

  /* 지프 장면: 게이트, 지프 탑승, 동물 만남이 차례로 저절로 넘어간다 */
  var CLIP_MS = 3984;
  SCREENS.Bus = {
    init: function () { this.state = { scene: 0, started: false, dur: 0 }; this.timer = null; this.clipT0 = 0; needStart(); },
    mount: function () { this.restart(); },
    unmount: function () { this.stop(); },
    stop: function () { if (this.timer) { clearTimeout(this.timer); this.timer = null; } },
    clips: function () { return rootEl ? rootEl.querySelectorAll('[data-clip]') : []; },
    clipsReady: function () {
      var els = this.clips();
      /* 영상은 첫 장면만 준비되면 시작하고, 움직이는 그림은 둘 다 받아질 때까지 기다린다 */
      if (els.length && els[0].localName === 'video') { return els[0].readyState >= 3; }
      for (var i = 0; i < els.length; i++) { if (!els[i].complete) { return false; } }
      return true;
    },
    /* 영상이면 처음으로 되감아 재생하고 true 를 돌려준다 */
    rewind: function (i) {
      var v = this.clips()[i];
      if (!v || v.localName !== 'video') { return false; }
      try { v.currentTime = 0; } catch (e) {}
      try { var p = v.play(); if (p && p.catch) { p.catch(function () {}); } } catch (e2) {}
      return true;
    },
    restart: function () {
      var self = this;
      var P = CLIP_MS;
      this.stop();
      setState({ scene: 0, started: false, dur: 0 });
      var waited = 0;
      var begin = function () {
        if (cur !== self) { return; }
        if (!self.clipT0 && !self.clipsReady() && waited < 5000) {
          waited += 60;
          self.timer = setTimeout(begin, 60);
          return;
        }
        var now = Date.now();
        if (!self.clipT0) { self.clipT0 = now; }
        var first = P - ((now - self.clipT0) % P);
        if (first < 1800) { first += P; }
        if (self.rewind(0)) { first = P; }
        setState({ started: true, dur: first });
        self.timer = setTimeout(function () {
          if (cur !== self) { return; }
          self.rewind(1);
          setState({ scene: 1, dur: P });
          self.timer = setTimeout(function () {
            if (cur !== self) { return; }
            setState({ scene: 2 });
            self.timer = null;
          }, P);
        }, first);
      };
      this.timer = setTimeout(begin, 80);
    },
    vals: function () {
      var self = this;
      var st = this.state;
      var scene = st.scene || 0;
      var started = !!st.started;
      var a = D.animals[Math.max(0, store.animal)];
      var v = {
        nick: store.nick,
        animalName: a.name,
        animalImg: asset(a.img),
        animalAlt: '지프에서 만난 ' + a.name,
        animalLine: a.term + '에 태어난 사람은 ' + a.obj + ' 만나요.',
        replay: function () { self.restart(); },
        isLast: scene === 2,
        notLast: scene !== 2,
        gh: scene === 2 ? '460px' : '250px',
        gs: scene === 2 ? '62%' : '88%',
        wt: !started ? 'none' : ('width ' + ((st.dur || CLIP_MS) / 1000) + 's linear')
      };
      for (var i = 0; i < 3; i++) {
        var n = i + 1;
        v['o' + n] = i === scene ? '1' : '0';
        v['t' + n] = (i < scene || (i === scene && started)) ? 'scale(1)' : 'scale(1.12)';
        v['pe' + n] = i === scene ? 'auto' : 'none';
        v['w' + n] = (i < scene || (i === scene && started)) ? '100%' : '0%';
        v['is' + n] = i === scene;
      }
      return v;
    }
  };

  SCREENS.Result = {
    init: function () { needStart(); },
    text: function () {
      var a = D.animals[Math.max(0, store.animal)];
      var t = '사파리 톡투유 · 2027 새해 운세\n' + store.nick + ' 님이 만난 동물: ' + a.name +
        '\n\n[총운] ' + a.total + '\n[학업·진로운] ' + a.study + '\n[연애·친구운] ' + a.love;
      if (store.hour >= 0) {
        var h = D.hours[store.hour];
        t += '\n[태어난 시간 · ' + h.name + '] ' + h.line;
      }
      return t;
    },
    vals: function () {
      var self = this;
      var a = D.animals[Math.max(0, store.animal)];
      var h = store.hour >= 0 ? D.hours[store.hour] : null;
      return {
        nick: store.nick,
        face: asset(a.face),
        faceAlt: a.name,
        animalSubj: a.subj,
        t1: a.total, t2: a.study, t3: a.love,
        hasHour: !!h,
        hourTitle: h ? '태어난 시간 · ' + h.name + '(' + h.range + ')' : '',
        hourText: h ? h.line : '',
        btnCols: stageH < 800 ? '1.4fr 1fr' : '1fr',
        share: function () { var t = self.text(); openSheet(t, t, ''); }
      };
    }
  };

  SCREENS.TarotPit = {
    init: function () { needStart(); },
    vals: function () { return { nick: store.nick }; }
  };

  SCREENS.TarotAsk = {
    init: function () { this.state = { err: '' }; needStart(); },
    mount: function () { setVal('worry', store.worry); },
    keep: function () { store.worry = val('worry').replace(/\s+/g, ' ').trim(); },
    leave: function (to) {
      this.keep();
      if (to !== 'TarotDraw') { return true; }
      if (store.worry.length < 2) { setState({ err: '고민을 한 줄이라도 적어 줘야 카드를 뽑을 수 있어.' }); return false; }
      return true;
    },
    vals: function () { return { nick: store.nick, useAi: !!API, hasErr: !!this.state.err, err: this.state.err }; }
  };

  function shuffled(n) {
    var a = [], i;
    for (i = 0; i < n; i++) { a.push(i); }
    for (i = n - 1; i > 0; i--) {
      var r;
      try { var b = new Uint32Array(1); window.crypto.getRandomValues(b); r = b[0] / 4294967296; }
      catch (e) { r = Math.random(); }
      var j = Math.floor(r * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }
  function careTopic(text) { return D.topics[0].care && D.topics[0].test.test(text); }
  /* 고민과 고른 카드 석 장을 서버로 보내 AI 풀이를 받아 온다. 안 되면 미리 써 둔 풀이를 쓴다. */
  var readingNo = 0;
  function startReading() {
    store.ai = null;
    store.aiState = '';
    if (!API || !store.cards || careTopic(store.worry) || typeof fetch !== 'function') { return; }
    store.aiState = 'loading';
    var mine = ++readingNo;
    var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    var finished = false;
    function finish(r) {
      if (finished || mine !== readingNo) { return; }
      finished = true;
      clearTimeout(timer);
      store.ai = r;
      store.aiState = r ? 'done' : 'failed';
      if (cur && cur.name === 'TarotResult') { render(); save(); }
    }
    var timer = setTimeout(function () { finish(null); if (ctrl) { try { ctrl.abort(); } catch (e) {} } }, 20000);
    function text(v) { return typeof v === 'string' && v.trim().length >= 4 ? v.trim() : ''; }
    try {
      fetch(API, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-safari': '1' },
        body: JSON.stringify({ worry: store.worry, cards: store.cards }),
        signal: ctrl ? ctrl.signal : undefined
      }).then(function (res) { return res.ok ? res.json() : null; }).then(function (j) {
        var r = j && { lead: text(j.lead), s: text(j.s), a: text(j.a), r: text(j.r) };
        finish(r && r.lead && r.s && r.a && r.r ? r : null);
      }).catch(function () { finish(null); });
    } catch (e) { finish(null); }
  }

  var LAID = 20;
  SCREENS.TarotDraw = {
    /* 22장을 섞어 그중 20장을 엎어 놓는다 */
    init: function () { this.state = { picks: [] }; this.deck = shuffled(D.tarot.length).slice(0, LAID); store.cards = null; needStart(); },
    leave: function (to) {
      if (to !== 'TarotResult') { return true; }
      var p = this.state.picks;
      if (p.length !== 3) { return false; }
      var deck = this.deck;
      store.cards = p.map(function (i) { return deck[i]; });
      startReading();
      return true;
    },
    vals: function () {
      var self = this;
      var picks = this.state.picks;
      var full = picks.length === 3;
      var cards = [];
      function toggle(i) {
        return function () {
          var p = self.state.picks.slice();
          var k = p.indexOf(i);
          if (k >= 0) { p.splice(k, 1); } else if (p.length < 3) { p.push(i); }
          setState({ picks: p });
        };
      }
      for (var i = 0; i < LAID; i++) {
        var idx = picks.indexOf(i);
        var picked = idx >= 0;
        cards.push({
          pick: toggle(i),
          picked: picked,
          badge: picked ? String(idx + 1) : '',
          op: full && !picked ? '0.5' : '1',
          tf: 'rotate(' + (((i * 37) % 7 - 3) * 0.4) + 'deg)' + (picked ? ' translateY(-5px)' : ''),
          shadow: picked ? '0 0 0 2.5px #F0C466, 0 10px 12px rgba(0, 0, 0, 0.65)' : '0 4px 6px rgba(0, 0, 0, 0.65), 0 1px 1px rgba(0, 0, 0, 0.5)',
          on: picked ? 'true' : 'false',
          label: picked ? '카드 ' + (i + 1) + ', ' + (idx + 1) + '번째로 고름' : '카드 ' + (i + 1)
        });
      }
      /* 화면 높이에 따라 4칸×5줄과 5칸×4줄 중 카드 모양에 더 가까운 쪽을 고른다 */
      var gridH = stageH - 164 - (stageH < 720 ? 22 : 48);
      function ratio(cols, rows) { return ((350 - 9 * (cols - 1)) / cols) / ((gridH - 10 * (rows - 1)) / rows); }
      var wide = Math.abs(Math.log(ratio(5, 4) / 0.675)) < Math.abs(Math.log(ratio(4, 5) / 0.675));
      var v = { cards: cards, count: picks.length, done: full, notDone: !full, gCols: wide ? 5 : 4, gRows: wide ? 4 : 5 };
      for (var n = 1; n <= 3; n++) { v['d' + n] = picks.length >= n ? '#D9A441' : 'transparent'; }
      return v;
    }
  };

  var POS = ['지금 상황', '고양이의 조언', '다가올 결과'];
  var PULSE = 'softPulse 1.3s ease-in-out infinite';
  SCREENS.TarotResult = {
    init: function () { if (!needStart() && !store.cards) { setTimeout(function () { go('Main'); }, 0); } },
    lead: function () {
      for (var i = 0; i < D.topics.length; i++) {
        if (D.topics[i].test.test(store.worry)) { return D.topics[i].line; }
      }
      return D.topicDefault;
    },
    /* AI 풀이가 왔으면 그 글을, 아니면 미리 써 둔 글을 쓴다 */
    reading: function (i) {
      var keys = ['s', 'a', 'r'];
      var c = store.cards || [0, 1, 2];
      if (store.aiState === 'done' && store.ai) { return store.ai[keys[i]]; }
      return D.tarot[c[i]][keys[i]];
    },
    text: function (withWorry) {
      var c = store.cards || [0, 1, 2];
      var t = '사파리 톡투유 · ' + store.nick + ' 님의 타로';
      if (withWorry) { t += '\n고민: ' + store.worry; }
      t += '\n';
      for (var i = 0; i < 3; i++) {
        t += '\n[' + POS[i] + ' · ' + D.tarot[c[i]].name + '] ' + this.reading(i);
      }
      return t;
    },
    vals: function () {
      var self = this;
      var c = store.cards || [0, 1, 2];
      var loading = store.aiState === 'loading';
      var ai = store.aiState === 'done' ? store.ai : null;
      var v = {
        nick: store.nick,
        worry: store.worry,
        lead: loading ? '카드를 읽고 있어. 잠깐만 기다려 줘.' : (ai ? ai.lead : this.lead()),
        leadAnim: loading ? PULSE : 'none',
        share: function () {
          if (store.aiState === 'loading') { return; }
          openSheet(self.text(true), self.text(false), 'QR에는 고민 글을 빼고 카드 풀이만 담았어요.');
        }
      };
      for (var i = 0; i < 3; i++) {
        var card = D.tarot[c[i]];
        v['c' + (i + 1)] = {
          num: card.num,
          name: card.name,
          fs: card.name.length <= 3 ? '17px' : '14px',
          text: loading ? '카드를 읽는 중이야…' : this.reading(i),
          anim: loading ? PULSE : 'none'
        };
      }
      return v;
    }
  };

  /* ---------- 결과 저장 창: 글 복사 + QR ---------- */
  var sheet = null;
  function el(tag, style, text) {
    var e = document.createElement(tag);
    if (style) { e.setAttribute('style', style); }
    if (text != null) { e.textContent = text; }
    return e;
  }
  function qrSvg(text) {
    var q;
    try {
      window.qrcode.stringToBytes = window.qrcode.stringToBytesFuncs['UTF-8'];
      q = window.qrcode(0, 'L');
      q.addData(text, 'Byte');
      q.make();
    } catch (e) { return null; }
    var n = q.getModuleCount();
    var pad = 4;
    var size = n + pad * 2;
    var d = '';
    for (var r = 0; r < n; r++) {
      for (var c = 0; c < n; c++) {
        if (q.isDark(r, c)) { d += 'M' + (c + pad) + ' ' + (r + pad) + 'h1v1h-1z'; }
      }
    }
    var NS = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 ' + size + ' ' + size);
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', '결과 글이 담긴 QR 코드');
    svg.setAttribute('shape-rendering', 'crispEdges');
    svg.setAttribute('style', 'display: block; width: 100%; height: 100%');
    var bg = document.createElementNS(NS, 'rect');
    bg.setAttribute('width', size); bg.setAttribute('height', size); bg.setAttribute('fill', '#FFFFFF');
    var p = document.createElementNS(NS, 'path');
    p.setAttribute('d', d); p.setAttribute('fill', '#000000');
    svg.appendChild(bg); svg.appendChild(p);
    return svg;
  }
  function closeSheet() {
    if (sheet && sheet.parentNode) { sheet.parentNode.removeChild(sheet); }
    sheet = null;
  }
  function openSheet(copyText, qrText, qrNote) {
    closeSheet();
    var brass = 'display: flex; align-items: center; justify-content: center; gap: 8px; min-height: 56px; width: 100%; box-sizing: border-box; ' +
      'background: repeating-linear-gradient(90deg, rgba(255, 255, 255, 0.05) 0 1px, rgba(0, 0, 0, 0) 1px 3px), linear-gradient(180deg, #F3D184 0%, #DDAA48 42%, #B5822B 100%); ' +
      'color: #17110A; border: 1px solid #7E5A1B; border-radius: 14px; box-shadow: inset 0 1px 0 rgba(255, 246, 214, 0.8), inset 0 -2px 0 rgba(92, 60, 12, 0.55), 0 6px 10px rgba(0, 0, 0, 0.35); ' +
      'text-shadow: 0 1px 0 rgba(255, 240, 200, 0.55); font-family: \'BM Euljiro\', sans-serif; font-size: 22px; cursor: pointer';
    sheet = el('div', 'position: absolute; inset: 0; z-index: 20; display: flex; align-items: flex-end; background: rgba(8, 6, 4, 0.78); animation: screenIn 0.2s ease-out; font-family: \'Noto Sans KR\', sans-serif; word-break: keep-all');
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-modal', 'true');
    sheet.setAttribute('aria-label', '결과 저장하기');
    var card = el('div', 'width: 100%; max-height: 100%; overflow-y: auto; box-sizing: border-box; padding: 20px 24px 24px; display: flex; flex-direction: column; gap: 12px; ' +
      'background: linear-gradient(160deg, #F7EFD9 0%, #EBDCBA 60%, #DBC79B 100%); color: #2E2313; border-radius: 18px 18px 0 0; box-shadow: 0 -10px 24px rgba(0, 0, 0, 0.6); animation: fadeUp 0.25s ease-out');
    card.appendChild(el('h2', 'margin: 0; font-family: \'BM Euljiro\', sans-serif; font-weight: 400; font-size: 26px; line-height: 1.2', '결과 저장하기'));
    /* 직접 연 웹에서는 휴대폰의 공유 창으로 메모 앱에 바로 보낼 수 있다 (Claude 안에서 열린 페이지에서는 막혀 있다) */
    var canSend = !!API && typeof navigator.share === 'function';
    var plain = 'display: flex; align-items: center; justify-content: center; min-height: 52px; width: 100%; box-sizing: border-box; background: none; color: #2E2313; border: 1px solid #5A3B12; border-radius: 14px; font-family: \'BM Euljiro\', sans-serif; font-size: 20px; cursor: pointer';
    card.appendChild(el('p', 'margin: 0; font-size: 14px; line-height: 1.5', canSend ? '보내기를 누르고 메모 앱을 고르면 바로 저장돼요.' : '글을 복사해 메모 앱에 붙여 넣으면 저장돼요.'));
    var send = null;
    if (canSend) {
      send = el('button', brass, '메모·다른 앱으로 보내기');
      send.type = 'button';
      card.appendChild(send);
    }
    var copy = el('button', canSend ? plain : brass, '글 복사하기');
    copy.type = 'button';
    var status = el('p', 'margin: 0; min-height: 21px; font-size: 14px; line-height: 1.5; font-weight: 700; color: #7A2A12; text-align: center', '');
    status.setAttribute('role', 'status');
    var box = el('textarea', 'display: none; width: 100%; height: 120px; box-sizing: border-box; resize: none; border: 1px solid #8A7446; border-radius: 6px; background: rgba(255, 255, 255, 0.6); color: #2E2313; padding: 10px 12px; font-size: 16px; line-height: 1.5');
    box.readOnly = true;
    box.value = copyText;
    box.setAttribute('aria-label', '결과 글');
    function fallback() {
      box.style.display = 'block';
      var ok = false;
      try { box.focus(); box.select(); box.setSelectionRange(0, copyText.length); ok = document.execCommand('copy'); } catch (e) { ok = false; }
      status.textContent = ok ? '복사했어요. 메모 앱에 붙여 넣어 주세요.' : '아래 글을 길게 눌러 전체 선택한 뒤 복사해 주세요.';
    }
    copy.addEventListener('click', function () {
      var done = function () { status.textContent = '복사했어요. 메모 앱에 붙여 넣어 주세요.'; };
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(copyText).then(done, fallback); }
        else { fallback(); }
      } catch (e) { fallback(); }
    });
    if (send) {
      send.addEventListener('click', function () {
        try {
          navigator.share({ text: copyText }).catch(function (e) {
            if (!e || e.name !== 'AbortError') { status.textContent = '이 휴대폰에서는 보내기가 안 돼요. 글 복사하기를 눌러 주세요.'; }
          });
        } catch (e) { status.textContent = '이 휴대폰에서는 보내기가 안 돼요. 글 복사하기를 눌러 주세요.'; }
      });
    }
    card.appendChild(copy);
    card.appendChild(status);
    card.appendChild(box);
    var svg = qrSvg(qrText);
    if (svg) {
      var qrBox = el('div', 'align-self: center; width: 232px; height: 232px; box-sizing: border-box; padding: 6px; background: #FFFFFF; border: 1px solid #8A7446; border-radius: 8px');
      qrBox.appendChild(svg);
      card.appendChild(qrBox);
      card.appendChild(el('p', 'margin: 0; font-size: 13px; line-height: 1.5; text-align: center', '다른 휴대폰 카메라로 이 QR을 찍으면 결과 글이 나와요.' + (qrNote ? ' ' + qrNote : '')));
    }
    var close = el('button', 'min-height: 52px; width: 100%; box-sizing: border-box; background: none; color: #2E2313; border: 1px solid #5A3B12; border-radius: 14px; font-family: \'BM Euljiro\', sans-serif; font-size: 20px; cursor: pointer', '닫기');
    close.type = 'button';
    close.addEventListener('click', closeSheet);
    card.appendChild(close);
    sheet.appendChild(card);
    sheet.addEventListener('click', function (e) { if (e.target === sheet) { closeSheet(); } });
    stage.appendChild(sheet);
    try { (send || copy).focus({ preventScroll: true }); } catch (e) {}
  }
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') { closeSheet(); } });

  /* ---------- 휴대폰 화면에 맞추기 ---------- */
  function typing() {
    var a = document.activeElement;
    return !!a && (a.localName === 'input' || a.localName === 'textarea');
  }
  function fit(force) {
    var vw = window.innerWidth;
    var vh = window.innerHeight;
    if (!vw || !vh) { return; }
    /* 글을 적는 중에는 자판 때문에 화면 크기가 바뀌어도 다시 맞추지 않는다 */
    if (typing() && force !== true && stage.style.transform) { return; }
    var s = vw / BASE_W;
    var h = vh / s;
    if (h < MIN_H) { h = MIN_H; s = vh / h; }
    if (h > MAX_H) { h = MAX_H; }
    h = Math.round(h);
    var changed = h !== stageH;
    stageH = h;
    stage.style.height = h + 'px';
    stage.style.transform = 'translate(' + ((vw - BASE_W * s) / 2).toFixed(1) + 'px, ' + Math.max(0, (vh - h * s) / 2).toFixed(1) + 'px) scale(' + s.toFixed(4) + ')';
    if (changed) { render(); }
  }
  window.addEventListener('resize', function () { fit(); });
  window.addEventListener('orientationchange', function () { setTimeout(function () { fit(true); }, 250); });
  stage.addEventListener('focusout', function () {
    setTimeout(function () {
      if (typing()) { return; }
      /* 자판이 내려간 뒤 화면이 밀린 채로 남지 않게 제자리로 */
      try { window.scrollTo(0, 0); document.documentElement.scrollTop = 0; document.body.scrollTop = 0; } catch (e) {}
      fit();
    }, 300);
  });

  /* 점검용: 계산 함수와 화면 이동을 콘솔에서 불러 볼 수 있게 내놓는다 */
  window.SAFARI = { sunLongitude: sunLongitude, monthAnimal: monthAnimal, hourBranch: hourBranch,
    go: go, nav: nav, store: function () { return store; }, set: function (p) { for (var k in p) { store[k] = p[k]; } } };

  /* ---------- 시작 ---------- */
  /* 페이지가 새 판으로 바뀌어 다시 열릴 때, 하던 화면과 적은 내용을 그대로 이어 준다 */
  var started = false;
  function start(d) {
    if (started) { return; }
    started = true;
    fit(true);
    try {
      if (d && SCREENS[d.screen] && d.store && typeof d.store === 'object') {
        resetStore();
        for (var k in store) { if (Object.prototype.hasOwnProperty.call(d.store, k)) { store[k] = d.store[k]; } }
        go(d.screen);
        if (d.screen !== 'Bus' && d.state && typeof d.state === 'object') {
          if (Array.isArray(d.deck) && cur.deck) { cur.deck = d.deck; }
          setState(d.state);
        }
        /* 풀이를 기다리던 중에 끊겼으면 다시 받아 온다 */
        if (d.screen === 'TarotResult' && store.aiState === 'loading') { startReading(); render(); }
        return;
      }
    } catch (e) {}
    resetStore();
    go('Main');
  }
  var hot = window.claude && window.claude.hot;
  try {
    if (hot && hot.snapshot) {
      hot.snapshot(snap);
    }
  } catch (e) {}
  if (hot && hot.ready) {
    try { hot.ready(start); } catch (e) { start({}); }
    setTimeout(function () { start(saved() || {}); }, 1500);
  } else {
    start((hot && hot.data) || saved() || {});
  }
})();
