/* Java Hub: two tracks (Java Core, Java Spring), routing, progress, search, flashcards. Plain script, no build step.
   Data: the manifest is inlined in index.html; lessons load from modules/<id>.json on demand;
   data/search.json, data/cards.json and data/tables.json load the first time they are needed. */
(function () {
  'use strict';

  var manifest = JSON.parse(document.getElementById('manifest').textContent);
  var MODS = manifest.modules;
  var TRACKS = manifest.tracks;
  var view = document.getElementById('view');
  var sidebar = document.getElementById('sidebar');
  var scrim = document.getElementById('scrim');
  var menuBtn = document.getElementById('menu-btn');

  // ---------- small helpers ----------
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function el(html) { var t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; }
  function modById(id) { for (var i = 0; i < MODS.length; i++) if (MODS[i].id === id) return MODS[i]; return null; }
  function pct(a, b) { return b ? Math.round((a / b) * 100) : 0; }
  function trackById(id) { return TRACKS.filter(function (t) { return t.id === id; })[0] || null; }
  function trackMods(id) { return MODS.filter(function (m) { return m.track === id; }); }
  function isReady(m) { return m.ready; }
  function shortName(track) { return track.title.replace(/^Java /, ''); }
  // "Module 05" in Java Core, "Spring Module 01" elsewhere: the form the lessons use in pointers.
  function modName(m) { return (m.track === 'core' ? '' : shortName(trackById(m.track)) + ' ') + 'Module ' + m.n; }

  // ======================================================================
  // MOTION HELPERS. Motion answers the learner. CSS transitions, element.animate and
  // View Transitions only; every JS-staged effect checks REDUCED and otherwise just changes state.
  // Durations and easings are read from the tokens in styles.css, so there is one place to tune them.
  // ======================================================================
  // The system preference decides until the learner uses the Motion switch; then their choice does.
  var K_MOTION = 'jch.motion.v1', SYSTEM = window.matchMedia('(prefers-reduced-motion: reduce)'), REDUCED = { matches: false };
  function readMotion() { try { return JSON.parse(localStorage.getItem(K_MOTION)); } catch (e) { return null; } }
  var motionChoice = readMotion();                               // 'on', 'off' or null
  function motionSwitch() {
    return '<button type="button" class="motion-switch" role="switch" data-motion-switch aria-checked="' + !REDUCED.matches + '"><span>Motion</span><span class="ms-track" aria-hidden="true"></span></button>';
  }
  function applyMotion() {
    REDUCED.matches = motionChoice ? motionChoice === 'off' : SYSTEM.matches;
    document.documentElement.dataset.motion = REDUCED.matches ? 'off' : 'on';
    document.querySelectorAll('[data-motion-switch]').forEach(function (b) { b.setAttribute('aria-checked', String(!REDUCED.matches)); });
  }
  applyMotion();
  document.querySelector('.topbar-in').insertAdjacentHTML('beforeend', motionSwitch());
  SYSTEM.addEventListener('change', applyMotion);
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-motion-switch]');
    if (!b) return;
    motionChoice = REDUCED.matches ? 'on' : 'off';
    store.set(K_MOTION, motionChoice);
    applyMotion();
    // show at once what was switched on; diagrams on this page start drawing themselves too
    if (REDUCED.matches) dropFigures();
    else { burst(b.querySelector('.ms-track'), 8, 90); if (current.view === 'module') watchFigures(); }
  });
  function canAnimate() { return !REDUCED.matches && !!Element.prototype.animate; }
  function token(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }
  function ms(name) { return parseFloat(token(name)) || 0; }
  // Returns null when nothing animates, so callers can fall through to the end state.
  function animate(node, frames, opts) {
    if (!node || !canAnimate()) return null;
    var time = typeof opts.duration === 'number' ? opts.duration : ms(opts.duration || '--t-base');
    var o = { duration: time, delay: opts.delay || 0, fill: opts.fill || 'none' };
    var ease = opts.easing || '--ease-out';
    o.easing = ease.indexOf('--') === 0 ? token(ease) || 'ease-out' : ease;
    try { return node.animate(frames, o); } catch (e) { return null; }
  }
  // A stroke that draws itself; the path or circle needs pathLength="1".
  function draw(shape, duration, delay) {
    animate(shape, [{ strokeDasharray: '1 1', strokeDashoffset: 1 }, { strokeDasharray: '1 1', strokeDashoffset: 0 }],
      { duration: duration, delay: delay, fill: 'backwards' });
  }

  // "12 / 24 studied", with the first number able to roll to its new value.
  function countHtml(done, total) { return '<span class="num"><span>' + done + '</span></span> / ' + total + ' studied'; }
  function setCount(node, done, total, how) {
    var was = node.querySelector('.num > span'), old = was ? was.textContent : null;
    node.innerHTML = countHtml(done, total);
    if (!how || old === null || old === String(done)) return;
    var num = node.querySelector('.num'), now = num.firstChild;
    if (how === 'quiet') { animate(now, [{ opacity: 0 }, { opacity: 1 }], { duration: '--t-fast' }); return; }
    if (!animate(now, [{ transform: 'translateY(70%)', opacity: 0 }, { transform: 'none', opacity: 1 }], {})) return;
    var ghost = el('<span class="num-old" aria-hidden="true"></span>');
    ghost.textContent = old;
    num.appendChild(ghost);
    var out = animate(ghost, [{ transform: 'none', opacity: 1 }, { transform: 'translateY(-70%)', opacity: 0 }], { fill: 'forwards' });
    out.onfinish = out.oncancel = function () { ghost.remove(); };
  }

  // One toast at a time: a new one replaces the old one.
  var toastBox = document.getElementById('toast'), toastTimer = 0;
  function showToast(text) {
    clearTimeout(toastTimer);
    var t = el('<div class="toast" title="Dismiss"></div>');
    t.textContent = text;
    toastBox.innerHTML = '';
    toastBox.appendChild(t);
    animate(t, [{ opacity: 0, transform: 'translateY(12px)' }, { opacity: 1, transform: 'none' }], {});
    toastTimer = setTimeout(hideToast, 4000);
  }
  function hideToast() {
    clearTimeout(toastTimer);
    var t = toastBox.firstElementChild;
    if (!t) return;
    var out = animate(t, [{ opacity: 1 }, { opacity: 0 }], { fill: 'forwards' });
    if (out) out.onfinish = function () { t.remove(); }; else t.remove();
  }
  toastBox.addEventListener('click', hideToast);

  // Diagrams assemble once, when they first come into view. Shapes first, then connectors.
  var figObserver = null, figPlayed = null;
  function cellBox(g) {
    // geometry only: a label's foreignObject is 100% of the SVG and would swallow the box
    var x = Infinity, y = Infinity;
    g.querySelectorAll('rect,ellipse,circle,path,polygon,polyline,line,image').forEach(function (n) {
      var b = n.getBBox();
      x = Math.min(x, b.x); y = Math.min(y, b.y);
    });
    return x === Infinity ? { x: 0, y: 0 } : { x: x, y: y };
  }
  function isConnector(g) {
    if (g.querySelector('rect,ellipse')) return false;
    var path = g.querySelector('path');
    return !!path && path.getAttribute('fill') === 'none';   // notes and cylinders are filled paths
  }
  function readingOrder(cells) {
    cells.sort(function (a, b) { return a.y - b.y; });
    var row = 0, top = -Infinity;
    cells.forEach(function (c) { if (c.y - top > 24) { row++; top = c.y; } c.row = row; });
    return cells.sort(function (a, b) { return a.row - b.row || a.x - b.x; });
  }
  // A plain line runs from its start to its end, then its arrowhead and label appear. Dashed lines only fade.
  function drawLink(g, delay) {
    var line = g.querySelector('path'), dashed = line.getAttribute('stroke-dasharray') || line.style.strokeDasharray;
    var len = dashed ? 0 : line.getTotalLength();
    if (!len) { animate(g, [{ opacity: 0 }, { opacity: 1 }], { delay: delay, fill: 'backwards' }); return; }
    animate(line, [{ strokeDasharray: len + ' ' + len, strokeDashoffset: len }, { strokeDasharray: len + ' ' + len, strokeDashoffset: 0 }],
      { duration: '--t-slow', delay: delay, fill: 'backwards' });
    animate(g, [{ opacity: 0 }, { opacity: 1 }], { duration: 1, delay: delay, fill: 'backwards' });
    g.querySelectorAll('path:not([fill="none"]), foreignObject, text').forEach(function (n) {
      animate(n, [{ opacity: 0 }, { opacity: 1 }], { duration: '--t-fast', delay: delay + ms('--t-slow') * .7, fill: 'backwards' });
    });
  }
  function assemble(fig) {
    try {
      var shapes = [], links = [];
      fig.querySelectorAll('.diagram-canvas g[data-cell-id]').forEach(function (g) {
        var id = g.getAttribute('data-cell-id');
        if (id === '0' || id === '1' || g.querySelector('g[data-cell-id]')) return;
        var box = cellBox(g);
        (isConnector(g) ? links : shapes).push({ g: g, x: box.x, y: box.y });
      });
      // shapes arrive from the top left corner outwards, then the connectors are drawn between them; under a second in all
      var step = Math.min(45, 360 / Math.max(1, shapes.length)), after = shapes.length * step + 60;
      shapes.sort(function (a, b) { return a.x + a.y - b.x - b.y; }).forEach(function (c, i) {
        animate(c.g, [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'translateY(0)' }],
          { delay: i * step, fill: 'backwards' });
      });
      var gap = Math.min(40, 240 / Math.max(1, links.length));
      readingOrder(links).forEach(function (c, i) { drawLink(c.g, after + i * gap); });
    } catch (e) { /* the figure simply stays as it is */ }
  }
  function playFigure(fig) {
    if (!figPlayed || figPlayed.has(fig)) return;
    figPlayed.add(fig);
    figObserver.unobserve(fig);
    fig.classList.remove('is-waiting');
    assemble(fig);
  }
  // Figures already on screen start in the same frame as the render or jump, so they never blink.
  function playVisibleFigures() {
    if (!figObserver) return;
    view.querySelectorAll('figure.diagram').forEach(function (fig) {
      if (figPlayed.has(fig) || fig.closest('details:not([open])')) return;
      var r = fig.getBoundingClientRect();
      if (r.height && r.top < window.innerHeight && r.bottom > 0) playFigure(fig);
    });
  }
  function dropFigures() {
    view.querySelectorAll('.is-waiting').forEach(function (f) { f.classList.remove('is-waiting'); });
    if (figObserver) figObserver.disconnect(); figObserver = figPlayed = null;
  }
  function watchFigures() {
    dropFigures();
    if (!canAnimate() || !('IntersectionObserver' in window) || !window.WeakSet) return;
    figPlayed = new WeakSet();
    figObserver = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) { if (en.isIntersecting) playFigure(en.target); });
    }, { rootMargin: '0px 0px -15% 0px' });   // far enough in to be watched; the frame waits empty until then
    view.querySelectorAll('figure.diagram').forEach(function (f) { f.classList.add('is-waiting'); figObserver.observe(f); });
    playVisibleFigures();
  }

  // Finishing something throws a handful of code tokens from the button that did it.
  var TOKENS = ['{ }', ';', '( )', '->', '@', '//', '" "', '::', '<T>', '&&'], TOKEN_INKS = ['--accent', '--hot', '--good', '--alt'];
  function burst(from, count, reach) {
    if (!from || !canAnimate()) return;
    var r = from.getBoundingClientRect();
    for (var i = 0; i < count; i++) {
      var bit = el('<span class="burst" aria-hidden="true"></span>');
      bit.textContent = TOKENS[i % TOKENS.length];
      bit.style.cssText = 'left:' + (r.left + r.width / 2 - 10) + 'px;top:' + (r.top - 4) + 'px;color:' + token(TOKEN_INKS[i % TOKEN_INKS.length]);
      document.body.appendChild(bit);
      // an upward fan, then a short fall; downwards when the button sits at the top of the window
      var angle = Math.PI * (.12 + .76 * (i + Math.random() * .8) / count), far = reach * (.6 + Math.random() * .4);
      var x = -Math.cos(angle) * far, y = -Math.sin(angle) * far * (r.top < 100 ? -1 : 1), turn = (Math.random() - .5) * 220;
      var run = animate(bit, [
        { transform: 'translate(0,0) scale(.4)', opacity: 1, easing: 'cubic-bezier(.1,.7,.3,1)' },
        { transform: 'translate(' + x + 'px,' + y + 'px) rotate(' + turn * .6 + 'deg) scale(1)', opacity: 1, offset: .5, easing: 'cubic-bezier(.5,0,.9,.6)' },
        { transform: 'translate(' + x * 1.15 + 'px,' + (y + reach * .6) + 'px) rotate(' + turn + 'deg) scale(.9)', opacity: 0 }
      ], { duration: 800 + Math.random() * 300, easing: 'linear', fill: 'forwards' });
      run.onfinish = run.oncancel = function (b) { return function () { b.remove(); }; }(bit);
    }
  }
  // Blocks arrive one after another.
  function stagger(nodes, step, rise) {
    Array.prototype.forEach.call(nodes, function (n, i) {
      animate(n, [{ opacity: 0, transform: 'translateY(' + rise + 'px)' }, { opacity: 1, transform: 'none' }], { duration: '--t-bar', delay: i * step, fill: 'backwards' });
    });
  }

  // How far in a page is: the hub, a track, its modules in order, the sections of each. Decides which side the next page enters from.
  function depth(key) {
    if (key === 'home') return 0;
    if (trackById(key)) return 1;
    var mod = modById(String(key).slice(0, 3));
    if (!mod) return null;
    return 2 + MODS.indexOf(mod) * 100 + mod.sections.map(function (s) { return s.id; }).indexOf(key) + 1;
  }
  // A clicked station or ticket hands its title over to the page it opens.
  var titleFrom = null;
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a.station-link, a.tk-go');
    titleFrom = a ? (a.querySelector('h4') || a.closest('.ticket').querySelector('h2')) : null;
  }, true);

  // Page changes go through one place: the content cross-fades, and the last navigation wins.
  var navSeq = 0, shownKey = null, vt = null;
  function swapView(seq, key, paint, onError) {
    var from = titleFrom, root = document.documentElement;
    titleFrom = null;
    function update() {
      if (seq !== navSeq) return;
      var before = view.getBoundingClientRect().top;
      // inside the swap, so the outgoing picture still has its own layout; within a module the marks stay
      if (!railMod || String(key).slice(0, 3) !== railMod.id) clearRail();
      root.classList.toggle('is-home', key === 'home');
      try { paint(); shownKey = key; } catch (e) { if (onError) onError(); else throw e; }
      // the outgoing picture stays where it was on screen even though the page has scrolled
      if (!vt) return;
      root.style.setProperty('--vt-shift', (before - view.getBoundingClientRect().top) + 'px');
      var h1 = from && view.querySelector('h1');
      if (h1 && h1.getBoundingClientRect().bottom > 0) h1.style.viewTransitionName = 'page-title';
    }
    if (!document.startViewTransition || REDUCED.matches || shownKey === null || shownKey === key) { update(); return; }
    var was = depth(shownKey), now = depth(key);
    if (was !== null && now !== null) root.dataset.dir = now > was ? 'fwd' : 'back';
    if (from && view.contains(from)) from.style.viewTransitionName = 'page-title'; else from = null;
    var t = vt = document.startViewTransition(update);
    var quiet = function () { /* a skipped transition rejects; that is expected */ };
    t.ready.catch(quiet);
    t.updateCallbackDone.catch(quiet);
    t.finished.catch(quiet).then(function () {
      if (vt !== t) return;
      vt = null;
      root.style.removeProperty('--vt-shift');
      delete root.dataset.dir;
      var h1 = view.querySelector('h1');
      if (h1) h1.style.viewTransitionName = '';
    });
  }
  // For views that need data: "Loading" appears only if the fetch is actually slow. The key may depend on the data.
  function swapWhenLoaded(seq, key, path, loading, failed, paint) {
    var slow = setTimeout(function () {
      if (seq !== navSeq) return;
      clearRail();
      document.documentElement.classList.remove('is-home');
      view.innerHTML = '<p class="loading">' + loading + '</p>';
      shownKey = 'loading';
    }, 150);
    function fail() {
      clearTimeout(slow);
      if (seq !== navSeq) return;
      clearRail();
      document.documentElement.classList.remove('is-home');
      view.innerHTML = '<p class="load-error">' + failed + '</p>';
      shownKey = 'error';
    }
    load(path).then(function (data) {
      clearTimeout(slow);
      if (seq === navSeq) swapView(seq, typeof key === 'function' ? key(data) : key, function () { paint(data); }, fail);
    }).catch(fail);
  }
  // ====================== end of motion helpers ==========================

  // ---------- storage (one viewer, one browser; the page works without it) ----------
  var store = {
    get: function (k, d) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage unavailable */ } }
  };
  var K_PROGRESS = 'jch.progress.v1', K_CARDS = 'jch.cards.v1', K_LAST = 'jch.last.v1', K_FC = 'jch.fcfilter.v1';
  var progress = store.get(K_PROGRESS, {});   // { sectionId: 1 }
  var cardMarks = store.get(K_CARDS, {});     // { cardId: 'known' | 'again' }
  var lastSeen = store.get(K_LAST, null);     // { id, title, mod }

  // ---------- tracks: the active one, and where each was last read ----------
  var K_TRACK = 'jch.track.v1', K_LAST_TRACKS = 'jch.last.tracks.v1';
  var activeTrack = store.get(K_TRACK, 'core');
  if (!trackById(activeTrack)) activeTrack = 'core';
  var lastByTrack = store.get(K_LAST_TRACKS, {}) || {};          // { trackId: { id, title, mod } }
  // the single key from before there were tracks is always the newest position, so it wins
  if (lastSeen && modById(lastSeen.mod)) lastByTrack[modById(lastSeen.mod).track] = lastSeen;
  function setTrack(id) { if (id !== activeTrack) { activeTrack = id; store.set(K_TRACK, id); } }
  // The last read position of a track, if its module is still there to open.
  function lastIn(trackId) {
    var last = lastByTrack[trackId], m = last && modById(last.mod);
    return m && m.ready && m.track === trackId ? last : null;
  }

  // ---------- study activity (last 60 days, the viewer's local dates) ----------
  var K_ACT = 'jch.activity.v1', K_ACT_TODAY = 'jch.activity.today.v1';
  var activity = store.get(K_ACT, {}) || {};                     // { 'YYYY-MM-DD': n }
  var actToday = store.get(K_ACT_TODAY, {}) || {};               // { day, ids }: what today's n is made of
  function dayKey(d) { return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  function daysAgo(n) { var d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - n); return d; }
  function countOn(d) { return activity[dayKey(d)] || 0; }
  // Undoing only takes back what was counted today, so un-marking old work does not eat today's.
  function recordActivity(item, on) {
    var day = dayKey(new Date());
    if (actToday.day !== day || !actToday.ids) actToday = { day: day, ids: {} };
    if (!!actToday.ids[item] === on) return;
    if (on) actToday.ids[item] = 1; else delete actToday.ids[item];
    var n = Math.max(0, (activity[day] || 0) + (on ? 1 : -1));
    if (n) activity[day] = n; else delete activity[day];
    var oldest = dayKey(daysAgo(59));
    Object.keys(activity).forEach(function (k) { if (k < oldest) delete activity[k]; });
    store.set(K_ACT, activity);
    store.set(K_ACT_TODAY, actToday);
  }
  function activityRow() {
    var WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], MO = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    var squares = '', total = 0;
    for (var i = 13; i >= 0; i--) {
      var d = daysAgo(i), n = countOn(d), level = n >= 6 ? 3 : n >= 3 ? 2 : n >= 1 ? 1 : 0;
      total += n;
      squares += '<span class="day day-' + level + (i === 0 ? ' is-today' : '') + '" title="' + WD[d.getDay()] + ' ' + d.getDate() + ' ' + MO[d.getMonth()] + ': ' + n + ' studied"></span>';
    }
    var streak = 0, back = countOn(daysAgo(0)) ? 0 : 1;          // today may still be empty
    while (countOn(daysAgo(back + streak))) streak++;
    var week = 0;
    for (var w = (new Date().getDay() + 6) % 7; w >= 0; w--) week += countOn(daysAgo(w));   // Monday to today
    var text = [];
    if (streak) text.push('<b>' + streak + '-day streak</b>');
    else text.push('Mark a section as studied to start a streak.');
    if (week) text.push('<span>' + week + ' studied this week</span>');
    return '<div class="activity"><div class="days" role="img" aria-label="Study activity, last 14 days: ' + total + ' studied">' + squares + '</div>' +
      '<p class="activity-text">' + text.join('') + '</p></div>';
  }

  // ---------- data loading ----------
  var cache = {};
  function load(path) {
    if (!cache[path]) {
      cache[path] = fetch(path).then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      }).catch(function (e) { delete cache[path]; throw e; });
    }
    return cache[path];
  }

  // ---------- progress ----------
  function trackable(mod) { return (mod.sections || []).filter(function (s) { return s.kind !== 'refs'; }); }
  function modProgress(mod) {
    var secs = trackable(mod), done = 0;
    secs.forEach(function (s) { if (progress[s.id]) done++; });
    return { done: done, total: secs.length };
  }
  // one track, or both together
  function overallProgress(trackId) {
    var done = 0, total = 0;
    (trackId ? trackMods(trackId) : MODS).filter(isReady).forEach(function (m) { var p = modProgress(m); done += p.done; total += p.total; });
    return { done: done, total: total };
  }
  // The top bar shows the active track; on the hub it has no tag and counts both.
  var tagEl = document.querySelector('.brand-tag'), overallEl = document.getElementById('overall');
  function paintTopbar(how) {
    var track = current.view === 'home' ? null : trackById(activeTrack);
    tagEl.hidden = !track;
    tagEl.textContent = track ? track.tag : '';
    overallEl.title = 'Sections studied in ' + (track ? track.title : 'both tracks');
    var p = overallProgress(track && track.id);
    var fill = document.getElementById('overall-fill'), v = pct(p.done, p.total);
    if (v || fill.style.width) fill.style.width = v + '%';   // nothing to show: no transition from 0 to 0
    setCount(document.getElementById('overall-text'), p.done, p.total, how);
  }

  // ---------- sidebar ----------
  var current = { view: 'home', mod: null };
  // Every page change: what is shown, which track it belongs to, and the chrome around it.
  function enter(name, mod, trackId) {
    current = { view: name, mod: mod };
    if (trackId) setTrack(trackId);
    paintSidebar();
    paintTopbar();
  }
  // A section title; the dot of a hot one stays on the line of the last word.
  function hotTitle(s) {
    return s.hot ? esc(s.title).replace(/\S+$/, '<span class="nowrap">$&<span class="hot-dot" title="Interview hot"></span></span>') : esc(s.title);
  }
  function paintSidebar() {
    var mods = trackMods(activeTrack), cardsTotal = 0, tablesTotal = 0;
    mods.filter(isReady).forEach(function (m) { cardsTotal += m.counts.cards; tablesTotal += m.counts.tables; });
    var on = function (name) { return current.view === name ? ' is-current' : ''; };
    var h = '<a class="side-link side-hub' + on('home') + '" href="#home">Java Hub</a>' +
      '<div class="segmented track-switch" role="group" aria-label="Track">' + TRACKS.map(function (t) {
        var cur = t.id === activeTrack ? ' aria-current="' + (current.view === 'track' ? 'page' : 'true') + '"' : '';
        return '<a class="track-opt" href="#' + t.id + '"' + cur + '>' + esc(t.title) + '</a>';
      }).join('') + '</div>' +
      '<div class="side-links">' +
      '<a class="side-link' + on('track') + '" href="#' + activeTrack + '">Overview</a>' +
      '<a class="side-link' + on('flashcards') + '" href="#flashcards">Interview flashcards <span class="side-count">' + cardsTotal + '</span></a>' +
      '<a class="side-link' + on('tables') + '" href="#tables">Comparison tables <span class="side-count">' + tablesTotal + '</span></a>' +
      '</div><div class="side-heading">Modules</div><ul class="mod-list">';
    mods.forEach(function (m) {
      if (!m.ready) {
        h += '<li><span class="mod-row is-soon"><span class="mod-num">' + m.n + '</span><span class="mod-title">' + esc(m.title) + '</span><span class="mod-state">' + (m.planned ? 'soon' : 'not yet') + '</span></span></li>';
        return;
      }
      var p = modProgress(m), isCur = current.mod === m.id;
      h += '<li><a class="mod-row' + (isCur ? ' is-current' : '') + '" href="#' + m.id + '" data-mod="' + m.id + '"><span class="mod-num">' + m.n + '</span><span class="mod-title">' + esc(m.title) + '</span>' +
        (p.done === p.total
          ? '<span class="mod-state is-done" title="' + p.done + ' of ' + p.total + ' studied"><svg class="mod-badge" viewBox="0 0 18 18" role="img" aria-label="Complete"><circle cx="9" cy="9" r="7.5" pathLength="1" transform="rotate(-90 9 9)"/><path pathLength="1" d="M5.6 9.3l2.3 2.3 4.5-4.8"/></svg></span>'
          : '<span class="mod-state">' + p.done + '/' + p.total + '</span>') + '</a>';
      if (isCur) {
        h += '<ul class="sec-list">';
        m.sections.forEach(function (s) {
          h += '<li><a class="sec-link' + (progress[s.id] ? ' is-done' : '') + '" href="#' + s.id + '" data-sec="' + s.id + '"><span class="tick" aria-hidden="true"></span><span>' + hotTitle(s) + '</span></a></li>';
        });
        h += '<li class="sec-ink" role="presentation" aria-hidden="true" hidden></li></ul>';
      }
      h += '</li>';
    });
    // the rebuild drops keyboard focus: give it back to the same link, unless the drawer has closed
    var held = sidebar.contains(document.activeElement) && document.activeElement.getAttribute('href') ? document.activeElement : null;
    sidebar.innerHTML = h + '</ul>' + motionSwitch();
    if (held && (window.innerWidth > 980 || sidebar.classList.contains('is-open'))) {
      var again = sidebar.querySelector('a.' + held.classList[0] + '[href="' + held.getAttribute('href') + '"]');
      if (again) again.focus({ preventScroll: true });
    }
    paintSubs();
    var ink = sidebar.querySelector('.sec-ink');
    if (ink && inkAt && inkAt.mod === current.mod) {   // rebuilt list: put the bar back before it moves
      placeInk(ink, inkAt);
      ink.hidden = false;
      void ink.offsetHeight;
    }
    applyActive(false);
  }
  // The sub-headings of the open section, listed under it. They are read from the lesson, so they are known once it has loaded.
  var subs = {}, activeSub = null;   // subs: { sectionId: [{ id, title }] }
  function learnSubs(s) {
    if (subs[s.id]) return;
    var t = document.createElement('template');
    t.innerHTML = s.html;
    subs[s.id] = Array.prototype.map.call(t.content.querySelectorAll('h3'), function (h) {
      var at = h.closest('[id]');   // tables and practice tasks carry the id on their box
      return at && { id: at.id, title: headingText(h) };
    }).filter(function (x, i, all) { return x && !(i && all[i - 1] && all[i - 1].title === x.title); });   // a table often repeats the heading above it
  }
  function headingText(h) {
    var copy = h.cloneNode(true);
    copy.querySelectorAll('.badge').forEach(function (b) { b.remove(); });
    return copy.textContent.trim();
  }
  function subList(id) {
    var list = subs[id] || [];
    return list.length ? '<ul class="sub-list">' + list.map(function (x) {
      return '<li><a class="sub-link" href="#' + x.id + '" data-sub="' + x.id + '">' + esc(x.title) + '</a></li>';
    }).join('') + '</ul>' : '';
  }
  function paintSubs() {
    var old = sidebar.querySelector('.sub-list'), link = sidebar.querySelector('.sec-link[data-sec="' + activeSec + '"]');
    if (old) old.remove();
    if (link) link.insertAdjacentHTML('afterend', subList(activeSec));
    markSub();
  }
  function markSub() {
    document.querySelectorAll('.sub-link').forEach(function (a) { a.classList.toggle('is-active', a.dataset.sub === activeSub); });
  }
  // The section being read: bold link plus one bar that glides along the edge of the list.
  var activeSec = null, inkAt = null;
  function placeInk(ink, at) { ink.style.transform = 'translateY(' + at.y + 'px)'; ink.style.height = at.h + 'px'; }
  function applyActive(reveal) {
    var list = sidebar.querySelector('.sec-list');
    if (!list) return;
    var link = null;
    list.querySelectorAll('.sec-link').forEach(function (a) {
      var on = a.dataset.sec === activeSec;
      a.classList.toggle('is-active', on);
      if (on) link = a;
    });
    var ink = list.querySelector('.sec-ink');
    if (!link) { ink.hidden = true; return; }
    inkAt = { mod: current.mod, y: link.parentNode.offsetTop, h: link.parentNode.offsetHeight };
    ink.classList.toggle('is-gliding', !ink.hidden);
    placeInk(ink, inkAt);
    ink.hidden = false;
    if (!reveal) return;
    // scroll only the sidebar, never the page
    var box = sidebar.getBoundingClientRect(), r = link.parentNode.getBoundingClientRect();
    if (r.top < box.top) sidebar.scrollTop -= box.top - r.top + 8;
    else if (r.bottom > box.bottom) sidebar.scrollTop += Math.min(r.bottom - box.bottom, r.top - box.top) + 8;
  }
  // One button, two jobs: on small screens it opens the drawer, on wide ones it hides the list for good.
  var K_NAV = 'jch.nav.v1', WIDE = window.matchMedia('(min-width: 981px)');
  var shell = document.getElementById('layout'), navHidden = store.get(K_NAV, null) === 'hidden';
  function paintMenuBtn() {
    var open = WIDE.matches ? !navHidden : sidebar.classList.contains('is-open');
    menuBtn.setAttribute('aria-expanded', String(open));
    var label = (open ? 'Hide' : 'Show') + ' the module list';
    menuBtn.setAttribute('aria-label', label);
    menuBtn.title = label;
  }
  function setMenu(open) {
    sidebar.classList.toggle('is-open', open);
    scrim.hidden = !open;
    paintMenuBtn();
  }
  function setNavHidden(hidden) {
    // the text reflows: keep the block being read where it is
    var top = document.querySelector('.topbar').offsetHeight, anchor = null;
    if (window.scrollY > 0) {
      view.querySelectorAll('.prose > *, .sec-head, .mod-head > *').forEach(function (el) {
        if (!anchor && el.getBoundingClientRect().bottom > top + 8) anchor = el;
      });
    }
    var before = anchor && anchor.getBoundingClientRect().top;
    var page = view.firstElementChild, x = page && page.getBoundingClientRect().left;
    navHidden = hidden;
    store.set(K_NAV, hidden ? 'hidden' : 'shown');
    shell.classList.toggle('nav-hidden', hidden);
    if (anchor) window.scrollBy({ top: anchor.getBoundingClientRect().top - before, behavior: 'instant' });
    // the lesson keeps its width, so it can glide to its new place instead of jumping
    if (page) animate(page, [{ transform: 'translateX(' + (x - page.getBoundingClientRect().left) + 'px)' }, { transform: 'none' }], { duration: '--t-page' });
    if (!hidden) animate(sidebar, [{ opacity: 0, transform: 'translateX(-32px)' }, { opacity: 1, transform: 'none' }], { duration: '--t-page' });
    if (!hidden) {   // positions could not be measured while the list was hidden
      var ink = sidebar.querySelector('.sec-ink');
      if (ink) ink.hidden = true;
      applyActive(true);
    }
    paintMenuBtn();
  }
  shell.classList.toggle('nav-hidden', navHidden);
  paintMenuBtn();
  WIDE.addEventListener('change', function () { setMenu(false); });
  menuBtn.addEventListener('click', function () {
    if (WIDE.matches) setNavHidden(!navHidden);
    else setMenu(!sidebar.classList.contains('is-open'));
  });
  scrim.addEventListener('click', function () { setMenu(false); });
  sidebar.addEventListener('click', function (e) {
    var a = e.target.closest('a');
    if (!a) return;
    setMenu(false);
    againHere(a, e);
  });
  // A link to the address already shown changes nothing, so no hashchange fires: scroll there again.
  function againHere(a, e) {
    if (a.getAttribute('href') !== location.hash || current.view !== 'module') return;
    e.preventDefault();
    goTo(location.hash.slice(1));
  }

  // ---------- hub and track pages ----------
  var homeSeen = false;
  function renderHome(seq) {
    leaveModule();
    enter('home', null);
    swapView(seq, 'home', paintHub);
  }
  function renderTrack(seq, id) {
    leaveModule();
    enter('track', null, id);
    swapView(seq, id, function () { paintTrack(trackById(id)); });
  }
  // Count up, fill and light the days: first visit of a page load only, and only if there is progress.
  function introHome(done) {
    var first = !homeSeen;
    homeSeen = true;
    if (first) {
      stagger(view.querySelectorAll('.hub-text > *, .ticket, .home-top > * > *'), 70, 18);
    }
    if (!first || !done || !canAnimate()) return;
    var num = view.querySelector('.count'), bar = view.querySelector('.home-status .bar > span');
    var dur = ms('--t-bar'), t0 = null;
    animate(bar, [{ width: '0%' }, { width: bar.style.width }], { duration: '--t-bar' });
    view.querySelectorAll('.ring-arc').forEach(function (arc) {
      animate(arc, [{ strokeDashoffset: arc.getAttribute('data-part') }, { strokeDashoffset: 0 }], { duration: '--t-bar', fill: 'backwards' });
    });
    num.textContent = '0';
    var tick = function (now) {
      if (t0 === null) t0 = now;
      var k = Math.min(1, (now - t0) / dur);
      num.textContent = Math.round(done * (1 - Math.pow(1 - k, 3)));
      if (k < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    setTimeout(function () { num.textContent = done; }, dur + 100);   // even if frames were throttled
    view.querySelectorAll('.day').forEach(function (d, i) {
      animate(d, [{ opacity: 0 }, { opacity: 1 }], { delay: i * 20, fill: 'backwards' });
    });
  }
  function isComplete(m) { if (!m.ready) return false; var p = modProgress(m); return p.done === p.total; }
  // Where to carry on in a track: the module last read there, unless it is finished.
  function currentStation(trackId) {
    var open = function (m) { return m.ready && !isComplete(m); };
    var last = lastIn(trackId), m = last && modById(last.mod);
    return m && open(m) ? m : trackMods(trackId).filter(open)[0] || null;
  }
  // The primary action of a track: continue where it was left, else its first written module.
  function carryOn(trackId) {
    var last = lastIn(trackId), first = trackMods(trackId).filter(isReady)[0];
    if (last) return { href: '#' + last.id, label: 'Continue: ' + last.title };
    return first ? { href: '#' + first.id, label: 'Start with ' + first.title } : null;
  }
  function plural(n, word) { return n + ' ' + word + (n === 1 ? '' : 's'); }
  // The number (or a check) inside a ring that shows the share of sections studied.
  function ringHtml(m, p, complete) {
    var part = p.total ? p.done / p.total : 0;
    return '<span class="station-mark"><svg viewBox="0 0 44 44" aria-hidden="true"><circle class="ring-track" cx="22" cy="22" r="20.5"/>' +
      (part ? '<circle class="ring-arc" cx="22" cy="22" r="20.5" pathLength="1" stroke-dasharray="' + part + ' 1" data-part="' + part + '" transform="rotate(-90 22 22)"/>' : '') +
      (complete ? '<path class="ring-check" d="M14.5 22.5l5 5 10-10.5"/></svg>' : '</svg><span class="station-n">' + m.n + '</span>') + '</span>';
  }
  // The learning path of one track: its stages, one station per module, planned ones not linked.
  function pathHtml(track) {
    var list = [], stageAt = {};
    track.stages.forEach(function (st) {
      st.modules.forEach(function (id, i) { list.push(modById(id)); if (!i) stageAt[id] = st.title; });
    });
    // "Start" only makes sense at the head of the path with nothing studied yet
    var cur = currentStation(track.id), flag = !overallProgress(track.id).done && cur === list.filter(isReady)[0] ? 'Start here' : 'Continue here';
    return list.map(function (m, i) {
      var p = m.ready ? modProgress(m) : { done: 0, total: 0 }, complete = isComplete(m), c = m.counts;
      var cls = 'station' + (complete ? ' is-done' : '') + (m === cur ? ' is-current' : '') + (m.planned ? ' is-planned' : '') + (i && isComplete(list[i - 1]) ? ' from-done' : '');
      var meta = m.ready ? [plural(c.sections, 'section'), 'about ' + Math.round(c.minutes / 60 * 10) / 10 + ' h', plural(c.diagrams, 'diagram'),
        plural(c.tables, 'table'), plural(c.cards, 'interview Q&amp;A')].map(function (t) { return '<span>' + t + '</span>'; }).join(' &middot; ') : '';
      var count = m.planned ? 'Coming soon' : !m.ready ? 'Not written yet' : complete ? '<span class="is-complete">Complete</span>' : p.done + ' / ' + p.total + ' studied';
      var tag = m.ready ? 'a' : 'div';
      return '<li class="' + cls + '">' + (stageAt[m.id] ? '<h3 class="stage">' + esc(stageAt[m.id]) + '</h3>' : '') +
        '<' + tag + ' class="station-link"' + (m.ready ? ' href="#' + m.id + '"' : '') + '>' + ringHtml(m, p, complete) +
        '<div class="station-body"><div class="station-head"><div><h4>' + esc(m.title) + '</h4>' + (m === cur ? ' <span class="station-flag">' + flag + '</span>' : '') + '</div>' +
        '<span class="station-count">' + count + '</span></div><p class="station-sum">' + esc(m.summary) + '</p>' +
        (meta ? '<p class="station-meta">' + meta + '</p>' : '') + '</div></' + tag + '></li>';
    }).join('');
  }

  // One interview question per local day; "Another question" walks on from there until the day changes.
  // scope is a track id on a track page, and empty on the hub, where both tracks take part.
  var qDay = null, qSteps = {};
  function gcd(a, b) { return b ? gcd(b, a % b) : a; }
  function dailyQuestion(scope) {
    var list = (manifest.daily || []).filter(function (q) { return !scope || q.track === scope; }), d = new Date();
    var day = Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5);
    if (day !== qDay) { qDay = day; qSteps = {}; }
    // the list is in module order: a stride that shares no factor with its length mixes the modules
    var stride = 53; while (list.length > 1 && gcd(stride, list.length) !== 1) stride++;
    return list[((day + (qSteps[scope] || 0)) * stride) % list.length];
  }
  function questionHtml(q, scope) {
    var m = modById(q.m);
    return '<span class="lvl lvl-' + q.level + '">' + q.level + '</span><p class="qotd-q">' + q.q + '</p><p class="qotd-mod">' +
      (scope ? '' : esc(trackById(q.track).title) + ' &middot; ') + m.n + ' ' + esc(m.title) + '</p>';
  }
  function questionPanel(scope) {
    var q = dailyQuestion(scope);
    if (!q) return '';
    return '<section class="tint qotd" data-scope="' + scope + '"><h2 class="home-label">Interview question of the day</h2><div class="qotd-body" aria-live="polite">' + questionHtml(q, scope) + '</div>' +
      '<div class="qotd-actions"><button type="button" class="btn" data-q-open="' + q.id + '">See the answer</button>' +
      '<button type="button" class="text-btn" data-q-next>Another question</button></div></section>';
  }
  function nextQuestion() {
    var scope = view.querySelector('.qotd').dataset.scope;
    dailyQuestion(scope);   // resets the steps first if midnight has passed
    qSteps[scope] = (qSteps[scope] || 0) + 1;
    var q = dailyQuestion(scope);
    var body = view.querySelector('.qotd-body');
    body.innerHTML = questionHtml(q, scope);
    animate(body, [{ opacity: 0, transform: 'translateX(16px)' }, { opacity: 1, transform: 'none' }], {});
    view.querySelector('[data-q-open]').dataset.qOpen = q.id;
  }
  var LEGEND_KEY = ['accent', 'Key idea', 'The mental model to keep for the section.'],
    LEGEND_HOT = ['hot', 'Interviewers ask this', 'What is usually asked here and what a strong answer contains.'],
    LEGEND_BAD = ['bad', 'Gotcha', 'Surprising behaviour and common wrong answers.'],
    LEGEND_TABLE = ['alt', 'Comparison', 'Side-by-side table with when to use each option.'];
  var LEGEND = {
    core: [LEGEND_KEY, LEGEND_HOT, LEGEND_BAD, ['good', 'Spring connection', 'Where the concept shows up in Spring, JPA or Hibernate.'],
      LEGEND_TABLE, ['alt', 'Java 21+', 'A badge with the release that introduced a feature.']],
    spring: [LEGEND_KEY, LEGEND_HOT, LEGEND_BAD, ['accent', 'Java Core connection', 'The Java idea a Spring feature builds on: what is the same and what differs.'], LEGEND_TABLE]
  };

  function progressPanel(p) {
    return '<section class="tint home-status"><h2 class="home-label">Your progress</h2>' +
      (p.total ? '<div class="status-num"><span class="count">' + p.done + '</span><small>of ' + p.total + ' sections studied</small></div>' +
        '<div class="bar"><span style="width:' + pct(p.done, p.total) + '%"></span></div>'
        : '<p class="status-none">No lessons to study here yet.</p>') + activityRow() + '</section>';
  }
  // ---------- hub: both tracks as one railway map ----------
  // Each track takes two rows of seven columns: seven stations out, then back from the right.
  // A dotted transfer joins the end of one track to the start of the next.
  var MAP = { w: 1112, h: 500, x0: 66, step: 148, rows: [36, 164, 300, 428] }, mapSeen = false, rideFrame = 0;
  function mapPlan() {
    var at = {}, x0 = MAP.x0, right = x0 + 6 * MAP.step + 92, left = x0 - 46, lines = [], links = [];
    TRACKS.forEach(function (t, k) {
      var y = MAP.rows[2 * k], y2 = MAP.rows[2 * k + 1], end = x0;
      trackMods(t.id).forEach(function (m, i) {
        end = x0 + (i > 6 ? 13 - i : i) * MAP.step;
        at[m.id] = { x: end, y: i > 6 ? y2 : y };
      });
      lines.push({ id: t.id, y: y, d: 'M' + x0 + ' ' + y + 'H' + (right - 30) + 'q30 0 30 30V' + (y2 - 30) + 'q0 30 -30 30H' + end });
      var y3 = MAP.rows[2 * k + 2];
      if (TRACKS[k + 1]) links.push('M' + end + ' ' + y2 + 'H' + (left + 30) + 'q-30 0 -30 30V' + (y3 - 30) + 'q0 30 30 30H' + x0);
    });
    // the whole ride as one path, which the train follows
    var ride = lines.map(function (l, k) { return (k ? l.d.replace(/^M[\d. ]+/, '') : l.d) + (links[k] || '').replace(/^M[\d. ]+/, ''); }).join('');
    return { at: at, lines: lines, links: links, ride: ride };
  }
  function mapHtml(plan) {
    var box = 'viewBox="0 0 ' + MAP.w + ' ' + MAP.h + '" aria-hidden="true"';
    var place = function (x, y) { return 'style="left:' + x / MAP.w * 100 + '%;top:' + y / MAP.h * 100 + '%"'; };
    return '<svg ' + box + '>' + plan.links.map(function (d) { return '<path class="transfer" d="' + d + '"/>'; }).join('') +
      plan.lines.map(function (l) { return '<path class="line line-' + l.id + '" d="' + l.d + '"/>'; }).join('') + '</svg>' +
      '<svg class="over" ' + box + '><path class="ride" d="' + plan.ride + '"/><g class="train"><rect x="-21" y="-13" width="42" height="26" rx="9"/><rect class="pane" x="-12" y="-6" width="9" height="8" rx="2"/><rect class="pane" x="3" y="-6" width="9" height="8" rx="2"/></g></svg>' +
      plan.lines.map(function (l) {
        return '<a class="line-tag line-' + l.id + '" href="#' + l.id + '" ' + place(MAP.x0 - 14, l.y) + '>' + esc(trackById(l.id).title) + '</a>' + trackMods(l.id).map(function (m) {
          var p = plan.at[m.id], full = isComplete(m);
          return '<button type="button" class="stop line-' + l.id + (full ? ' is-done' : '') + '" data-stop="' + m.id + '" aria-pressed="false" ' + place(p.x, p.y) + '><i>' +
            (full ? '<svg viewBox="0 0 12 12" role="img" aria-label="Complete"><path d="M2 6.5l2.8 2.8L10 3.5"/></svg>' : '') + '</i><span>' + esc(m.title) + '</span></button>';
        }).join('');
      }).join('');
  }
  function ticketHtml(m) {
    var p = m.ready ? modProgress(m) : null, last = lastIn(m.track), here = last && last.mod === m.id;
    return '<div class="tk-no">' + m.n + '<small>' + esc(shortName(trackById(m.track))) + '</small></div><div class="tk-body"><h2>' + esc(m.title) + '</h2><p>' + esc(m.summary) + '</p><div class="tk-foot">' +
      (p ? '<span>' + p.done + ' / ' + p.total + ' studied, about ' + Math.round(m.counts.minutes / 60 * 10) / 10 + ' h</span><a class="tk-go" href="#' + (here ? last.id : m.id) + '">' + (p.done === p.total ? 'Read again' : p.done || here ? 'Continue' : 'Get on') + '</a>' : '<span>Coming soon</span>') + '</div></div>';
  }
  // Wires up the painted map: which stop is picked, its ticket, and the train that travels there.
  var pickStop = null;
  function startMap(plan) {
    var ride = view.querySelector('.ride'), train = view.querySelector('.train'), ticket = view.querySelector('.ticket');
    var length = ride.getTotalLength(), stopAt = {}, l = 0, now = 0;
    MODS.forEach(function (m) {   // how far along the ride each stop lies; they come in order
      var p = plan.at[m.id], off = function (d) { var q = ride.getPointAtLength(d); return Math.abs(q.x - p.x) + Math.abs(q.y - p.y); };
      while (l < length && off(l) > 3) l += 3;
      stopAt[m.id] = l = Math.min(l, length);
    });
    function put(d) {
      now = d;
      var p = ride.getPointAtLength(d), a = ride.getPointAtLength(Math.max(0, d - 2)), b = ride.getPointAtLength(Math.min(length, d + 2));
      var turn = Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI;
      if (Math.abs(turn) > 90) turn += 180;   // never upside down on the way back
      train.setAttribute('transform', 'translate(' + p.x + ' ' + p.y + ') rotate(' + turn + ')');
    }
    function travel(to) {
      cancelAnimationFrame(rideFrame);
      if (!canAnimate()) { put(to); return; }
      var from = now, t0 = null, time = Math.min(1500, 450 + Math.abs(to - from) / 2);
      rideFrame = requestAnimationFrame(function step(t) {
        if (!train.isConnected) return;
        if (t0 === null) t0 = t;
        var k = Math.min(1, (t - t0) / time), e = k < .5 ? 4 * k * k * k : 1 - Math.pow(2 - 2 * k, 3) / 2;
        put(from + (to - from) * e);
        if (k < 1) rideFrame = requestAnimationFrame(step);
      });
    }
    pickStop = function (id, quiet) {
      var m = modById(id);
      view.querySelectorAll('.stop').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.stop === id)); });
      ticket.className = 'ticket line-' + m.track;
      ticket.innerHTML = ticketHtml(m);
      if (!quiet) animate(ticket.lastElementChild, [{ opacity: 0, transform: 'translateX(14px)' }, { opacity: 1, transform: 'none' }], {});
      travel(stopAt[id]);
    };
    var start = currentStation(activeTrack) || trackMods(activeTrack)[0];
    if (mapSeen) now = stopAt[start.id];   // the opening ride happens once per page load
    put(now);
    pickStop(start.id, true);
    if (mapSeen) return;
    mapSeen = true;
    view.querySelectorAll('.map .line').forEach(function (path, i) {
      var n = path.getTotalLength();
      animate(path, [{ strokeDasharray: n + ' ' + n, strokeDashoffset: n }, { strokeDasharray: n + ' ' + n, strokeDashoffset: 0 }], { duration: 900, delay: i * 500, easing: '--ease-in-out', fill: 'backwards' });
    });
    view.querySelectorAll('.stop').forEach(function (b, i) {
      animate(b, [{ opacity: 0, transform: 'scale(.7)' }, { opacity: 1, transform: 'none' }], { duration: 260, delay: 80 + i * 50, fill: 'backwards' });
    });
  }
  function paintHub() {
    var p = overallProgress(), plan = mapPlan();
    view.innerHTML = '<div class="home hub"><header class="hub-text"><h1>' + MODS.length + ' stops to a Java interview</h1>' +
      '<p class="lede">Ride Java Core to the end of the line, then change to Spring. Pick any stop to see what is there.</p></header>' +
      '<section class="ticket" aria-label="Chosen stop" aria-live="polite"></section>' +
      '<div class="map">' + mapHtml(plan) + '</div>' +
      '<div class="hub-lower">' + progressPanel(p) + questionPanel('') + '</div></div>';
    document.title = 'Java Hub';
    window.scrollTo(0, 0);
    startMap(plan);
    introHome(p.done);
  }
  function paintTrack(track) {
    var written = trackMods(track.id).filter(isReady);
    var p = overallProgress(track.id), cards = 0, tables = 0, go = carryOn(track.id);
    written.forEach(function (m) { cards += m.counts.cards; tables += m.counts.tables; });
    view.innerHTML = '<div class="home track-page" data-track="' + track.id + '">' +
      '<div class="home-top"><header class="home-head"><h1>' + esc(track.title) + '</h1>' +
      '<p class="lede">' + esc(track.lede) + '</p>' +
      '<div class="status-actions">' + (go ? '<a class="btn btn-primary" href="' + go.href + '">' + esc(go.label) + '</a>' : '<p class="tc-soon">Coming soon</p>') + '</div></header>' +
      progressPanel(p) + '</div>' +
      '<div class="home-grid"><section class="path"><h2>Learning path</h2><ol class="stations">' + pathHtml(track) + '</ol></section>' +
      '<div class="home-side">' + questionPanel(track.id) +
      '<section><h2 class="home-label">Revision tools</h2><div class="tool-links">' +
      '<a class="tool-link" href="#flashcards">Interview flashcards <span>' + plural(cards, 'card') + '</span></a>' +
      '<a class="tool-link" href="#tables">Comparison tables <span>' + plural(tables, 'table') + '</span></a>' +
      '<a class="tool-link" href="#' + track.id + '" id="focus-search">Search everything <span>press /</span></a></div></section>' +
      '<section><h2 class="home-label">How a lesson is marked up</h2><ul class="legend">' +
      (LEGEND[track.id] || LEGEND.core).map(function (l) { return '<li style="--c:var(--' + l[0] + ')"><b>' + l[1] + '</b>' + l[2] + '</li>'; }).join('') +
      '</ul></section></div></div></div>';
    document.title = track.title + ' · Java Hub';
    window.scrollTo(0, 0);
    introHome(p.done);
  }

  // ---------- section marks at the right edge, with a panel of titles and progress (module pages) ----------
  var layout = document.getElementById('layout'), rail = document.getElementById('rail');
  var railMod = null;
  function openRail(open) {
    rail.classList.toggle('is-open', open);
    var b = rail.querySelector('.rail-ticks');
    if (b) b.setAttribute('aria-expanded', String(open));
    if (!open) return;
    var on = rail.querySelector('.rail-sec.is-active'), panel = rail.querySelector('.rail-panel');
    if (on) panel.scrollTop = on.offsetTop - panel.clientHeight / 3;
  }
  function clearRail() { document.documentElement.classList.remove('is-reading'); layout.classList.remove('has-rail'); rail.classList.remove('is-open'); rail.innerHTML = ''; railMod = null; }
  function paintRail(mod) {
    if (railMod === mod) { paintRailProgress(); return; }
    railMod = mod;
    rail.innerHTML = '<button type="button" class="rail-ticks" aria-label="Sections and progress" aria-expanded="false" aria-controls="rail-panel">' +
      mod.sections.map(function (s) { return '<span class="rail-tick" data-sec="' + s.id + '"></span>'; }).join('') + '</button>' +
      '<div class="rail-panel" id="rail-panel"><div class="rail-head"><div class="rail-count"></div><div class="bar"><span></span></div></div><ul>' +
      mod.sections.map(function (s) {
        return '<li><a class="rail-sec" href="#' + s.id + '" data-sec="' + s.id + '"><span class="tick" aria-hidden="true"></span><span>' + esc(s.title) + '</span></a></li>';
      }).join('') + '</ul>' +
      (mod.counts.cards ? '<ul class="rail-links"><li><a href="#flashcards" data-fc-mod="' + mod.id + '">Flashcards (' + mod.counts.cards + ')</a></li></ul>' : '') + '</div>';
    layout.classList.add('has-rail');
    paintRailProgress();
    animate(rail.firstElementChild, [{ opacity: 0 }, { opacity: 1 }], { delay: ms('--t-page'), fill: 'backwards' });   // after the page it belongs to
  }
  function paintRailProgress() {
    if (!railMod) return;
    var p = modProgress(railMod);
    rail.querySelector('.rail-count').innerHTML = countHtml(p.done, p.total);
    rail.querySelector('.rail-head .bar span').style.width = pct(p.done, p.total) + '%';
    rail.querySelectorAll('[data-sec]').forEach(function (e) { e.classList.toggle('is-done', !!progress[e.dataset.sec]); });
  }
  rail.addEventListener('pointerenter', function (e) { if (e.pointerType !== 'touch') openRail(true); });
  rail.addEventListener('pointerleave', function (e) { if (e.pointerType !== 'touch') openRail(false); });
  rail.addEventListener('focusin', function (e) { if (e.target.matches(':focus-visible')) openRail(true); });
  rail.addEventListener('focusout', function (e) { if (e.relatedTarget && !rail.contains(e.relatedTarget)) openRail(false); });
  document.addEventListener('pointerdown', function (e) { if (!rail.contains(e.target)) openRail(false); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && rail.classList.contains('is-open')) openRail(false); });
  // The open section: its dash, its row, and its sub-headings listed under the row. The cover has none.
  function paintRailList(id) {
    var old = rail.querySelector('.sub-list'), row = null;
    if (old) old.remove();
    rail.querySelectorAll('[data-sec]').forEach(function (e) {
      var on = e.dataset.sec === id;
      e.classList.toggle('is-active', on);
      if (on && e.classList.contains('rail-sec')) row = e;
    });
    if (row) row.insertAdjacentHTML('afterend', subList(id));
    if (!id) document.documentElement.classList.remove('is-reading');
    markSub();
  }
  rail.addEventListener('click', function (e) {
    if (e.target.closest('.rail-ticks')) {   // a tap has no hover: it opens and closes the panel
      if (e.pointerType === 'touch' || !rail.classList.contains('is-open')) openRail(!rail.classList.contains('is-open'));
      return;
    }
    var a = e.target.closest('a');
    if (!a) return;
    if (a.dataset.fcMod) pickCards(a.dataset.fcMod);
    else againHere(a, e);
  });

  // ---------- module: a cover page with its contents, then one page per section ----------
  var spy = null;
  function leaveModule() {
    if (spy) { spy.disconnect(); spy = null; }
    dropFigures();
    activeSec = activeSub = null;
  }
  // The section an address belongs to: its own id, or anything inside it (a sub-heading, a table, a question).
  function sectionOf(sections, anchor) {
    return sections.filter(function (s) { return s.id === anchor; })[0] ||
      sections.filter(function (s) { return s.html.indexOf('id="' + anchor + '"') >= 0; })[0] || null;
  }
  // Practice tasks come without ids: number them, so the menus can link to them.
  function nameTasks(sections) {
    sections.forEach(function (s) {
      var n = 0;
      s.html = s.html.replace(/<h3 class="practice-title"/g, function (tag) { return '<h3 id="' + s.id + '-task-' + (++n) + '"' + tag.slice(3); });
    });
  }
  function renderModule(seq, mod, anchor) {
    var page = current.view === 'module' && view.querySelector('.module[data-mod="' + mod.id + '"]'), here = page && document.getElementById(anchor);
    if (here && page.contains(here)) {   // already on this page: only scroll
      activeSec = here.closest('.sec').id;
      enter('module', mod.id, mod.track);
      goTo(anchor);
      playVisibleFigures();
      return;
    }
    leaveModule();
    var known = mod.sections.filter(function (s) { return s.id === anchor; })[0];
    if (known) activeSec = known.id;
    enter('module', mod.id, mod.track);
    var path = 'modules/' + mod.id + '.json';
    if (anchor === mod.id) {
      load(path).catch(function () { /* only a head start: the lesson itself reports a failure */ });
      swapView(seq, mod.id, function () { paintCover(mod); });
      return;
    }
    swapWhenLoaded(seq, function (sections) { nameTasks(sections); return (sectionOf(sections, anchor) || mod).id; }, path, 'Loading ' + esc(mod.title) + '…',
      'This module could not be loaded. Check your connection and reload the page.', function (sections) {
        var s = sectionOf(sections, anchor);
        if (s) paintLesson(mod, sections, s, anchor); else paintCover(mod);
      });
  }
  function paintCover(mod) {
    var c = mod.counts, p = modProgress(mod), last = lastIn(mod.track), secs = mod.sections;
    var from = secs.filter(function (s) { return last && s.id === last.id; })[0], first = secs[0];
    view.innerHTML = '<article class="module" data-mod="' + mod.id + '"><header class="mod-head"><p class="eyebrow">' + esc(modName(mod)) + '</p><h1>' + esc(mod.title) + '</h1><p class="lede">' + esc(mod.summary) + '</p>' +
      '<div class="mod-meta"><span>' + c.sections + ' sections</span><span>about ' + Math.round(c.minutes / 60 * 10) / 10 + ' hours</span><span>' + c.diagrams + ' diagrams</span><span>' + c.tables + ' comparison tables</span><span>' + c.cards + ' interview Q&amp;As</span></div>' +
      '<div class="mod-progress"><a class="btn btn-primary" href="#' + (from || first).id + '">' + (from ? 'Continue: ' + esc(from.title) : 'Start: ' + esc(first.title)) + '</a>' +
      '<div class="bar"><span style="width:' + pct(p.done, p.total) + '%"></span></div><span>' + countHtml(p.done, p.total) + '</span></div></header>' +
      '<ol class="toc">' + secs.map(function (s, i) {
        return '<li><a class="toc-link' + (progress[s.id] ? ' is-done' : '') + '" href="#' + s.id + '"><span class="toc-n">' + (i + 1) + '</span><span>' + hotTitle(s) + '</span><span class="sec-min">' + s.minutes + ' min</span>' +
          (s.kind === 'refs' ? '<span></span>' : '<span class="tick" role="img" aria-label="' + (progress[s.id] ? 'Studied' : 'Not studied') + '"></span>') + '</a></li>';
      }).join('') + '</ol></article>';
    document.title = mod.title + ' · Java Hub';
    paintRail(mod);
    paintRailList(null);
    window.scrollTo(0, 0);
  }
  function paintLesson(mod, sections, s, anchor) {
    var i = sections.indexOf(s), prev = sections[i - 1] || mod, next = sections[i + 1], mods = trackMods(mod.track), after = mods[mods.indexOf(mod) + 1];
    var to = next ? { id: next.id, label: 'Next: ' + next.title }
      : after && after.ready ? { id: after.id, label: 'Next module: ' + after.title } : { id: mod.track, label: 'Back to overview' };
    var tools = s.kind === 'interview'
      ? '<div class="qa-tools" data-qa-tools><button type="button" class="chip" data-lvl="all" aria-pressed="true">All levels</button><button type="button" class="chip" data-lvl="fresher" aria-pressed="false">Fresher</button><button type="button" class="chip" data-lvl="junior" aria-pressed="false">Junior</button><button type="button" class="chip" data-lvl="mid" aria-pressed="false">Mid</button>' +
        '<button type="button" class="chip" data-flag="hot" aria-pressed="false">Hot only</button><button type="button" class="chip" data-flag="trap" aria-pressed="false">Traps only</button><span class="qa-count" data-qa-count></span><span class="spacer"></span>' +
        '<button type="button" class="btn" data-qa-toggle>Open all answers</button><a class="btn" href="#flashcards" data-fc-mod="' + mod.id + '">Practise as flashcards</a></div>'
      : '';
    var arrow = function (d) { return '<span class="arrow" aria-hidden="true">&' + d + 'arr;</span>'; };
    view.innerHTML = '<article class="module" data-mod="' + mod.id + '"><nav class="pager" aria-label="Previous and next section">' +
      '<a class="btn" href="#' + prev.id + '" title="' + esc(prev.title) + '">' + arrow('l') + ' Previous</a><span>' + (i + 1) + ' of ' + sections.length + '</span>' +
      '<a class="btn" href="#' + to.id + '" title="' + esc(to.label.replace(/^Next: /, '')) + '">Next ' + arrow('r') + '</a></nav>' +
      '<section class="sec" id="' + s.id + '" data-kind="' + s.kind + '"><p class="eyebrow"><a href="#' + mod.id + '">' + esc(modName(mod)) + ': ' + esc(mod.title) + '</a></p>' +
      '<div class="sec-head"><h1>' + esc(s.title) + (s.hot ? '<span class="badge badge-hot" title="Asked very often in interviews">Interview hot</span>' : '') + '</h1><span class="sec-min">about ' + s.minutes + ' min</span></div>' +
      '<div class="prose">' + tools + s.html + '</div><div class="sec-foot"><a class="prev-link" href="#' + prev.id + '">' + arrow('l') + ' ' + esc(prev.title) + '</a>' +
      (s.kind !== 'refs' ? '<button type="button" class="done-btn" data-done="' + s.id + '" aria-pressed="' + (progress[s.id] ? 'true' : 'false') + '">' +
        '<svg class="done-mark" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="7"/><path pathLength="1" d="M4.6 8.3l2.3 2.3 4.5-4.8"/></svg>' +
        '<span>' + (progress[s.id] ? 'Studied' : 'Mark as studied') + '</span></button>' : '<span></span>') +
      '<a class="next-link" href="#' + to.id + '">' + esc(to.label) + ' ' + arrow('r') + '</a></div></section></article>';
    document.title = s.title + ' · ' + mod.title + ' · Java Hub';
    view.querySelectorAll('[data-qa-tools]').forEach(applyQaFilter);
    learnSubs(s);
    activeSec = s.id;
    paintSubs();
    applyActive(true);
    paintRail(mod);
    paintRailList(s.id);
    document.documentElement.classList.add('is-reading');
    lastSeen = lastByTrack[mod.track] = { id: s.id, title: s.title, mod: mod.id };
    store.set(K_LAST, lastSeen);
    store.set(K_LAST_TRACKS, lastByTrack);
    goTo(anchor);
    startSpy(s);
    view.querySelectorAll('figure.diagram').forEach(function (f) {
      var canvas = f.querySelector('.diagram-canvas');
      if (!canvas || !canvas.querySelector('svg')) return;
      canvas.classList.add('can-zoom');
      f.appendChild(el('<button type="button" class="zoom-btn" data-zoom>Enlarge</button>'));
    });
    watchFigures();
  }

  // Opening by script must be instant, or the scroll target is measured mid-transition.
  function setOpenNow(list, open) {
    list.forEach(function (d) { d.classList.add('no-anim'); d.open = open; });
    requestAnimationFrame(function () { requestAnimationFrame(function () {
      list.forEach(function (d) { d.classList.remove('no-anim'); });
    }); });
  }

  // A diagram grows from its place on the page into a large view. Escape, the button or the backdrop closes it.
  var zoom = null;
  function openZoom(fig) {
    var svg = fig.querySelector('.diagram-canvas svg'), cap = fig.querySelector('figcaption'), from = svg.getBoundingClientRect();
    if (!zoom) {
      zoom = el('<dialog class="zoom" aria-label="Enlarged diagram"><div class="zoom-head"><span></span><button type="button" class="btn">Close</button></div><div class="zoom-body"></div></dialog>');
      document.body.appendChild(zoom);
      zoom.addEventListener('click', function (e) { if (e.target === zoom || e.target.closest('button')) zoom.close(); });
      zoom.addEventListener('close', function () { zoom.lastElementChild.innerHTML = ''; });
    }
    zoom.querySelector('.zoom-head span').textContent = cap ? cap.textContent : '';
    zoom.lastElementChild.innerHTML = '';
    var big = svg.cloneNode(true);
    big.removeAttribute('width'); big.removeAttribute('height'); big.removeAttribute('style');
    zoom.lastElementChild.appendChild(big);
    zoom.showModal();
    var to = zoom.getBoundingClientRect();
    animate(zoom, [{ opacity: 0, transform: 'translate(' + (from.left + from.width / 2 - to.left - to.width / 2) + 'px,' + (from.top + from.height / 2 - to.top - to.height / 2) + 'px) scale(' + from.width / to.width + ')' },
      { opacity: 1, transform: 'none' }], { duration: '--t-page' });
  }

  function goTo(anchor) {
    var target = anchor && document.getElementById(anchor);
    if (!target || target.classList.contains('sec')) { window.scrollTo(0, 0); return; }
    var d = target.closest('details');   // the target itself when it is a <details>
    if (d) setOpenNow([d], true);
    target.scrollIntoView();
  }

  // Marks the sub-heading being read in both menus: the last one that has passed the upper third of the window.
  function startSpy(s) {
    if (!('IntersectionObserver' in window)) return;
    var heads = subs[s.id].map(function (x) { return document.getElementById(x.id); }).filter(Boolean);
    spy = new IntersectionObserver(function () {
      var on = heads.filter(function (h) { return h.getBoundingClientRect().top < window.innerHeight * .35; }).pop();
      activeSub = on ? on.id : null;
      markSub();
    }, { rootMargin: '0px 0px -65% 0px' });
    heads.forEach(function (h) { spy.observe(h); });
  }

  function applyQaFilter(tools) {
    var sec = tools.closest('.sec');
    var lvl = (tools.querySelector('[data-lvl][aria-pressed="true"]') || {}).dataset.lvl;
    var hot = tools.querySelector('[data-flag="hot"]').getAttribute('aria-pressed') === 'true';
    var trap = tools.querySelector('[data-flag="trap"]').getAttribute('aria-pressed') === 'true';
    var shown = 0, all = sec.querySelectorAll('details.qa');
    all.forEach(function (d) {
      var ok = (lvl === 'all' || d.dataset.level === lvl) && (!hot || d.dataset.hot === '1') && (!trap || d.dataset.trap === '1');
      d.classList.toggle('is-hidden', !ok);
      if (ok) shown++;
    });
    tools.querySelector('[data-qa-count]').textContent = shown + ' of ' + all.length + ' questions';
  }

  function toggleStudied(btn) {
    var id = btn.dataset.done, mod = modById(id.split('-')[0]);
    if (!mod) return;
    var on = !progress[id];
    if (on) progress[id] = 1; else delete progress[id];
    store.set(K_PROGRESS, progress);
    recordActivity('s:' + id, on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.querySelector('span').textContent = on ? 'Studied' : 'Mark as studied';
    var p = modProgress(mod), how = on ? 'roll' : 'quiet';
    paintSidebar();
    paintTopbar(how);
    paintRailProgress();

    // the sidebar was just rebuilt: animate only what this click changed
    var tick = sidebar.querySelector('.sec-link[data-sec="' + id + '"] .tick');
    if (!on) {
      animate(tick, [{ opacity: 0 }, { opacity: 1 }], { duration: '--t-fast' });
      if (p.done < p.total) hideToast();
      return;
    }
    animate(btn, [{ transform: 'scale(.97)' }, { transform: 'scale(1)' }], { easing: '--ease-spring' });
    draw(btn.querySelector('.done-mark path'), '--t-slow');
    burst(btn, p.done === p.total ? 28 : 12, p.done === p.total ? 260 : 120);
    var next = btn.parentNode.querySelector('.next-link');
    animate(next, [{ transform: 'translateX(-10px)' }, { transform: 'none' }], { duration: '--t-slow', easing: '--ease-spring' });
    animate(tick, [{ transform: 'translateY(1px) scale(0)' }, { transform: 'translateY(1px) scale(1)' }], { duration: '--t-slow', easing: '--ease-spring' });
    if (p.done === p.total) {
      var badge = sidebar.querySelector('.mod-row[data-mod="' + mod.id + '"] .mod-badge');
      if (badge) { draw(badge.querySelector('circle'), '--t-slow'); draw(badge.querySelector('path'), '--t-base', ms('--t-slow')); }
      var mine = trackMods(mod.track);
      showToast(modName(mod) + ' complete. ' + mine.filter(isComplete).length + ' of ' + mine.length + ' modules done.');
    }
  }

  view.addEventListener('click', function (e) {
    var t = e.target;
    var done = t.closest('[data-done]');
    if (done) { toggleStudied(done); return; }
    var copy = t.closest('.copy-btn');
    if (copy) {
      e.preventDefault();
      var code = copy.closest('.code-block').querySelector('pre').textContent;
      var ok = function () { copy.textContent = 'Copied'; setTimeout(function () { copy.textContent = 'Copy'; }, 1400); };
      var fail = function () { copy.textContent = 'Select and copy manually'; setTimeout(function () { copy.textContent = 'Copy'; }, 2200); };
      try { navigator.clipboard.writeText(code).then(ok, fail); } catch (err) { fail(); }
      return;
    }
    if (t.closest('.qa-code')) { e.preventDefault(); return; }
    var chip = t.closest('.qa-tools .chip');
    if (chip) {
      var tools = chip.closest('.qa-tools');
      if (chip.dataset.lvl) tools.querySelectorAll('[data-lvl]').forEach(function (c) { c.setAttribute('aria-pressed', c === chip ? 'true' : 'false'); });
      else chip.setAttribute('aria-pressed', chip.getAttribute('aria-pressed') === 'true' ? 'false' : 'true');
      applyQaFilter(tools);
      return;
    }
    var tog = t.closest('[data-qa-toggle]');
    if (tog) {
      var open = tog.textContent.indexOf('Open') === 0;
      setOpenNow(tog.closest('.sec').querySelectorAll('details.qa:not(.is-hidden)'), open);
      tog.textContent = open ? 'Close all answers' : 'Open all answers';
      return;
    }
    var fcLink = t.closest('[data-fc-mod]');
    if (fcLink) { pickCards(fcLink.dataset.fcMod); return; }
    var ask = t.closest('[data-q-open]');
    if (ask) { location.hash = ask.dataset.qOpen; return; }
    if (t.closest('[data-q-next]')) { nextQuestion(); return; }
    var stop = t.closest('[data-stop]');
    if (stop) { pickStop(stop.dataset.stop); return; }
    var fig = t.closest('[data-zoom], .can-zoom');
    if (fig && !t.closest('a')) { openZoom(fig.closest('figure')); return; }
    if (t.closest('#focus-search')) { e.preventDefault(); searchInput.focus(); }
  });

  // ---------- track filter (flashcards and tables) ----------
  function inTrack(filter, trackId) { return filter === 'both' || filter === trackId; }
  function trackFilter(attr, chosen) {
    var options = TRACKS.map(function (t) { return [t.id, shortName(t)]; }).concat([['both', 'Both']]);
    return '<div class="track-row"><div class="segmented track-filter" role="group" aria-label="Track">' + options.map(function (o) {
      return '<button type="button" data-' + attr + '="' + o[0] + '" aria-pressed="' + (o[0] === chosen) + '">' + esc(o[1]) + '</button>';
    }).join('') + '</div></div>';
  }
  // the view was rebuilt: keep the keyboard on the button that was pressed
  function refocus(selector) { var b = view.querySelector(selector); if (b) b.focus({ preventScroll: true }); }

  // ---------- comparison tables ----------
  var tvTrack = 'core', tvData = null;
  function renderTables(seq) {
    leaveModule();
    enter('tables', null);
    tvTrack = activeTrack;   // opens on the active track, whatever was chosen last time
    swapWhenLoaded(seq, 'tables', 'data/tables.json', 'Loading comparison tables…', 'The tables could not be loaded. Reload the page to try again.', function (tables) {
      tvData = tables;
      paintTables();
      document.title = 'Comparison tables · Java Hub';
      window.scrollTo(0, 0);
    });
  }
  function paintTables() {
    var h = '<div class="tables-view"><header><p class="eyebrow">Revision tool</p><h1>Comparison tables</h1><p class="lede">Every side-by-side comparison from the lessons in one place, each with when to use which option.</p></header>' +
      '<div class="fc-filters">' + trackFilter('tv-track', tvTrack) + '</div>';
    var groups = '';
    MODS.forEach(function (m) {
      var mine = tvData.filter(function (t) { return t.m === m.id; });
      if (!mine.length || !inTrack(tvTrack, m.track)) return;
      groups += '<section class="tv-group"><h2>' + (tvTrack === 'both' ? esc(trackById(m.track).title) + ' &middot; ' : '') + m.n + ' &middot; ' + esc(m.title) + '</h2>';
      mine.forEach(function (t) {
        groups += '<div class="tv-item prose" id="' + t.id + '-all">' + t.html + '<a class="tv-open" href="#' + t.id + '">Open in lesson: ' + esc(t.secTitle) + ' &rarr;</a></div>';
      });
      groups += '</section>';
    });
    view.innerHTML = h + (groups || '<p class="loading">No comparison tables here yet.</p>') + '</div>';
  }
  view.addEventListener('click', function (e) {
    var b = e.target.closest('[data-tv-track]');
    if (!b || current.view !== 'tables' || !tvData) return;
    tvTrack = b.dataset.tvTrack;
    paintTables();
    refocus('[data-tv-track="' + tvTrack + '"]');
  });

  // ---------- flashcards ----------
  var fcState = null;
  // "Practise" links open the deck with their module already chosen.
  function pickCards(modId) { var f = store.get(K_FC, {}); f.mod = modId; store.set(K_FC, f); fcState = null; }
  function shuffle(a) { for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var x = a[i]; a[i] = a[j]; a[j] = x; } return a; }
  function renderFlashcards(seq) {
    leaveModule();
    enter('flashcards', null);
    swapWhenLoaded(seq, 'flashcards', 'data/cards.json', 'Loading flashcards…', 'The flashcards could not be loaded. Reload the page to try again.', function (cards) {
      if (!fcState) {
        var f = store.get(K_FC, {});
        fcState = { mod: f.mod || 'all', level: f.level || 'all', hot: !!f.hot, deck: f.deck || 'all', order: null, i: 0, flipped: false };
      }
      fcState.cards = cards;
      fcState.track = activeTrack;   // opens on the active track, whatever was chosen last time
      buildDeck(false);
      paintFlashcards();
      document.title = 'Interview flashcards · Java Hub';
      window.scrollTo(0, 0);
    });
  }
  function trackCards() { return fcState.cards.filter(function (c) { return inTrack(fcState.track, c.track); }); }
  function buildDeck(doShuffle) {
    var s = fcState, chosen = modById(s.mod);
    if (s.mod !== 'all' && !(chosen && inTrack(s.track, chosen.track))) s.mod = 'all';   // that module is filtered out
    var ids = trackCards().filter(function (c) {
      return (s.mod === 'all' || c.m === s.mod) && (s.level === 'all' || c.level === s.level) && (!s.hot || c.hot) &&
        (s.deck === 'all' || (s.deck === 'todo' && cardMarks[c.id] !== 'known') || (s.deck === 'again' && cardMarks[c.id] === 'again'));
    }).map(function (c) { return c.id; });
    s.order = doShuffle ? shuffle(ids) : ids;
    s.i = 0; s.flipped = false;
    store.set(K_FC, { mod: s.mod, level: s.level, hot: s.hot, deck: s.deck });
  }
  function currentCard() {
    var id = fcState.order[fcState.i];
    return fcState.cards.filter(function (c) { return c.id === id; })[0];
  }
  function knownCount() { return trackCards().filter(function (c) { return cardMarks[c.id] === 'known'; }).length; }
  function cardHtml(c) {
    var s = fcState, mod = modById(c.m);
    var chips = '<span class="lvl lvl-' + c.level + '">' + c.level + '</span>' + (c.hot ? ' <span class="badge badge-hot">hot</span>' : '') + (c.trap ? ' <span class="badge badge-trap">trap</span>' : '');
    return '<div class="fc-side"><span>' + (s.flipped ? 'Answer' : 'Question') + ' &middot; ' + (s.track === 'both' ? esc(shortName(trackById(c.track))) + ' ' : '') + mod.n + ' ' + esc(mod.title) + '</span><span>' + chips + '</span></div>' +
      '<div class="fc-q' + (c.code ? ' has-code' : '') + '">' + c.q + '</div>' + (c.code ? '<div class="fc-code prose">' + c.code + '</div>' : '') +
      (s.flipped ? '<div class="fc-answer prose">' + c.a + '<div class="fc-src">Study further: ' + c.src + ' &middot; <a href="#' + c.id + '">open in lesson</a></div></div>' : '<div class="fc-hint">Click the card or press Space to see the answer</div>');
  }
  // The whole view: first render, filter change, shuffle.
  function paintFlashcards() {
    fcSettle();
    var s = fcState;
    var opt = function (v, label, cur) { return '<option value="' + v + '"' + (v === cur ? ' selected' : '') + '>' + label + '</option>'; };
    var chip = function (attr, v, label, on) { return '<button type="button" class="chip" data-' + attr + '="' + v + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + label + '</button>'; };
    var moduleOptions = function (t) {
      return trackMods(t.id).filter(function (m) { return m.ready && m.counts.cards; }).map(function (m) { return opt(m.id, m.n + ' · ' + esc(m.title), s.mod); }).join('');
    };
    var options = s.track === 'both'
      ? TRACKS.map(function (t) { var o = moduleOptions(t); return o ? '<optgroup label="' + esc(t.title) + '">' + o + '</optgroup>' : ''; }).join('')
      : moduleOptions(trackById(s.track));
    var total = trackCards().length;
    var h = '<div class="flashcards"><header><p class="eyebrow">Revision tool</p><h1>Interview flashcards</h1><p class="lede">Answer out loud first, then flip the card. <span id="fc-known">' + knownCount() + '</span> of ' + total + ' cards marked as known.</p></header>' +
      '<div class="fc-filters">' + trackFilter('fc-track', s.track) +
      '<span class="fc-pair"><label class="fc-keys" for="fc-mod">Module</label><select id="fc-mod">' + opt('all', 'All modules', s.mod) + options + '</select></span>' +
      '<span class="fc-pair"><label class="fc-keys" for="fc-deck">Show</label><select id="fc-deck">' + opt('all', 'All cards', s.deck) + opt('todo', 'Not yet known', s.deck) + opt('again', 'Marked "review again"', s.deck) + '</select></span>' +
      chip('fc-level', 'all', 'All levels', s.level === 'all') + chip('fc-level', 'fresher', 'Fresher', s.level === 'fresher') + chip('fc-level', 'junior', 'Junior', s.level === 'junior') + chip('fc-level', 'mid', 'Mid', s.level === 'mid') +
      chip('fc-hot', '1', 'Hot only', s.hot) +
      '</div>';
    if (!s.order.length) {
      h += '<div class="panel">' + (total ? 'No cards match these filters.'
        : 'No ' + esc(trackById(s.track) ? trackById(s.track).title : '') + ' flashcards yet. Choose another track above.') + '</div>';
    } else {
      h += '<div class="fc-stage"><div class="fc-scene"><div class="fc-card" id="fc-card" role="button" tabindex="0" aria-label="Flashcard. Press Space to flip."></div></div>' +
        '<div class="fc-controls"><button type="button" class="btn" data-fc="prev">&larr; Previous</button><span class="fc-pos"></span><button type="button" class="btn" data-fc="next">Next &rarr;</button>' +
        '<span class="spacer"></span><button type="button" class="btn btn-again" data-fc="again">Review again</button><button type="button" class="btn btn-known" data-fc="known">Got it</button>' +
        '<button type="button" class="btn" data-fc="shuffle">Shuffle</button></div>' +
        '<div class="bar fc-progress" aria-hidden="true"><span style="width:0"></span></div>' +
        '<p class="fc-keys"><kbd>Space</kbd> flip &nbsp; <kbd>&larr;</kbd> <kbd>&rarr;</kbd> move &nbsp; <kbd>1</kbd> review again &nbsp; <kbd>2</kbd> got it</p></div>';
    }
    view.innerHTML = h + '</div>';
    if (s.order.length) paintCard();
  }
  // Only the card and the position: the header and filters keep their focus and state.
  function paintCard() {
    var card = document.getElementById('fc-card');
    if (!card) return;
    var c = currentCard(), mark = cardMarks[c.id];
    card.innerHTML = cardHtml(c);
    view.querySelector('[data-fc="again"]').setAttribute('aria-pressed', String(mark === 'again'));
    view.querySelector('[data-fc="known"]').setAttribute('aria-pressed', String(mark === 'known'));
    paintDeck();
  }
  function paintDeck() {
    var s = fcState;
    view.querySelector('.fc-pos').textContent = (s.i + 1) + ' / ' + s.order.length;
    view.querySelector('.fc-progress > span').style.width = ((s.i + 1) / s.order.length * 100) + '%';
    document.getElementById('fc-known').textContent = knownCount();
  }

  // Card motion. Input never queues: the model changes at once and only the picture lags, so a new
  // action finishes the running one by painting the model, then starts its own.
  var fcAnim = null, fcTimer = 0, fcPending = null;
  function fcSettle() {
    clearTimeout(fcTimer);
    if (fcAnim) { fcAnim.onfinish = null; fcAnim.cancel(); fcAnim = null; }
    var card = document.getElementById('fc-card');
    if (card) card.classList.remove('is-flash-known', 'is-flash-again');
    var paint = fcPending; fcPending = null;
    if (paint) paint();
  }
  // Out, swap the content while it cannot be read, back in.
  function fcSwap(card, out, outOpts, back, backOpts) {
    outOpts.fill = 'forwards';
    var first = animate(card, out, outOpts);
    if (!first) { paintCard(); return; }
    fcAnim = first;
    fcPending = paintCard;
    first.onfinish = function () {
      fcPending = null;
      paintCard();
      first.cancel();
      fcAnim = animate(card, back, backOpts);
    };
  }
  function flipCard(card) {
    var half = ms('--t-slow') / 2;
    var turn = function (deg) { return { transform: 'rotateY(' + deg + 'deg)' }; };
    fcSwap(card, [turn(0), turn(90)], { duration: half, easing: 'ease-in' }, [turn(-90), turn(0)], { duration: half });
  }
  function slideCard(card, dir) {
    var at = function (x, o) { return { transform: 'translateX(' + x + 'px)', opacity: o }; };
    fcSwap(card, [at(0, 1), at(-24 * dir, 0)], { duration: '--t-fast', easing: '--ease-in-out' }, [at(24 * dir, 0), at(0, 1)], { duration: '--t-base' });
  }
  // A marked card is thrown off the deck, right for known and left for again; the next one rises from underneath.
  function throwCard(card, dir) {
    fcSwap(card, [{ transform: 'none', opacity: 1 }, { transform: 'translateX(' + 46 * dir + '%) rotate(' + 7 * dir + 'deg)', opacity: 0 }], { duration: 260, easing: 'cubic-bezier(.5,0,.8,.5)' },
      [{ transform: 'translateY(12px) scale(.96)', opacity: .4 }, { transform: 'none', opacity: 1 }], { duration: '--t-base' });
  }
  // Got it / Review again: the border says which, then the deck moves on.
  function markAndSlide(card, mark) {
    if (!canAnimate()) { paintCard(); return; }
    card.classList.add('is-flash-' + mark);
    fcPending = paintCard;
    fcTimer = setTimeout(function () {
      fcPending = null;
      card.classList.remove('is-flash-' + mark);
      throwCard(card, mark === 'known' ? 1 : -1);
    }, ms('--t-fast'));
  }

  function fcAction(a) {
    var s = fcState; if (!s || current.view !== 'flashcards' || !view.querySelector('.flashcards')) return;
    fcSettle();
    var n = s.order.length, move = null;
    if (a === 'shuffle') { buildDeck(true); paintFlashcards(); return; }
    if (!n) return;
    if (a === 'flip') { s.flipped = !s.flipped; move = flipCard; }
    else if (a === 'next') { s.i = (s.i + 1) % n; s.flipped = false; move = function (c) { slideCard(c, 1); }; }
    else if (a === 'prev') { s.i = (s.i - 1 + n) % n; s.flipped = false; move = function (c) { slideCard(c, -1); }; }
    else if (a === 'again' || a === 'known') {
      var id = s.order[s.i];
      if (cardMarks[id] === a) delete cardMarks[id]; else cardMarks[id] = a;
      store.set(K_CARDS, cardMarks);
      recordActivity('c:' + id, cardMarks[id] === 'known');
      if (cardMarks[id]) { s.i = (s.i + 1) % n; s.flipped = false; move = function (c) { markAndSlide(c, a); }; }
      else move = paintCard;   // taking a mark back is quiet
    }
    var card = document.getElementById('fc-card');
    if (move) move(card);
    card.focus({ preventScroll: true });
  }
  view.addEventListener('click', function (e) {
    if (current.view !== 'flashcards' || !fcState) return;
    var b = e.target.closest('[data-fc]');
    if (b) { fcAction(b.dataset.fc); return; }
    var tr = e.target.closest('[data-fc-track]');
    if (tr) { fcState.track = tr.dataset.fcTrack; buildDeck(false); paintFlashcards(); refocus('[data-fc-track="' + fcState.track + '"]'); return; }
    var lv = e.target.closest('[data-fc-level]');
    if (lv) { fcState.level = lv.dataset.fcLevel; buildDeck(false); paintFlashcards(); return; }
    if (e.target.closest('[data-fc-hot]')) { fcState.hot = !fcState.hot; buildDeck(false); paintFlashcards(); return; }
    if (e.target.closest('#fc-card') && !e.target.closest('a, .fc-code') && !(fcState.flipped && e.target.closest('.fc-answer'))) fcAction('flip');
  });
  view.addEventListener('change', function (e) {
    if (current.view !== 'flashcards' || !fcState) return;
    if (e.target.id === 'fc-mod') { fcState.mod = e.target.value; buildDeck(false); paintFlashcards(); }
    if (e.target.id === 'fc-deck') { fcState.deck = e.target.value; buildDeck(false); paintFlashcards(); }
  });

  // ---------- search ----------
  var searchInput = document.getElementById('search-input');
  var resultsBox = document.getElementById('search-results');
  var searchData = null, activeIdx = -1, hits = [];
  // the full placeholder is cut off mid-word on a phone
  if (window.matchMedia && window.matchMedia('(max-width: 700px)').matches) searchInput.placeholder = 'Search';
  function tokens(q) { return q.toLowerCase().split(/[^a-z0-9_.]+/).filter(function (t) { return t.length > 1; }); }
  function prepare(records) {
    records.forEach(function (r) {
      r._title = r.title.toLowerCase();
      r._heads = (r.heads || []).join(' \n ').toLowerCase();
      r._text = r.text.toLowerCase();
    });
    return records;
  }
  function highlight(text, toks) {
    var out = esc(text);
    toks.forEach(function (t) {
      out = out.replace(new RegExp('(' + t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'gi'), '<mark>$1</mark>');
    });
    return out;
  }
  function runSearch() {
    var q = searchInput.value.trim(), toks = tokens(q);
    if (!toks.length) { closeResults(); return; }
    if (!searchData) { showResults('<div class="sr-empty">Loading the search index…</div>'); return; }
    hits = [];
    searchData.forEach(function (r) {
      var score = 0;
      for (var i = 0; i < toks.length; i++) {
        var t = toks[i], inTitle = r._title.indexOf(t) >= 0, inHeads = r._heads.indexOf(t) >= 0, pos = r._text.indexOf(t);
        if (!inTitle && !inHeads && pos < 0) return;
        score += (inTitle ? 12 : 0) + (inHeads ? 5 : 0);
        var n = 0; while (pos >= 0 && n < 6) { n++; pos = r._text.indexOf(t, pos + t.length); }
        score += n;
      }
      if (r._title.indexOf(q.toLowerCase()) >= 0) score += 10;
      hits.push({ r: r, score: score });
    });
    hits.sort(function (a, b) { return b.score - a.score; });
    var secs = hits.filter(function (h) { return h.r.kind === 'section'; }).slice(0, 7);
    var qas = hits.filter(function (h) { return h.r.kind === 'qa'; }).slice(0, 6);
    hits = secs.concat(qas);
    if (!hits.length) { showResults('<div class="sr-empty">Nothing found for &ldquo;' + esc(q) + '&rdquo;. Try a class or method name, such as HashMap or computeIfAbsent.</div>'); return; }
    var h = '', idx = 0;
    var item = function (hit) {
      var r = hit.r, mod = modById(r.m), p = r._text.indexOf(toks[0]);
      var start = Math.max(0, p - 60), snip = (start > 0 ? '…' : '') + r.text.slice(start, start + 170) + '…';
      var other = r.track !== activeTrack ? esc(trackById(r.track).title) + ' &middot; ' : '';
      return '<a class="sr-item" role="option" data-idx="' + (idx++) + '" href="#' + r.id + '"><div class="sr-title">' + highlight(r.title, toks) + '<span class="sr-where">' + other + mod.n + ' ' + esc(mod.title) + '</span></div><div class="sr-snip">' + highlight(snip, toks) + '</div></a>';
    };
    if (secs.length) h += '<div class="sr-group">Lessons</div>' + secs.map(item).join('');
    if (qas.length) h += '<div class="sr-group">Interview questions</div>' + qas.map(item).join('');
    showResults(h);
  }
  function showResults(html) { resultsBox.innerHTML = html; resultsBox.hidden = false; searchInput.setAttribute('aria-expanded', 'true'); activeIdx = -1; }
  function closeResults() { resultsBox.hidden = true; searchInput.setAttribute('aria-expanded', 'false'); activeIdx = -1; }
  function setActive(i) {
    var items = resultsBox.querySelectorAll('.sr-item');
    if (!items.length) return;
    activeIdx = (i + items.length) % items.length;
    items.forEach(function (it, k) { it.classList.toggle('is-active', k === activeIdx); });
    items[activeIdx].scrollIntoView({ block: 'nearest' });
  }
  searchInput.addEventListener('focus', function () {
    if (!searchData) load('data/search.json').then(function (d) { searchData = prepare(d); if (document.activeElement === searchInput) runSearch(); })
      .catch(function () { showResults('<div class="sr-empty">The search index could not be loaded. Reload the page to try again.</div>'); });
    else runSearch();
  });
  searchInput.addEventListener('input', runSearch);
  searchInput.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(activeIdx + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(activeIdx - 1); }
    else if (e.key === 'Enter') {
      var items = resultsBox.querySelectorAll('.sr-item');
      var pick = items[activeIdx >= 0 ? activeIdx : 0];
      if (pick) { e.preventDefault(); location.hash = pick.getAttribute('href'); closeResults(); searchInput.blur(); }
    } else if (e.key === 'Escape') { closeResults(); searchInput.blur(); }
  });
  resultsBox.addEventListener('click', function (e) { if (e.target.closest('.sr-item')) { closeResults(); searchInput.blur(); } });
  document.addEventListener('click', function (e) { if (!e.target.closest('.search')) closeResults(); });

  document.addEventListener('keydown', function (e) {
    var typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target.tagName || '')) || e.target.isContentEditable;
    if ((e.key === '/' && !typing) || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) { e.preventDefault(); searchInput.focus(); searchInput.select(); return; }
    if (typing || current.view !== 'flashcards' || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === ' ') { if (e.target.closest && e.target.closest('button, a, summary') && !e.target.closest('#fc-card')) return; e.preventDefault(); fcAction('flip'); }
    else if (e.key === 'ArrowRight') fcAction('next');
    else if (e.key === 'ArrowLeft') fcAction('prev');
    else if (e.key === '1') fcAction('again');
    else if (e.key === '2') fcAction('known');
  });

  // ---------- router (plain #name hashes only) ----------
  function route() {
    var h = decodeURIComponent(location.hash.replace(/^#/, ''));
    if (h === 'view') { view.focus(); return; }   // the "Skip to content" link, not a page
    var seq = ++navSeq;
    if (vt) vt.skipTransition();   // the latest navigation wins
    fcSettle();
    if (h === 'flashcards') return renderFlashcards(seq);
    if (h === 'tables') return renderTables(seq);
    if (trackById(h)) return renderTrack(seq, h);
    var m = /^([a-z])\d\d(-.+)?$/.exec(h), mod = m && modById(h.slice(0, 3));
    if (mod && mod.ready) return renderModule(seq, mod, h);
    // a planned or missing module goes to the overview of its track
    var track = m && TRACKS.filter(function (t) { return t.prefix === m[1]; })[0];
    if (track) return renderTrack(seq, track.id);
    renderHome(seq);
  }
  window.addEventListener('hashchange', route);
  paintTopbar();
  route();
})();
