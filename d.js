(function(){
  if (window.__khDiag) return; window.__khDiag = 1;
  var T0 = performance.now(), LOG = [], MAX = 1500, prev = '';
  try { prev = localStorage.getItem('khDiagLog') || '' } catch (e) {}
  var C = { add: 0, del: 0, clearCalls: 0, missing: 0, loadErr: 0, ctxLost: 0, rendered: 0 };
  var live = new Set(), faces = new Map(), removedEver = new Set();
  function t() { return ((performance.now() - T0) / 1000).toFixed(2) }
  function stack() {
    try {
      return new Error().stack.split('\n').slice(3, 11).map(function (x) {
        return x.trim().replace(/^at /, '').replace(/https?:\/\/[^\/]+\//g, '')
      }).join(' <- ')
    } catch (e) { return '' }
  }
  function log(kind, msg, st) {
    LOG.push('[' + t() + 's] ' + kind + ' ' + msg + (st ? '\n      ' + st : ''));
    if (LOG.length > MAX) LOG.shift();
    paint();
  }
  function fam(f) { return String(f && f.family || '').replace(/["']/g, '') }
  var isG = function (n) { return /^g_/.test(n) };

  // fonts that already exist when this runs late (pasted in the console): treat them as live
  try { document.fonts.forEach(function (f) { var n = fam(f); if (isG(n)) { live.add(n); faces.set(n, f) } }) } catch (e) {}

  // ---- find PDF.js's table of font objects (a Map keyed g_dN_fM) so we can read each font's real state
  var fontMaps = [];
  function noteMap(m, k) {
    if (typeof k === 'string' && k.charCodeAt(0) === 103 && k.charCodeAt(1) === 95 && /^g_d\d+_f\d+$/.test(k) && fontMaps.indexOf(m) < 0) fontMaps.push(m);
  }
  try {
    var oMSet = Map.prototype.set;
    Map.prototype.set = function (k, v) { noteMap(this, k); return oMSet.call(this, k, v) };
    if (Map.prototype.getOrInsertComputed) { var oMG = Map.prototype.getOrInsertComputed; Map.prototype.getOrInsertComputed = function (k, f) { noteMap(this, k); return oMG.call(this, k, f) } }
  } catch (e) {}
  var STATE_PROPS = ['loadedName', 'name', 'missingFile', 'disableFontFace', 'attached', 'isInvalidPDFjsFont', 'isType3Font', 'fallbackName', 'systemFontInfo', 'generatedFontName', 'fontExtraProperties', 'vertical'];
  function describe(n, e) {
    var d = e && typeof e === 'object' && 'data' in e ? e.data : e;
    if (d == null || typeof d !== 'object') return null;
    if (!('loadedName' in d) && !('missingFile' in d) && !('disableFontFace' in d)) return null;
    var out = [];
    STATE_PROPS.forEach(function (p) { try { var v = d[p]; if (v !== undefined) out.push(p + '=' + (typeof v === 'object' ? (v === null ? 'null' : 'obj') : String(v).slice(0, 40))) } catch (x) {} });
    try { out.push('hasData=' + (d.data ? (d.data.byteLength || d.data.length || 'yes') : 'no')) } catch (x) {}
    return n + ': ' + out.join(' ');
  }
  function fontState(n) {
    try {
      var notes = [];
      for (var i = 0; i < fontMaps.length; i++) {
        var e = fontMaps[i].get(n);
        if (e === undefined) continue;
        var r = describe(n, e);
        if (r) return r;
        notes.push('map' + i + '(size ' + fontMaps[i].size + ') value ' + (e && typeof e === 'object' ? 'keys[' + Object.keys(e).slice(0, 8).join(',') + ']' : typeof e));
      }
      return n + ': no font object found; ' + (notes.join('; ') || (fontMaps.length + ' captured map(s), none has this key'));
    } catch (e) { return n + ': state error ' + e.message }
  }
  // ---- FontFaceSet: add / delete / clear
  var FS = window.FontFaceSet && FontFaceSet.prototype;
  if (FS) {
    var oAdd = FS.add, oDel = FS.delete, oClear = FS.clear;
    FS.add = function (f) {
      var n = fam(f);
      if (isG(n)) { live.add(n); faces.set(n, f); C.add++; log('FONT-ADD', n + ' status=' + f.status + ' (live now ' + live.size + ')') }
      return oAdd.call(this, f);
    };
    var burst = null;
    var blockedN = 0, blockTimer = null;
    FS.delete = function (f) {
      var n0 = fam(f);
      if (window.__khKeepFonts && isG(n0)) {
        blockedN++;
        if (!blockTimer) blockTimer = setTimeout(function () { log('FONT-DELETE-BLOCKED', 'x' + blockedN + ' (kept in document.fonts)', 'by experiment switch'); blockedN = 0; blockTimer = null }, 80);
        return true;
      }
      var r = oDel.call(this, f), n = fam(f);
      if (isG(n)) {
        live.delete(n); removedEver.add(n); C.del++;
        if (!burst) { burst = { n: 0, first: n, st: stack() }; setTimeout(function () { log('FONT-DELETE', 'x' + burst.n + ' (first ' + burst.first + '), live now ' + live.size, burst.st); burst = null }, 80) }
        burst.n++;
      }
      return r;
    };
    FS.clear = function () { if (window.__khKeepFonts) { log('FONT-CLEAR-BLOCKED', 'kept'); return } C.clearCalls++; log('FONT-CLEAR', 'document.fonts.clear() called, live was ' + live.size, stack()); live.clear(); return oClear.call(this) };
  }
  // ---- font load failures
  try {
    var oLoad = FontFace.prototype.load;
    FontFace.prototype.load = function () {
      var n = fam(this), p = oLoad.call(this);
      if (isG(n)) p.catch(function (e) { C.loadErr++; log('FONT-LOAD-FAILED', n + ' ' + (e && e.message || e)) });
      return p;
    };
    if (document.fonts && document.fonts.addEventListener) document.fonts.addEventListener('loadingerror', function (e) { C.loadErr++; log('FONTS-loadingerror', (e.fontfaces || []).map(fam).join(',')) });
  } catch (e) {}
  // ---- canvas text drawn with a font that is not in document.fonts (the squares)
  var warned = {};
  try {
    var d = Object.getOwnPropertyDescriptor(CanvasRenderingContext2D.prototype, 'font');
    Object.defineProperty(CanvasRenderingContext2D.prototype, 'font', {
      configurable: true, enumerable: d.enumerable, get: d.get,
      set: function (v) {
        if (typeof v === 'string' && v.indexOf('g_') >= 0) {
          var m = /g_[A-Za-z0-9_]+/.exec(v);
          if (m) {
            var n = m[0], ff = faces.get(n);
            var bad = !live.has(n) ? (removedEver.has(n) ? 'REMOVED-from-document.fonts' : 'NEVER-ADDED') : (ff && ff.status === 'error' ? 'FACE-STATUS-ERROR' : (ff && ff.status !== 'loaded' ? 'NOT-LOADED(' + ff.status + ')' : ''));
            if (bad) {
              C.missing++;
              var k = n + bad;
              if (!warned[k] || Date.now() - warned[k] > 15000) { warned[k] = Date.now(); log('SQUARES-LIKELY', 'text drawn with ' + n + ': ' + bad, stack()); log('FONT-STATE', fontState(n)); var okN = (n.replace(/_f\d+$/, '_f1')); if (okN !== n) log('FONT-STATE(compare)', fontState(okN)); if (!warned.__snap || Date.now() - warned.__snap > 20000) { warned.__snap = Date.now(); try { log('FONTS-SNAPSHOT', 'size=' + document.fonts.size + ' status=' + document.fonts.status + ' :: ' + Array.from(document.fonts).filter(function (f) { return isG(fam(f)) }).map(function (f) { return fam(f) + ':' + f.status }).join(' ') || '(no g_ faces in document.fonts)') } catch (e) {} } }
            }
          }
        }
        return d.set.call(this, v);
      }
    });
  } catch (e) {}
  try {
    var gc = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function () {
      var c = gc.apply(this, arguments);
      if (arguments[0] === '2d' && !this.__d) { this.__d = 1; this.addEventListener('contextlost', function () { C.ctxLost++; log('CANVAS-CONTEXT-LOST', '') }); this.addEventListener('contextrestored', function () { log('CANVAS-CONTEXT-RESTORED', '') }) }
      return c;
    };
  } catch (e) {}

  // ---- new FontFace objects + their load result
  try {
    var OFF = window.FontFace;
    window.FontFace = class extends OFF {
      constructor(f, src, desc) {
        super(f, src, desc);
        var n = String(f).replace(/["']/g, '');
        if (isG(n)) {
          var len = src && src.byteLength != null ? src.byteLength : (typeof src === 'string' ? 'str' : '?');
          log('FONTFACE-NEW', n + ' bytes=' + len);
          var self = this;
          this.loaded.then(function () { }, function (e) { C.loadErr++; log('FONTFACE-LOAD-FAILED', n + ' ' + (e && e.message || e)) });
        }
      }
    };
  } catch (e) {}
  // ---- messages between the app and the PDF.js worker (Cleanup, Font sent/not sent, FontFallback)
  function bits(buf) {
    try {
      var v = new DataView(buf), r = function (i) { var q = (v.getUint8(Math.floor(i / 4)) >> ((i * 2) % 8)) & 3; return q === 0 ? '-' : (q === 2 ? 'Y' : 'n') };
      return 'disableFontFace=' + r(2) + ' type3=' + r(5) + ' missingFile=' + r(7) + ' invalid=' + r(4);
    } catch (e) { return '?' }
  }
  function seen(m) {
    try {
      if (!m || typeof m !== 'object') return;
      if (m.action === 'commonobj' && m.data && m.data[1] === 'Font') {
        var x = m.data[2] || {};
        log('WORKER>FONT', m.data[0] + (x.error ? ' ERROR ' + x.error : ' ' + (x.buffer ? bits(x.buffer) + ' info=' + x.buffer.byteLength + 'B' : 'keys=' + Object.keys(x).join(','))));
      } else if (m.action === 'commonobj' && m.data && m.data[1] !== 'Font' && m.data[1] !== 'Image' && m.data[1] !== 'Pattern') {
        log('WORKER>' + m.data[1], String(m.data[0]));
      }
    } catch (e) {}
  }
  function seenOut(m) {
    try { if (!m) return; if (m.action === 'Cleanup' || m.action === 'FontFallback' || m.action === 'Terminate') log('APP>WORKER', m.action + (m.data && m.data.id ? ' ' + m.data.id : '')); else if (m.action === 'GetOperatorList') log('APP>WORKER', 'GetOperatorList page ' + (m.data && m.data.pageIndex != null ? m.data.pageIndex + 1 : '?') + ' intent ' + (m.data && m.data.intent)) } catch (e) {}
  }
  try {
    var OPM = Worker.prototype.postMessage, attached = new WeakSet();
    Worker.prototype.postMessage = function (m) {
      try {
        if (!attached.has(this)) { attached.add(this); this.addEventListener('message', function (e) { seen(e.data) }); log('INFO', 'worker attached') }
        seenOut(m);
      } catch (e) {}
      return OPM.apply(this, arguments);
    };
  } catch (e) {}

  // ---- fake-worker mode (PDF.js running on the main thread): its "messages" go through structuredClone
  try {
    var oSC = window.structuredClone;
    window.structuredClone = function (o) {
      try { if (o && typeof o === 'object' && (o.action === 'commonobj' || o.action === 'Cleanup' || o.action === 'FontFallback')) { if (o.action === 'commonobj') seen(o); else seenOut(o); fakeSeen = true } } catch (e) {}
      return oSC.apply(this, arguments);
    };
  } catch (e) {}
  var fakeSeen = false;
  // ---- everything PDF.js says (warnings such as "Failed to load font")
  ['log', 'warn', 'error'].forEach(function (k) {
    var o = console[k]; console[k] = function () {
      try { var t = Array.prototype.slice.call(arguments).map(String).join(' '); if (/Warning:|font|Font|Failed|Error|error/.test(t) && !/DIAG/.test(t)) log('CONSOLE-' + k, t.slice(0, 220)) } catch (e) {}
      return o.apply(console, arguments);
    };
  });
  // ---- context: what the user did / what changed
  var lastScroll = 0;
  var lastWheel = 0; addEventListener('wheel', function (e) { if (e.ctrlKey) { var n = Date.now(); if (n - lastWheel > 700) log('USER', 'ctrl+wheel zoom ' + (e.deltaY > 0 ? 'out' : 'in')); lastWheel = n } }, { passive: true, capture: true });
  addEventListener('scroll', function (e) { var n = Date.now(); if (n - lastScroll > 1500) { lastScroll = n; log('USER', 'scroll') } }, { passive: true, capture: true });
  addEventListener('keydown', function (e) { if (e.ctrlKey || e.altKey || /^(F\d+|PageUp|PageDown|Home|End)$/.test(e.key)) log('KEY', (e.ctrlKey ? 'ctrl+' : '') + (e.altKey ? 'alt+' : '') + e.key) }, true);
  addEventListener('pointerdown', function (e) { var el = e.target && e.target.closest && e.target.closest('button,[role=button],[title],[aria-label]'); if (el) log('CLICK', (el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || el.tagName).trim().slice(0, 40)) }, true);
  addEventListener('resize', function () { log('RESIZE', innerWidth + 'x' + innerHeight + ' dpr ' + devicePixelRatio) });
  document.addEventListener('visibilitychange', function () { log('VISIBILITY', document.visibilityState) });
  function observeRoot() {
    try {
      new MutationObserver(function (ms) { ms.forEach(function (m) { log('HTML-ATTR', m.attributeName + '=' + String(document.documentElement.getAttribute(m.attributeName)).slice(0, 70)) }) }).observe(document.documentElement, { attributes: true });
      new MutationObserver(function (ms) { ms.forEach(function (m) { if (m.attributeName === 'data-loaded' && m.target.getAttribute('data-loaded') === 'true') C.rendered++ }) }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-loaded'], subtree: true });
    } catch (e) {}
  }
  observeRoot();
  // ---- on-screen badge
  var badge, panel, ta;
  function paint() {
    if (!badge) return;
    var bad = C.missing > 0 || C.loadErr > 0 || C.ctxLost > 0;
    badge.style.background = bad ? '#b00020' : 'rgba(20,40,70,.88)';
    badge.textContent = (window.__khKeepFonts ? '[KEEP-FONTS ON] ' : '') + 'DIAG  fonts live ' + live.size + ' | removed ' + C.del + ' | pages ' + C.rendered + (C.missing ? ' | SQUARES-LIKELY x' + C.missing : '') + (C.loadErr ? ' | load errors ' + C.loadErr : '') + (C.ctxLost ? ' | ctx lost ' + C.ctxLost : '') + '   [click = log]';
    try { if (ta && panel.style.display === 'block') { ta.value = text(); } } catch (e) {}
  }
  function text() { return 'KH-DIAG ' + new Date().toISOString() + ' ua ' + navigator.userAgent.replace(/Mozilla\/5.0 /, '') + '\ncounters ' + JSON.stringify(C) + ' live ' + live.size + ' dpr ' + devicePixelRatio + '\n' + LOG.slice(-700).join('\n') + (prev ? '\n---- previous session (saved) ----\n' + prev.slice(-6000) : '') }
  function copy() { var s = text(); try { navigator.clipboard.writeText(s).catch(function () { fallback(s) }) } catch (e) { fallback(s) } }
  function fallback(s) { try { ta.value = s; ta.select(); document.execCommand('copy') } catch (e) {} }
  function ui() {
    if (!document.body) return setTimeout(ui, 200);
    badge = document.createElement('div');
    badge.style.cssText = 'position:fixed;left:6px;bottom:6px;z-index:2147483647;color:#fff;font:12px Consolas,monospace;padding:4px 8px;border-radius:6px;cursor:pointer;direction:ltr;max-width:90vw;white-space:nowrap;overflow:hidden;opacity:.92';
    panel = document.createElement('div');
    panel.style.cssText = 'display:none;position:fixed;left:6px;bottom:34px;z-index:2147483647;width:min(900px,92vw);background:#fff;color:#000;border:2px solid #1e3a5f;border-radius:8px;padding:8px;direction:ltr';
    ta = document.createElement('textarea'); ta.readOnly = true; ta.style.cssText = 'width:100%;height:300px;font:11px Consolas,monospace';
    var b = document.createElement('button'); b.textContent = 'Copy log'; b.style.cssText = 'font-size:15px;padding:4px 14px;margin-top:6px'; b.onclick = copy;
    var x = document.createElement('button'); x.textContent = 'Close'; x.style.cssText = 'font-size:15px;padding:4px 14px;margin:6px 0 0 8px'; x.onclick = function () { panel.style.display = 'none' };
    var k = document.createElement('button'); k.style.cssText = 'font-size:15px;padding:4px 14px;margin:6px 0 0 8px';
    function kLabel() { k.textContent = 'Experiment: keep fonts = ' + (window.__khKeepFonts ? 'ON' : 'OFF') }
    k.onclick = function () { window.__khKeepFonts = !window.__khKeepFonts; kLabel(); log('EXPERIMENT', 'keep fonts ' + (window.__khKeepFonts ? 'ON' : 'OFF')); paint() }; kLabel();
    panel.appendChild(ta); panel.appendChild(b); panel.appendChild(x); panel.appendChild(k);
    badge.onclick = function () { panel.style.display = panel.style.display === 'block' ? 'none' : 'block'; ta.value = text() };
    document.body.appendChild(badge); document.body.appendChild(panel); paint();
  }
  ui();
  addEventListener('keydown', function (e) { if (e.ctrlKey && e.shiftKey && (e.key === 'L' || e.key === 'l')) { copy(); log('INFO', 'log copied (Ctrl+Shift+L)') } }, true);
  setInterval(function () { try { localStorage.setItem('khDiagLog', LOG.slice(-120).join('\n')) } catch (e) {} }, 3000);
  setInterval(function () { if (!window.__khTransportLogged && (fakeSeen)) { window.__khTransportLogged = 1; log('INFO', 'PDF.js messages seen via structuredClone => worker runs on the MAIN THREAD (fake worker)') } var m = performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) + 'MB heap' : ''; log('TICK', 'live ' + live.size + ' removed ' + C.del + ' missing ' + C.missing + ' ' + m) }, 20000);
  log('INFO', 'diagnostics started');
})();
