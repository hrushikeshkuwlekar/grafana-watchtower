/* ============================================================================
 * Grafana Watchtower  —  readable source
 * Powered by JARVIS: JavaScript Alarm for Red Values In Screens.
 * ----------------------------------------------------------------------------
 * Works on ANY Grafana dashboard — no list of titles needed.
 *
 * Every scan it finds every panel on the page and asks Grafana itself
 * "is this red?": stat / bar-gauge / table / alert-list values are painted
 * red by Grafana when they cross a red threshold (text colour or background).
 * Value mappings like "DOWN" shown in red count too.
 *
 * On top of that, CUSTOM_RULES can force a panel red by title + number
 * (useful when a panel's thresholds are not set up to turn red).
 *
 * When anything is red it:
 *   1. Plays a light two-note chime (repeats until acknowledged)
 *   2. Makes the whole screen edge glow red
 *   3. Paints a pulsing red favicon badge + flashes the tab title
 *
 * Grafana only draws panels that have been scrolled into view, so on launch
 * (and whenever you switch dashboard) the script quickly scrolls through the
 * page once to load every panel, then returns to where you were.
 * Click the reactor ring to do that sweep again.
 *
 * HUD controls (bottom-right):
 *   Hover  — full detail card (click an alert to jump to its panel)
 *   Drag   — move the HUD anywhere; position is remembered.
 *            Double-click the HUD title to snap it back to the corner.
 *   ◎  Reactor ring — re-sweep the dashboard
 *   ✓  Acknowledge — stops the tone for the alerts currently firing.
 *      A NEW panel going red re-arms it. Cleared alerts are forgotten.
 *   🔈 Mute toggle — silences all sound.
 *
 * Do NOT edit grafana-noc-alert.bookmarklet.txt by hand. Edit this file, then
 * run:  node build-bookmarklet.js
 * (Keep "//" and "/*" out of string literals — the build strips comments.)
 * ========================================================================== */
(function () {
  const VERSION = '2.0.0';

  /* Clicking the bookmark again replaces the copy already running in this
   * tab. Very old copies (before this version) can't be stopped from
   * outside, so ask for a page reload instead of silently doing nothing. */
  if (window.__gsa) {
    if (typeof window.__gsa.stop === 'function') {
      window.__gsa.stop();
    } else {
      alert('An older Grafana Watchtower is still running in this tab.\n\n' +
            'Reload the page (Cmd/Ctrl+R), then click the bookmark again.');
      return;
    }
  }
  let stopped = false;
  const timers = [];
  function later(fn, ms) { timers.push(setTimeout(function () { if (!stopped) fn(); }, ms)); }
  function every(fn, ms) { timers.push(setInterval(function () { if (!stopped) fn(); }, ms)); }
  const self = { version: VERSION, stop: function () { stopAll(); }, debug: function () { toggleDebug(); } };
  window.__gsa = self;

  /* ---- tunables ---------------------------------------------------------- */
  const CHECK_EVERY_MS  = 2000;    // scan panels often -> earlier warning
  const FIRST_CHECK_MS  = 800;     // first scan right after launch
  const REPEAT_EVERY_MS = 7500;    // re-chime while an alert is un-acknowledged
  const PULSE_EVERY_MS  = 600;     // tab title / favicon pulse speed
  const VOLUME          = 0.35;    // master volume (0..1) — light, not a klaxon
  const SWEEP_ON_LOAD   = true;    // scroll through once so every panel loads
  const SWEEP_STEP_MS   = 600;     // pause per screen while sweeping
  const SWEEP_EVERY_MS  = 0;       // >0 = re-sweep periodically (keeps off-screen
                                   // panels fresh on newer Grafana); 0 = off
  const MAX_ELS_PER_PANEL = 800;   // safety cap for huge tables
  const CLEAR_AFTER_CHECKS = 3;    // a red panel must read not-red this many scans
                                   // in a row before its alert clears (no flapping)
  const RAISE_AFTER_CHECKS = 1;    // a panel must read red this many scans in a row
                                   // before it alarms (1 = on the first red scan)

  /* ---- v2 features ------------------------------------------------------- */
  const WARNING_TIER  = true;      // orange panels: amber glow + one soft chime,
                                   // never repeated, no acknowledge needed
  const WATCHDOG      = true;      // amber alarm when the dashboard can no longer
                                   // be watched (panels gone, login form, all No data)
  const WATCHDOG_AFTER_MS  = 60000;  // how long a problem must last before alarming
  const WATCHDOG_REPEAT_MS = 60000;  // soft re-chime until acknowledged or fixed
  const NOTIFY        = true;      // desktop notification for a new red alert while
                                   // the tab is hidden (asks permission on first HUD click)
  /* Screen wake lock (eye button) and spoken alerts (bell button) are switched
   * in the HUD; both start off and the choice is remembered per Grafana site. */

  /* Panels whose title is listed here are never treated as red. */
  const IGNORE = [];

  /* Extra rules: title, comparison, threshold -> red when true.
   * Comparisons: '>', '>=', '<', '<=', '==', '!='.
   * These ADD to Grafana's own red colouring; they never suppress it.
   *
   * Rules come in packs. Set a pack to false to turn it off, e.g. if your
   * dashboards use one of these titles for something that isn't a problem.
   * Put your own rules in MY_RULES. */
  const RULE_PACKS = {
    alerting:   true,   // Grafana alert counts
    kubernetes: true,   // pod / node / workload health counts
    capacity:   true,   // cluster, node and disk usage %
    jvm:        true,   // Java heap, GC and CPU
  };
  const PACK_RULES = {
    alerting: [
      ['Firing Alerts', '>=', 1],
    ],
    kubernetes: [
      ['Nodes NotReady', '>=', 1], ['Node Pressure', '>=', 1],
      ['Node-exporter Down', '>=', 1], ['Ready Nodes', '<', 1],
      ['PVC Pending/Lost', '>=', 1], ['Pods Pending', '>=', 1],
      ['Pods Failed', '>=', 1], ['Pods Not Ready', '>=', 1],
      ['CrashLoopBackOff', '>=', 1], ['Image / Config Errors', '>=', 1],
      ['OOMKilled (1h)', '>=', 1], ['Deployments Degraded', '>=', 1],
      ['StatefulSets Degraded', '>=', 1], ['DaemonSets Degraded', '>=', 1],
      ['Failed Jobs', '>=', 1], ['Nodes Rebooted Last 2h', '>=', 10],
      ['Restarts (1h)', '>=', 10], ['HPA at Max', '>=', 10],
    ],
    capacity: [
      ['Disks > 85%', '>=', 1], ['PVC > 85% Full', '>=', 1],
      ['Cluster CPU % of Allocatable', '>=', 85],
      ['Cluster Memory % of Allocatable', '>=', 85], ['Max Node Disk %', '>=', 85],
      ['Busiest Node CPU %', '>=', 85], ['Busiest Node Memory %', '>=', 85],
      ['CPU Requests % of Allocatable', '>=', 85],
      ['Memory Requests % of Allocatable', '>=', 85], ['Pod Slots Used %', '>=', 85],
    ],
    jvm: [
      ['JVM Heap High', '>=', 1], ['JVM GC Pressure', '>=', 1],
      ['JVM CPU High', '>=', 1], ['Memory Near Limit', '>=', 1],
      ['Full GCs (15m)', '>=', 1], ['JVMs Reporting', '<', 1],
      ['Worst JVM Heap %', '>=', 85], ['Worst JVM GC Time %', '>=', 10],
    ],
  };
  const MY_RULES = [
    /* your own, e.g. ['Queue Depth', '>', 1000] */
  ];
  const CUSTOM_RULES = MY_RULES.slice();
  Object.keys(RULE_PACKS).forEach(function (name) {
    if (RULE_PACKS[name]) CUSTOM_RULES.push.apply(CUSTOM_RULES, PACK_RULES[name]);
  });
  const OPS = {
    '>':  function (a, b) { return a > b; },
    '>=': function (a, b) { return a >= b; },
    '<':  function (a, b) { return a < b; },
    '<=': function (a, b) { return a <= b; },
    '==': function (a, b) { return a === b; },
    '!=': function (a, b) { return a !== b; },
  };
  const RULES = {};
  CUSTOM_RULES.forEach(function (r) {
    if (!OPS[r[1]]) {
      console.warn('[Watchtower] rule "' + r[0] + '" has unknown comparison "' + r[1] + '" and was skipped');
      return;
    }
    RULES[r[0]] = r;
  });
  const IGNORED = {};
  IGNORE.forEach(function (t) { IGNORED[t] = true; });

  /* Grafana DOM hooks, newest first. Covers Grafana 8 through 12+. */
  const PANEL_SEL = [
    'section[data-testid^="data-testid Panel header"]',   // 10+ PanelChrome
    '[data-viz-panel-key]',                               // 11+ scenes
    '.panel-container',                                   // 8 / 9
    '[data-panelid]',                                     // grid item
  ].join(',');
  const CONTENT_SEL = '[data-testid$="panel content"],.panel-content';
  /* Only the panel HEADER is skipped. Never skip <button>/<a>: a stat tile
   * with data links is itself rendered as a button/link. */
  const HEADER_SEL = [
    '[data-testid$="header-container"]',                  // 11 + 12/13 spellings
    '.panel-header', '.panel-title-container',            // 8 / 9
    '[role="menu"]', '[role="tooltip"]',
  ].join(',');

  /* ---- state ------------------------------------------------------------- */
  let ctx = null;
  let muted = false;
  let bus = null;               // gain node of the tone currently playing
  let lastTone = 0;
  let activeCount = 0;          // panels currently firing
  let unackedCount = 0;         // firing panels not yet acknowledged
  let lastFound = 0;
  let lastFiring = [];
  let wasRed = new Set();
  const held = new Map();       // key -> { f: last firing item, miss: not-red scans }
  const pending = new Map();    // key -> red scans so far, for panels not alarming yet
  const acked = new Set();
  const since = new Map();      // key -> when that alert started (kept through the hold)
  const warnHeld = new Map();   // orange panels: key -> { f, miss }
  const warnSince = new Map();
  let lastWarn = [];
  let dogArmed = false;         // panels have been seen on this dashboard
  let dogProblem = '';          // what is wrong right now ('' = nothing)
  let dogSince = 0;             // when that started
  let dogActive = '';           // a problem that has lasted long enough to alarm
  let dogAcked = false;
  let dogTone = 0;
  let sweeping = false;
  let lastPath = location.pathname;

  /* =========================================================================
   * AUDIO  —  light chime (soft sine "ping-ping", played twice)
   * Every tone goes through its own gain "bus" so Ack / Mute can cut it
   * off instantly, mid-note.
   * ======================================================================= */
  function audioOk() {
    if (!ctx) return false;
    if (ctx.state === 'suspended') ctx.resume();
    return true;
  }

  function stopTone() {
    if (!bus) return;
    const b = bus;
    bus = null;
    try {
      b.gain.cancelScheduledValues(ctx.currentTime);
      b.gain.setTargetAtTime(0, ctx.currentTime, 0.015);
      setTimeout(function () { b.disconnect(); }, 300);
    } catch (e) { /* ignore */ }
  }

  function newBus(level) {
    stopTone();
    bus = ctx.createGain();
    bus.gain.value = level;
    bus.connect(ctx.destination);
    return bus;
  }

  function note(b, hz, start, dur, peak) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    const t = ctx.currentTime + start;
    o.type = 'sine';
    o.frequency.setValueAtTime(hz, t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(b);
    o.start(t); o.stop(t + dur + 0.05);
  }

  function chime() {
    if (muted || !audioOk()) return;
    const b = newBus(VOLUME);
    [[0, 1318.5], [0.16, 1760], [0.85, 1318.5], [1.01, 1760]].forEach(function (n) {
      note(b, n[1], n[0], 0.6, 0.6);           // body
      note(b, n[1] * 2, n[0], 0.25, 0.08);     // faint shimmer overtone
    });
  }

  /* warning: one soft, lower, descending chime (never repeated) */
  function warnChime() {
    if (muted || !audioOk()) return;
    const b = newBus(VOLUME * 0.6);
    [[0, 784], [0.2, 587.3]].forEach(function (n) { note(b, n[1], n[0], 0.7, 0.45); });
  }

  /* watchdog: two soft, low taps */
  function dogChime() {
    if (muted || !audioOk()) return;
    const b = newBus(VOLUME * 0.6);
    [[0, 523.25], [0.22, 392]].forEach(function (n) { note(b, n[1], n[0], 0.5, 0.45); });
  }

  function bootChime() {
    if (muted || !audioOk()) return;
    const b = newBus(VOLUME * 0.6);
    [880, 1174.7, 1568].forEach(function (hz, i) { note(b, hz, i * 0.09, 0.35, 0.5); });
  }

  /* =========================================================================
   * FAVICON  —  red count badge, pulsing
   * ======================================================================= */
  let origFavicon = null;
  function iconLink() {
    let l = document.querySelector("link[rel~='icon']");
    if (!l) {
      l = document.createElement('link');
      l.rel = 'icon';
      document.head.appendChild(l);
    }
    if (origFavicon === null) origFavicon = l.getAttribute('href') || '';
    return l;
  }

  function drawFavicon(count, bright) {
    const S = 64;
    const c = document.createElement('canvas');
    c.width = S; c.height = S;
    const x = c.getContext('2d');
    x.fillStyle = bright ? '#ff1f1f' : '#7a0000';
    x.beginPath(); x.arc(S / 2, S / 2, S / 2, 0, Math.PI * 2); x.fill();
    x.lineWidth = 4;
    x.strokeStyle = bright ? '#ffd0d0' : '#ff6b6b';
    x.beginPath(); x.arc(S / 2, S / 2, S / 2 - 3, 0, Math.PI * 2); x.stroke();
    const txt = count > 99 ? '99+' : String(count);
    x.fillStyle = '#ffffff';
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    x.font = 'bold ' + (txt.length >= 3 ? 26 : txt.length === 2 ? 34 : 42) + 'px sans-serif';
    x.fillText(txt, S / 2, S / 2 + 2);
    iconLink().href = c.toDataURL('image/png');
  }

  function restoreFavicon() {
    if (origFavicon !== null) iconLink().href = origFavicon;
  }

  /* =========================================================================
   * TAB + SCREEN GLOW
   * ======================================================================= */
  let origTitle = null;
  let ourTitle = null;          // the last title Watchtower wrote
  let pulseState = false;
  let pulseTimer = null;

  function startGlow() {
    glow.classList.add('gsa-on');
    glow.classList.toggle('gsa-quiet', unackedCount === 0);
    if (origTitle === null) origTitle = document.title;
    if (pulseTimer) return;
    pulseTimer = setInterval(function () {
      if (document.title !== ourTitle) origTitle = document.title;   // Grafana renamed the tab
      pulseState = !pulseState;
      const n = activeCount;
      document.title = (pulseState ? '🔴 ' : '⚠️ ') + n + ' ALERT' + (n === 1 ? '' : 'S');
      ourTitle = document.title;
      drawFavicon(n, pulseState);
    }, PULSE_EVERY_MS);
  }

  function stopGlow() {
    glow.classList.remove('gsa-on', 'gsa-quiet');
    if (pulseTimer) { clearInterval(pulseTimer); pulseTimer = null; }
    if (origTitle !== null && document.title === ourTitle) document.title = origTitle;
    origTitle = null;
    ourTitle = null;
    restoreFavicon();
  }

  /* =========================================================================
   * COLOUR  —  is this CSS colour "Grafana red"?
   * Grafana reds: #F2495C, #E02F44, #C4162A, #FF7383 (hue ~350°).
   * Orange (#FF9830, ~30°) and yellow are NOT red.
   * ======================================================================= */
  function redRGB(r, g, b, a) {
    if (a < 0.35) return false;
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b);
    const d = max - Math.min(r, g, b);
    if (max !== r || d < 0.25) return false;          // not red-dominant / greyish
    const hue = 60 * (((g - b) / d + 6) % 6);
    return hue <= 15 || hue >= 335;
  }

  /* Browsers report colours as rgb(), but also as color(srgb ...), oklch(),
   * oklab(), lab(), color-mix() ... Instead of parsing each syntax, paint the
   * colour on a 1x1 canvas and read the pixel back as plain RGBA. */
  const cv = document.createElement('canvas');
  cv.width = cv.height = 1;
  const c2 = cv.getContext('2d', { willReadFrequently: true });
  const colourCache = new Map();
  const SENTINEL = '#010203';

  function toRGBA(tok) {
    if (colourCache.has(tok)) return colourCache.get(tok);
    let res = null;
    try {
      c2.fillStyle = SENTINEL;
      c2.fillStyle = tok;                       // ignored if tok is not a valid colour
      if (c2.fillStyle !== SENTINEL || tok.toLowerCase() === SENTINEL) {
        c2.clearRect(0, 0, 1, 1);
        c2.fillRect(0, 0, 1, 1);
        const d = c2.getImageData(0, 0, 1, 1).data;
        res = [d[0], d[1], d[2], d[3] / 255];
      }
    } catch (e) { res = null; }
    if (colourCache.size > 2000) colourCache.clear();
    colourCache.set(tok, res);
    return res;
  }

  /* every colour function (with balanced, nested brackets) and #hex in a value */
  function colourTokens(css) {
    const out = [];
    if (!css || css === 'none') return out;
    css = css.replace(/url\([^)]*\)/g, '');
    const re = /(?<![\w-])(?:color-mix|rgba?|hsla?|hwb|oklab|oklch|lab|lch|color)\(/gi;
    let m;
    while ((m = re.exec(css))) {
      let depth = 1, i = re.lastIndex;
      while (i < css.length && depth) {
        const ch = css[i++];
        if (ch === '(') depth++; else if (ch === ')') depth--;
      }
      out.push(css.slice(m.index, i));
      re.lastIndex = i;
    }
    (css.replace(/(?<![\w-])(?:color-mix|rgba?|hsla?|hwb|oklab|oklch|lab|lch|color)\([^)]*\)?/gi, '')
        .match(/#[0-9a-f]{3,8}\b/gi) || []).forEach(function (h) { out.push(h); });
    return out;
  }

  function tokenIsRed(tok) {
    const c = toRGBA(tok);
    if (c) return redRGB(c[0], c[1], c[2], c[3]);
    /* browser could not paint it (e.g. very new syntax): try colours nested inside */
    const inner = tok.slice(tok.indexOf('(') + 1, -1);
    return colourTokens(inner).some(tokenIsRed);
  }

  function hasRed(cssValue) {
    return colourTokens(cssValue).some(tokenIsRed);
  }

  /* Grafana orange (warning): #FF9830, #FF780A, #FA6400, #F5B73B, #FFB357
   * (hue ~24-41). Yellow (#FADE2A, ~52) is NOT orange. Separate from the
   * red test above, which is unchanged. */
  function orangeRGB(r, g, b, a) {
    if (a < 0.35) return false;
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b);
    const d = max - Math.min(r, g, b);
    if (max !== r || d < 0.25) return false;
    const hue = 60 * (((g - b) / d + 6) % 6);
    return hue >= 18 && hue <= 45;
  }

  function tokenIsOrange(tok) {
    const c = toRGBA(tok);
    if (c) return orangeRGB(c[0], c[1], c[2], c[3]);
    const inner = tok.slice(tok.indexOf('(') + 1, -1);
    return colourTokens(inner).some(tokenIsOrange);
  }

  function hasOrange(cssValue) {
    return colourTokens(cssValue).some(tokenIsOrange);
  }

  function ownText(el) {
    let s = '';
    for (const n of el.childNodes) if (n.nodeType === 3) s += n.nodeValue;
    return s.trim();
  }

  /* =========================================================================
   * PANEL DISCOVERY + READING
   * ======================================================================= */
  function findPanels() {
    const all = Array.from(document.querySelectorAll(PANEL_SEL)).filter(function (p) {
      return !hud.contains(p) && !p.querySelector('.dashboard-row');
    });
    /* keep the innermost match so each panel is counted once */
    const panels = all.filter(function (p) {
      return !all.some(function (q) { return q !== p && p.contains(q); });
    });
    return panels.length ? panels : valuePanels();
  }

  /* Fallback when a Grafana build has none of the known panel markers:
   * start from every short numeric text on screen ("34", "100%", "1.24 ms")
   * and walk up while the surrounding text stays small — that box is a tile. */
  const NUM_RE = /^-?[\d.,]+\s?[a-zA-Z\u00b5%\/]{0,5}$/;
  function valuePanels() {
    const found = new Set();
    for (const leaf of document.querySelectorAll('div,span,p,h1,h2,h3,h4,h5,h6')) {
      if (leaf.children.length || hud.contains(leaf)) continue;
      const t = leaf.textContent.trim();
      if (!t || t.length > 14 || !NUM_RE.test(t) || leaf.offsetParent === null) continue;
      let node = leaf, ok = true;
      for (let i = 0; i < 12 && node.parentElement && node.parentElement !== document.body; i++) {
        const up = node.parentElement;
        if (up.matches('table,[role="table"],[role="grid"],[role="row"],.rdg')) { ok = false; break; }
        if (up.innerText.length > t.length + 80) break;
        node = up;
      }
      if (ok && node !== leaf) found.add(node);
    }
    return Array.from(found);
  }

  function panelTitle(p) {
    const m = (p.getAttribute('data-testid') || '').match(/^data-testid Panel header (.*)$/);
    if (m && m[1].trim()) return m[1].trim();
    const h = p.querySelector('[data-testid$="header-container"] h2,.panel-title-text,.panel-title,h2,h6');
    if (h && h.textContent.trim()) return h.textContent.trim();
    return (p.getAttribute('aria-label') || '').replace(/^Panel container title\s*/, '').trim();
  }

  /* "row 2, col 5" for untitled panels, from their on-screen grid position */
  function gridLabels(panels) {
    const sc = scroller();
    const pos = panels.map(function (p) {
      const r = p.getBoundingClientRect();
      return { p: p, top: Math.round((r.top + sc.scrollTop) / 8), left: r.left };
    });
    const tops = Array.from(new Set(pos.map(function (x) { return x.top; }))).sort(function (a, b) { return a - b; });
    const labels = new Map();
    tops.forEach(function (t, row) {
      pos.filter(function (x) { return x.top === t; })
         .sort(function (a, b) { return a.left - b.left; })
         .forEach(function (x, col) { labels.set(x.p, 'Untitled · row ' + (row + 1) + ', col ' + (col + 1)); });
    });
    return labels;
  }

  function panelKey(p, title, seen) {
    const k = p.closest('[data-viz-panel-key],[data-panelid]');
    const id = k && (k.getAttribute('data-viz-panel-key') || k.getAttribute('data-panelid'));
    const dash = location.pathname + '|';           // panel ids repeat on every dashboard
    if (id) return dash + 'id:' + id;
    seen[title] = (seen[title] || 0) + 1;
    return dash + 't:' + title + '#' + seen[title];
  }

  /* Returns { red, value, texts } for one panel. Text is only collected
   * when wantTexts is set (the panel has a rule); otherwise reading stops
   * at the first red value. */
  function readPanel(p, wantTexts) {
    const els = (p.querySelector(CONTENT_SEL) || p).querySelectorAll('*');
    const texts = [];
    let redValue = null;
    let warnValue = null;
    let n = 0;
    for (const el of els) {
      if (++n > MAX_ELS_PER_PANEL) break;
      if (el instanceof SVGElement || el.tagName === 'CANVAS') continue;
      const hdr = el.closest(HEADER_SEL);
      if (hdr && p.contains(hdr)) continue;
      const own = ownText(el);
      if (own && wantTexts) texts.push(own);
      if (redValue !== null) { if (wantTexts) continue; break; }
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      /* also skip red inside a hidden parent (display:none wrapper).
       * display:contents has no box of its own but its text still shows. */
      if (cs.display !== 'contents' && el.checkVisibility &&
          !el.checkVisibility({ visibilityProperty: true })) continue;
      if (own && hasRed(cs.color)) {
        /* "91" + "%" live in sibling spans under a red parent: show "91%" */
        const par = el.parentElement;
        redValue = (par && par !== p && hasRed(getComputedStyle(par).color) &&
                    par.textContent.trim().length <= 20) ? par.textContent.trim() : own;
      } else if ((hasRed(cs.backgroundColor) || hasRed(cs.backgroundImage)) && el.textContent.trim()) {
        redValue = el.textContent.trim();
      } else if (WARNING_TIER && warnValue === null) {
        if (own && hasOrange(cs.color)) {
          const par = el.parentElement;
          warnValue = (par && par !== p && hasOrange(getComputedStyle(par).color) &&
                       par.textContent.trim().length <= 20) ? par.textContent.trim() : own;
        } else if ((hasOrange(cs.backgroundColor) || hasOrange(cs.backgroundImage)) && el.textContent.trim()) {
          warnValue = el.textContent.trim();
        }
      }
    }
    return { red: redValue !== null, value: redValue, texts: texts, warn: redValue === null ? warnValue : null };
  }

  function ruleHit(title, texts) {
    const rule = RULES[title];
    if (!rule) return null;
    const body = texts.join(' ').trim();
    if (!body || body.length > 25) return null;
    const m = body.replace(/,/g, '').match(/-?\d+(\.\d+)?/);
    if (!m) return null;
    const v = parseFloat(m[0]);
    const hit = OPS[rule[1]](v, rule[2]);
    return hit ? body : null;
  }

  /* =========================================================================
   * SWEEP  —  scroll through once so Grafana renders lazy panels
   * ======================================================================= */
  function scroller() {
    const first = document.querySelector(PANEL_SEL);
    for (let n = first && first.parentElement; n && n !== document.body; n = n.parentElement) {
      const oy = getComputedStyle(n).overflowY;
      if ((oy === 'auto' || oy === 'scroll') && n.scrollHeight > n.clientHeight + 40) return n;
    }
    return document.scrollingElement || document.documentElement;
  }

  function sweep() {
    if (sweeping) return;
    const s = scroller();
    if (s.scrollHeight <= s.clientHeight + 40) return;
    sweeping = true;
    updateUI();
    const start = s.scrollTop;
    const step = Math.max(200, s.clientHeight * 0.8);
    let y = 0;
    (function next() {
      if (y >= s.scrollHeight) {
        s.scrollTop = start;
        sweeping = false;
        later(check, SWEEP_STEP_MS);
        return;
      }
      s.scrollTop = y;
      y += step;
      later(next, SWEEP_STEP_MS);
    })();
  }

  /* =========================================================================
   * MAIN CHECK LOOP
   * ======================================================================= */
  function check() {
    if (location.pathname !== lastPath) {           // switched dashboard
      lastPath = location.pathname;
      held.clear();                                 // forget the old dashboard's alerts
      acked.clear();
      pending.clear();
      since.clear();
      warnHeld.clear();
      warnSince.clear();
      lastWarn = [];
      dogArmed = false;
      dogProblem = dogActive = '';
      dogAcked = false;
      closeNotes();
      wasRed = new Set();
      lastFiring = [];
      refresh(false);
      if (SWEEP_ON_LOAD) later(sweep, 1500);
      return;                                       // old panels may still be on the page
    }
    const panels = findPanels();
    const firing = [];
    const nowRed = new Set();
    const redSeen = new Set();
    const seen = {};
    const fresh = [];
    const warnNow = [];
    let freshAlert = false;
    let grid = null;
    for (const p of panels) {
      let title = panelTitle(p);
      if (!title) title = (grid = grid || gridLabels(panels)).get(p) || 'Untitled panel';
      if (IGNORED[title]) continue;
      const key = panelKey(p, title, seen);
      const r = readPanel(p, !!RULES[title]);
      const value = r.red ? r.value : ruleHit(title, r.texts);
      if (value === null) {
        if (r.warn !== null) warnNow.push({ key: key, title: title, value: r.warn, el: p });
        continue;
      }
      redSeen.add(key);
      if (!held.has(key)) {                         // not alarming yet
        const n = (pending.get(key) || 0) + 1;
        if (n < RAISE_AFTER_CHECKS) { pending.set(key, n); continue; }
      }
      pending.delete(key);
      nowRed.add(key);
      const item = { key: key, title: title, value: value, el: p };
      firing.push(item);
      held.set(key, { f: item, miss: 0 });
      if (!since.has(key)) since.set(key, Date.now());
      if (!wasRed.has(key) && !acked.has(key)) { freshAlert = true; fresh.push(item); }
    }
    /* hold an alert through brief not-red blips (refresh / re-render) */
    held.forEach(function (h, k) {
      if (nowRed.has(k)) return;
      if (++h.miss >= CLEAR_AFTER_CHECKS) { held.delete(k); since.delete(k); closeNote(k); return; }
      nowRed.add(k);
      firing.push(h.f);
    });
    /* warnings: same hold as red, and a panel that is red is never a warning */
    let freshWarn = false;
    const warnKeys = new Set();
    warnNow.forEach(function (w) {
      if (nowRed.has(w.key)) return;
      warnKeys.add(w.key);
      if (!warnHeld.has(w.key)) { freshWarn = true; warnSince.set(w.key, Date.now()); }
      warnHeld.set(w.key, { f: w, miss: 0 });
    });
    warnHeld.forEach(function (h, k) {
      if (warnKeys.has(k)) return;
      if (nowRed.has(k) || ++h.miss >= CLEAR_AFTER_CHECKS) { warnHeld.delete(k); warnSince.delete(k); }
    });
    lastWarn = Array.from(warnHeld.values()).map(function (h) { return h.f; });
    watch(panels);
    pending.forEach(function (n, k) { if (!redSeen.has(k)) pending.delete(k); });
    acked.forEach(function (k) { if (!nowRed.has(k)) acked.delete(k); });
    wasRed = nowRed;
    lastFound = panels.length;
    lastFiring = firing;
    lastScanAt = new Date();
    refresh(freshAlert);
    if (freshWarn && unackedCount === 0) warnChime();     // red keeps priority
    if (dogActive && !dogAcked && unackedCount === 0 && Date.now() - dogTone >= WATCHDOG_REPEAT_MS) {
      dogChime();
      dogTone = Date.now();
    }
    if (fresh.length) { notify(fresh); speakAlerts(fresh); }
    if (debugOn) renderDebug();
  }

  /* =========================================================================
   * WATCHDOG  —  notice when the dashboard can no longer be watched.
   * Arms only once panels have been seen here, so the home page or a search
   * page never alarms. (A full page reload removes any bookmarklet; that
   * case can't be caught from inside the page.)
   * ======================================================================= */
  function loginShown() {
    return /\/login\/?$/.test(location.pathname) ||
      (!!document.querySelector('input[name="user"]') &&
       !!document.querySelector('input[name="password"],input[type="password"]'));
  }

  function allNoData(panels) {
    return panels.length > 0 && panels.every(function (p) {
      if (p.querySelector('[data-testid="data-testid Panel status error"],.panel-info-corner--error')) return true;
      return /\bNo data\b/.test((p.querySelector(CONTENT_SEL) || p).textContent);
    });
  }

  function watch(panels) {
    if (!WATCHDOG || sweeping) return;
    const login = loginShown();
    if (panels.length && !login) dogArmed = true;
    if (!dogArmed) return;
    const problem = login ? 'Login required'
      : !panels.length ? 'No panels visible'
      : allNoData(panels) ? 'All panels show No data or errors' : '';
    if (!problem) { dogProblem = dogActive = ''; dogAcked = false; return; }
    if (!dogProblem) dogSince = Date.now();
    dogProblem = problem;
    if (dogActive) dogActive = problem;
    else if (Date.now() - dogSince >= WATCHDOG_AFTER_MS) { dogActive = problem; dogAcked = false; dogTone = 0; }
  }

  /* amber = warnings or the watchdog, with no red alert */
  function amberOn() { return lastWarn.length > 0 || !!dogActive; }

  function refresh(freshAlert) {
    activeCount = lastFiring.length;
    unackedCount = lastFiring.filter(function (f) { return !acked.has(f.key); }).length;
    const now = Date.now();
    if (unackedCount > 0) {
      if (freshAlert || now - lastTone >= REPEAT_EVERY_MS) { chime(); lastTone = now; }
    } else {
      stopTone();
    }
    if (activeCount > 0) startGlow(); else stopGlow();
    glow.classList.toggle('gsa-amber', activeCount === 0 && amberOn());
    glow.classList.toggle('gsa-dq', activeCount === 0 && !lastWarn.length && !!dogActive && dogAcked);
    updateUI();
  }

  /* =========================================================================
   * DESKTOP NOTIFICATIONS  —  only for a NEW red alert while the tab is hidden
   * ======================================================================= */
  const notes = new Map();      // key -> Notification
  let notifyAsked = false;

  function canNotify() {
    return NOTIFY && window.isSecureContext && 'Notification' in window;
  }

  /* browsers only allow the permission request during a click */
  function askNotify(e) {
    if (notifyAsked || !e.target.closest('button,.gsa-core')) return;
    notifyAsked = true;
    if (canNotify() && Notification.permission === 'default') {
      try { Notification.requestPermission(); } catch (err) { /* ignore */ }
    }
  }

  function dashName() {
    return String(origTitle !== null ? origTitle : document.title).split(' - ')[0];
  }

  function notify(items) {
    if (!canNotify() || Notification.permission !== 'granted' || !document.hidden) return;
    items.forEach(function (f) {
      try {
        const n = new Notification('Watchtower · ' + f.title, { body: f.value + ' · ' + dashName(), tag: f.key, silent: muted });
        n.onclick = function () { window.focus(); jumpTo(f.el); n.close(); };
        notes.set(f.key, n);
      } catch (err) { /* e.g. not allowed from a page on this platform */ }
    });
  }

  function closeNote(k) {
    const n = notes.get(k);
    if (n) { n.close(); notes.delete(k); }
  }

  function closeNotes() {
    notes.forEach(function (n) { n.close(); });
    notes.clear();
  }

  /* =========================================================================
   * HUD
   * ======================================================================= */
  const css = [
    '.gsa-hud{position:fixed;right:14px;bottom:14px;z-index:2147483646;width:290px;box-sizing:border-box;padding:9px 10px;',
    'color:#9ef3ff;font:10.5px/1.45 ui-monospace,"SF Mono",Menlo,Consolas,monospace;letter-spacing:.06em;text-transform:uppercase;',
    'background:linear-gradient(160deg,rgba(6,30,44,.9),rgba(2,10,18,.94));border:1px solid rgba(0,229,255,.35);border-radius:10px;',
    'box-shadow:0 0 18px rgba(0,229,255,.18),inset 0 0 24px rgba(0,229,255,.07);backdrop-filter:blur(6px);transition:border-color .3s,box-shadow .3s}',
    '.gsa-hud::before,.gsa-hud::after{content:"";position:absolute;width:12px;height:12px;border:2px solid #00e5ff;pointer-events:none;transition:border-color .3s}',
    '.gsa-hud::before{top:-1px;left:-1px;border-right:0;border-bottom:0;border-radius:10px 0 0 0}',
    '.gsa-hud::after{bottom:-1px;right:-1px;border-left:0;border-top:0;border-radius:0 0 10px 0}',
    '.gsa-hud.gsa-red{color:#ffd0d0;border-color:rgba(255,70,70,.6);box-shadow:0 0 24px rgba(255,30,30,.4),inset 0 0 24px rgba(255,30,30,.12)}',
    '.gsa-hud.gsa-red::before,.gsa-hud.gsa-red::after{border-color:#ff3b3b}',
    '.gsa-hud.gsa-amber{color:#ffe2b8;border-color:rgba(255,170,60,.6);box-shadow:0 0 22px rgba(255,150,30,.35),inset 0 0 24px rgba(255,150,30,.1)}',
    '.gsa-hud.gsa-amber::before,.gsa-hud.gsa-amber::after{border-color:#ffab40}',
    '.gsa-amber .gsa-r1{border-color:rgba(255,170,60,.85)}',
    '.gsa-amber .gsa-r2{border-color:rgba(255,180,80,.7);border-top-color:transparent}',
    '.gsa-amber .gsa-r3{background:radial-gradient(circle,#fff6e8 0,#ffab40 45%,rgba(255,171,64,0) 78%);box-shadow:0 0 10px #ffab40}',
    '.gsa-amber .gsa-card{border-color:rgba(255,170,60,.5)}',
    '.gsa-row{display:flex;align-items:center;gap:9px}',
    '.gsa-core{position:relative;flex:none;width:30px;height:30px;cursor:pointer}',
    '.gsa-core i{position:absolute;border-radius:50%;box-sizing:border-box}',
    '.gsa-r1{inset:0;border:2px dashed rgba(0,229,255,.75);animation:gsa-spin 8s linear infinite}',
    '.gsa-r2{inset:5px;border:1.5px solid rgba(0,229,255,.6);border-top-color:transparent;animation:gsa-spin 2.4s linear infinite reverse}',
    '.gsa-r3{inset:10px;background:radial-gradient(circle,#f2feff 0,#00e5ff 45%,rgba(0,229,255,0) 78%);box-shadow:0 0 10px #00e5ff}',
    '.gsa-sweep .gsa-r1{animation-duration:.8s}',
    '.gsa-red .gsa-r1{border-color:rgba(255,70,70,.85);animation-duration:2.5s}',
    '.gsa-red .gsa-r2{border-color:rgba(255,90,90,.7);border-top-color:transparent;animation-duration:.9s}',
    '.gsa-red .gsa-r3{background:radial-gradient(circle,#fff0f0 0,#ff2a2a 45%,rgba(255,40,40,0) 78%);box-shadow:0 0 12px #ff2a2a;animation:gsa-beat 1s ease-in-out infinite}',
    '.gsa-txt{flex:1;min-width:0}',
    '.gsa-name{font-weight:700;font-size:10px;letter-spacing:.22em;color:#e6fdff}',
    '.gsa-red .gsa-name{color:#fff}',
    '.gsa-sub{font-size:9.5px;opacity:.85;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.gsa-btn{all:unset;flex:none;box-sizing:border-box;width:24px;height:24px;display:grid;place-items:center;border-radius:50%;cursor:pointer;',
    'border:1px solid rgba(0,229,255,.45);background:rgba(0,229,255,.06);color:#9ef3ff;transition:background .2s,box-shadow .2s,opacity .2s}',
    '.gsa-btn:hover{background:rgba(0,229,255,.18);box-shadow:0 0 10px rgba(0,229,255,.55)}',
    '.gsa-btn:focus-visible{outline:1px solid #e6fdff;outline-offset:2px}',
    '.gsa-btn:disabled{opacity:.28;cursor:default;background:transparent;box-shadow:none}',
    '.gsa-btn svg{width:14px;height:14px;fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round}',
    '.gsa-ack.gsa-live{color:#7dffb0;border-color:#7dffb0;background:rgba(125,255,176,.1);animation:gsa-ackp 1.1s ease-in-out infinite}',
    '.gsa-mute.gsa-off{color:#ffb86b;border-color:rgba(255,184,107,.6)}',
    /* eye: open = screen kept awake, closed = normal sleep. Toggling blinks. */
    '.gsa-eye svg g,.gsa-eye svg .gsa-es{transform-box:view-box;transform-origin:12px 12px;transition:transform .18s ease,opacity .18s ease}',
    '.gsa-eye .gsa-eo{transform:scaleY(.08);opacity:0}',
    '.gsa-eye .gsa-ec{opacity:.6}',
    '.gsa-eye .gsa-es{opacity:0}',
    '.gsa-eye.gsa-awake{color:#5ff7ff;border-color:rgba(95,247,255,.85);background:rgba(95,247,255,.1)}',
    '.gsa-eye.gsa-awake .gsa-eo{transform:none;opacity:1}',
    '.gsa-eye.gsa-awake .gsa-ec{transform:scaleY(.08);opacity:0}',
    '.gsa-eye.gsa-awake circle{fill:currentColor;animation:gsa-pupil 2.4s ease-in-out infinite}',
    '.gsa-eye.gsa-na{opacity:.5}',
    '.gsa-eye.gsa-na .gsa-es{opacity:1}',
    '@keyframes gsa-pupil{0%,100%{opacity:.55}50%{opacity:1}}',
    /* bell: spoken alerts on (waves) / off (slash, dimmed) */
    '.gsa-voice.gsa-off{opacity:.6}',
    '.gsa-voice.gsa-on{color:#5ff7ff;border-color:rgba(95,247,255,.85);background:rgba(95,247,255,.1)}',
    /* drag */
    '.gsa-hud{cursor:grab;user-select:none;touch-action:none}',
    '.gsa-hud.gsa-dragging{cursor:grabbing;transition:none}',
    /* hover detail card — sits above/below and left/right depending on where the HUD is */
    '.gsa-pop{position:absolute;right:-1px;bottom:100%;padding-bottom:8px;width:340px;max-width:calc(100vw - 24px);display:none;cursor:default}',
    '.gsa-hud.gsa-down .gsa-pop{bottom:auto;top:100%;padding-bottom:0;padding-top:8px}',
    '.gsa-hud.gsa-alignl .gsa-pop{right:auto;left:-1px}',
    '.gsa-hud:hover .gsa-pop,.gsa-hud:focus-within .gsa-pop{display:block}',
    '.gsa-hud.gsa-dragging .gsa-pop{display:none}',
    '.gsa-card{box-sizing:border-box;padding:10px 12px;border-radius:10px;border:1px solid rgba(0,229,255,.35);',
    'background:linear-gradient(160deg,rgba(6,30,44,.96),rgba(2,10,18,.97));box-shadow:0 0 22px rgba(0,229,255,.2),0 8px 30px rgba(0,0,0,.5);',
    'max-height:min(60vh,440px);overflow:auto;animation:gsa-in .15s ease-out}',
    '.gsa-red .gsa-card{border-color:rgba(255,70,70,.55);box-shadow:0 0 24px rgba(255,30,30,.3),0 8px 30px rgba(0,0,0,.5)}',
    '.gsa-ph{display:flex;justify-content:space-between;align-items:baseline;gap:8px;font-weight:700;letter-spacing:.18em;color:#e6fdff}',
    '.gsa-red .gsa-ph{color:#fff}',
    '.gsa-meta{margin:2px 0 8px;padding-bottom:7px;border-bottom:1px solid rgba(0,229,255,.2);font-size:9.5px;opacity:.7}',
    '.gsa-red .gsa-meta{border-bottom-color:rgba(255,80,80,.3)}',
    '.gsa-item{display:grid;grid-template-columns:12px 1fr auto;gap:1px 8px;align-items:start;padding:6px 4px;margin:0 -4px;border-radius:6px;cursor:pointer}',
    '.gsa-item:hover{background:rgba(255,80,80,.12)}',
    '.gsa-item i{font-style:normal;color:#ff5a5a}',
    '.gsa-item span{text-transform:none;letter-spacing:.02em;font-size:11.5px;color:#ffe2e2;word-break:break-word}',
    '.gsa-item b{font-size:12px;color:#fff;text-align:right;max-width:120px;word-break:break-all;text-transform:none}',
    '.gsa-item small{grid-column:2/4;font-size:9px;letter-spacing:.14em;color:#ff8f8f}',
    '.gsa-item.gsa-acked i,.gsa-item.gsa-acked small{color:#7dffb0}',
    '.gsa-item.gsa-acked span,.gsa-item.gsa-acked b{opacity:.6}',
    '.gsa-ok{padding:4px 0;color:#7dffb0;letter-spacing:.14em}',
    '.gsa-item.gsa-warn i,.gsa-item.gsa-warn small{color:#ffb454}',
    '.gsa-item.gsa-warn span{color:#ffe9cc}',
    '.gsa-item.gsa-warn:hover{background:rgba(255,170,60,.12)}',
    '.gsa-item.gsa-dog{cursor:default}',
    '.gsa-dbg div{position:fixed;z-index:2147483644;pointer-events:none;max-width:260px;box-sizing:border-box;padding:3px 5px;border-radius:4px;',
    'background:rgba(0,0,0,.85);color:#e6fdff;border:1px solid #5a6b74;font:9.5px/1.3 ui-monospace,Menlo,Consolas,monospace;white-space:pre-wrap;word-break:break-all}',
    '.gsa-dbg div.gsa-dred{border-color:#ff3b3b;color:#ffd0d0}',
    '@keyframes gsa-in{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}',
    '.gsa-glow{position:fixed;inset:0;z-index:2147483645;pointer-events:none;opacity:0;transition:opacity .4s;',
    'box-shadow:inset 0 0 110px 30px rgba(255,0,0,.55),inset 0 0 14px 4px rgba(255,40,40,.9)}',
    '.gsa-glow.gsa-on{opacity:1;animation:gsa-glow 1.3s ease-in-out infinite}',
    '.gsa-glow.gsa-on.gsa-quiet{animation:none;opacity:.35}',
    '.gsa-glow.gsa-amber.gsa-dq{animation:none;opacity:.35}',
    '.gsa-glow.gsa-amber{opacity:1;box-shadow:inset 0 0 90px 24px rgba(255,140,0,.42),inset 0 0 12px 3px rgba(255,170,40,.75);animation:gsa-glow 2.6s ease-in-out infinite}',
    '@keyframes gsa-spin{to{transform:rotate(360deg)}}',
    '@keyframes gsa-beat{0%,100%{transform:scale(.8);opacity:.7}50%{transform:scale(1.15);opacity:1}}',
    '@keyframes gsa-glow{0%,100%{opacity:.3}50%{opacity:1}}',
    '@keyframes gsa-ackp{0%,100%{box-shadow:0 0 0 rgba(125,255,176,0)}50%{box-shadow:0 0 12px rgba(125,255,176,.85)}}',
  ].join('');
  const style = document.createElement('style');
  style.textContent = css;
  document.head.appendChild(style);

  const ICON_ACK = '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
  const ICON_ON  = '<svg viewBox="0 0 24 24"><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z"/><path d="M15.5 9a4 4 0 0 1 0 6"/><path d="M18 6.5a7.5 7.5 0 0 1 0 11"/></svg>';
  const ICON_OFF = '<svg viewBox="0 0 24 24"><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z"/><path d="M16 9.5l5 5M21 9.5l-5 5"/></svg>';
  const BELL = '<path d="M6 16.5h12l-1.6-2.2V10.2a4.4 4.4 0 0 0-8.8 0v4.1z"/><path d="M10.3 19.2a1.8 1.8 0 0 0 3.4 0"/>';
  const ICON_VOICE_ON  = '<svg viewBox="0 0 24 24">' + BELL + '<path d="M3.4 9a8.5 8.5 0 0 1 1.9-3.6M20.6 9a8.5 8.5 0 0 0-1.9-3.6"/></svg>';
  const ICON_VOICE_OFF = '<svg viewBox="0 0 24 24">' + BELL + '<path d="M4 4l16 16"/></svg>';
  const ICON_EYE = '<svg viewBox="0 0 24 24">' +
    '<g class="gsa-eo"><path d="M2.5 12s3.6-6 9.5-6 9.5 6 9.5 6-3.6 6-9.5 6-9.5-6-9.5-6z"/><circle cx="12" cy="12" r="2.6"/></g>' +
    '<g class="gsa-ec"><path d="M2.5 11s3.6 5 9.5 5 9.5-5 9.5-5"/><path d="M6.2 14.3l-1.3 2M10.1 15.8l-.4 2.4M13.9 15.8l.4 2.4M17.8 14.3l1.3 2"/></g>' +
    '<path class="gsa-es" d="M4 4l16 16"/></svg>';

  const glow = document.createElement('div');
  glow.className = 'gsa-glow';

  const hud = document.createElement('div');
  hud.className = 'gsa-hud';
  hud.innerHTML =
    '<div class="gsa-row">' +
      '<div class="gsa-core" title="Click: sweep dashboard (load every panel) · Shift+click: diagnostic labels"><i class="gsa-r1"></i><i class="gsa-r2"></i><i class="gsa-r3"></i></div>' +
      '<div class="gsa-txt"><div class="gsa-name" title="Drag to move · double-click to reset position">WATCHTOWER</div><div class="gsa-sub">Initializing…</div></div>' +
      '<button class="gsa-btn gsa-ack" disabled></button>' +
      '<button class="gsa-btn gsa-eye"></button>' +
      '<button class="gsa-btn gsa-voice"></button>' +
      '<button class="gsa-btn gsa-mute"></button>' +
    '</div>' +
    '<div class="gsa-pop"><div class="gsa-card">' +
      '<div class="gsa-ph"><span class="gsa-pt"></span><span class="gsa-pc"></span></div>' +
      '<div class="gsa-meta"></div>' +
      '<div class="gsa-items"></div>' +
    '</div></div>';
  document.body.append(glow, hud);

  const sub = hud.querySelector('.gsa-sub');
  const popTitle = hud.querySelector('.gsa-pt');
  const popCount = hud.querySelector('.gsa-pc');
  const popMeta = hud.querySelector('.gsa-meta');
  const popItems = hud.querySelector('.gsa-items');
  const ackBtn = hud.querySelector('.gsa-ack');
  const muteBtn = hud.querySelector('.gsa-mute');
  const eyeBtn = hud.querySelector('.gsa-eye');
  const voiceBtn = hud.querySelector('.gsa-voice');
  ackBtn.innerHTML = ICON_ACK;
  eyeBtn.innerHTML = ICON_EYE;
  hud.querySelector('.gsa-core').onclick = function (e) {
    if (e.shiftKey) toggleDebug(); else sweep();
  };
  let lastScanAt = null;

  /* ---- drag & remember position ----------------------------------------- */
  const POS_KEY = 'gsa-hud-pos';
  let drag = null;
  let justDragged = false;

  function placeAt(x, y) {
    const w = hud.offsetWidth, h = hud.offsetHeight;
    x = Math.min(Math.max(4, x), window.innerWidth - w - 4);
    y = Math.min(Math.max(4, y), window.innerHeight - h - 4);
    hud.style.left = x + 'px';
    hud.style.top = y + 'px';
    hud.style.right = 'auto';
    hud.style.bottom = 'auto';
  }

  function resetPos() {
    hud.style.left = hud.style.top = hud.style.right = hud.style.bottom = '';
    try { localStorage.removeItem(POS_KEY); } catch (e) { /* ignore */ }
  }

  /* open the detail card on whichever side has room */
  function aimPopup() {
    const r = hud.getBoundingClientRect();
    hud.classList.toggle('gsa-down', r.top + r.height / 2 < window.innerHeight / 2);
    hud.classList.toggle('gsa-alignl', r.left + r.width / 2 < window.innerWidth / 2);
  }
  hud.addEventListener('pointerenter', aimPopup);

  hud.addEventListener('pointerdown', function (e) {
    if (e.button !== 0 || e.target.closest('button,.gsa-pop')) return;
    const r = hud.getBoundingClientRect();
    drag = { sx: e.clientX, sy: e.clientY, ox: r.left, oy: r.top, moved: false, id: e.pointerId };
  });
  hud.addEventListener('pointermove', function (e) {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
    if (!drag.moved) {
      if (Math.abs(dx) + Math.abs(dy) < 5) return;     // still a click, not a drag
      drag.moved = true;
      hud.setPointerCapture(e.pointerId);
      hud.classList.add('gsa-dragging');
    }
    placeAt(drag.ox + dx, drag.oy + dy);
  });
  function endDrag() {
    if (!drag) return;
    if (drag.moved) {
      justDragged = true;
      setTimeout(function () { justDragged = false; }, 0);
      hud.classList.remove('gsa-dragging');
      aimPopup();
      try { localStorage.setItem(POS_KEY, JSON.stringify({ x: hud.offsetLeft, y: hud.offsetTop })); } catch (e) { /* ignore */ }
    }
    drag = null;
  }
  hud.addEventListener('pointerup', endDrag);
  hud.addEventListener('pointercancel', endDrag);
  /* a drag that ends on the ring must not also trigger a sweep */
  hud.addEventListener('click', function (e) {
    if (justDragged) { e.stopPropagation(); e.preventDefault(); }
  }, true);
  hud.querySelector('.gsa-name').addEventListener('dblclick', resetPos);
  function onResize() {
    if (hud.style.left) placeAt(hud.offsetLeft, hud.offsetTop);
  }
  window.addEventListener('resize', onResize);

  function jumpTo(el) {
    if (!el || !el.isConnected) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.animate([{ boxShadow: '0 0 0 3px #ff3b3b' }, { boxShadow: '0 0 0 3px rgba(255,59,59,0)' }],
               { duration: 900, iterations: 3 });
  }

  function renderMute() {
    muteBtn.innerHTML = muted ? ICON_OFF : ICON_ON;
    muteBtn.classList.toggle('gsa-off', muted);
    muteBtn.title = muted ? 'Unmute' : 'Mute';
    muteBtn.setAttribute('aria-label', muteBtn.title);
  }

  /* ---- screen wake lock (eye) ------------------------------------------- */
  const WAKE_KEY = 'gsa-wake';
  let wakeWanted = false;
  let wakeLock = null;
  let wakeErr = '';
  try { wakeWanted = localStorage.getItem(WAKE_KEY) === '1'; } catch (e) { /* ignore */ }

  function wakeBlocked() {
    if (!window.isSecureContext) return 'needs HTTPS';
    if (!('wakeLock' in navigator)) return 'not supported by this browser';
    return '';
  }

  function acquireWake() {
    if (!wakeWanted || wakeLock || document.hidden || wakeBlocked()) return;
    navigator.wakeLock.request('screen').then(function (l) {
      if (stopped || !wakeWanted) { l.release().catch(function () {}); return; }
      wakeLock = l;
      wakeErr = '';
      l.addEventListener('release', function () { if (wakeLock === l) { wakeLock = null; renderEye(); } });
      renderEye();
    }, function () {
      wakeErr = 'refused by the browser';
      renderEye();
    });
  }

  function releaseWake() {
    if (!wakeLock) return;
    const l = wakeLock;
    wakeLock = null;
    l.release().catch(function () {});
  }

  /* the browser drops the lock whenever the tab is hidden: take it again */
  function onVisibility() { if (!document.hidden) acquireWake(); }
  document.addEventListener('visibilitychange', onVisibility);

  function renderEye() {
    const why = wakeBlocked() || (wakeWanted ? wakeErr : '');
    const awake = wakeWanted && !why;
    eyeBtn.classList.toggle('gsa-awake', awake);
    eyeBtn.classList.toggle('gsa-na', !!why);
    eyeBtn.title = 'Keep screen awake: ' + (awake ? 'on' : 'off') + (why ? ' (' + why + ')' : '');
    eyeBtn.setAttribute('aria-label', eyeBtn.title);
    eyeBtn.setAttribute('aria-pressed', String(awake));
  }

  eyeBtn.onclick = function () {
    if (wakeBlocked()) { renderEye(); return; }
    wakeWanted = !wakeWanted;
    wakeErr = '';
    try { localStorage.setItem(WAKE_KEY, wakeWanted ? '1' : '0'); } catch (e) { /* ignore */ }
    if (wakeWanted) acquireWake(); else releaseWake();
    renderEye();
  };

  /* ---- spoken alerts (bell) --------------------------------------------- */
  const VOICE_KEY = 'gsa-voice';
  const canSpeak = 'speechSynthesis' in window;
  let voiceOn = false;
  try { voiceOn = localStorage.getItem(VOICE_KEY) === '1'; } catch (e) { /* ignore */ }

  function say(text) {
    if (!canSpeak) return;
    const u = new SpeechSynthesisUtterance(text);
    u.volume = Math.min(1, VOLUME * 2.5);
    speechSynthesis.speak(u);
  }

  function hush() { if (canSpeak) speechSynthesis.cancel(); }

  /* "Disk Used, 95 percent" */
  function spoken(f) {
    const v = String(f.value).replace(/%/g, ' percent').replace(/(\d)\s?ms\b/g, '$1 milliseconds');
    return f.title + ', ' + v;
  }

  /* after the chime, once per new red alert (never for repeats) */
  function speakAlerts(items) {
    if (!voiceOn || !canSpeak) return;
    later(function () {
      if (!voiceOn || muted) return;
      const still = items.filter(function (f) { return held.has(f.key) && !acked.has(f.key); });
      if (!still.length) return;
      if (still.length === 1) { say(spoken(still[0])); return; }
      const names = still.slice(0, 3).map(spoken).join('. ');
      say(still.length + ' new alerts: ' + names + (still.length > 3 ? '. And ' + (still.length - 3) + ' more.' : '.'));
    }, 1700);
  }

  function renderVoice() {
    voiceBtn.innerHTML = voiceOn ? ICON_VOICE_ON : ICON_VOICE_OFF;
    voiceBtn.classList.toggle('gsa-on', voiceOn);
    voiceBtn.classList.toggle('gsa-off', !voiceOn);
    voiceBtn.title = canSpeak ? 'Spoken alerts: ' + (voiceOn ? 'on' : 'off') : 'Spoken alerts: not supported by this browser';
    voiceBtn.setAttribute('aria-label', voiceBtn.title);
    voiceBtn.setAttribute('aria-pressed', String(voiceOn));
  }

  voiceBtn.onclick = function () {
    if (!canSpeak) return;
    voiceOn = !voiceOn;
    try { localStorage.setItem(VOICE_KEY, voiceOn ? '1' : '0'); } catch (e) { /* ignore */ }
    hush();
    if (voiceOn && !muted) say('Spoken alerts on');
    renderVoice();
  };

  hud.addEventListener('click', askNotify, true);

  ackBtn.onclick = function () {
    lastFiring.forEach(function (f) { acked.add(f.key); closeNote(f.key); });
    if (dogActive) dogAcked = true;
    stopTone();
    hush();
    refresh(false);
  };

  muteBtn.onclick = function () {
    muted = !muted;
    if (muted) { stopTone(); hush(); } else audioOk();
    renderMute();
  };

  /* "since 14:02 · 12m" */
  function sinceText(key, map) { return ageText((map || since).get(key)); }

  function ageText(t) {
    if (!t) return '';
    const s = Math.max(0, Math.round((Date.now() - t) / 1000));
    const age = s < 60 ? s + 's' : s < 3600 ? Math.floor(s / 60) + 'm'
              : Math.floor(s / 3600) + 'h ' + Math.floor((s % 3600) / 60) + 'm';
    return ' · since ' + new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + ' · ' + age;
  }

  /* oldest alert first; alerts that started together keep on-screen order */
  function byAgeIn(list, map) {
    return list.map(function (f, i) { return { f: f, i: i }; }).sort(function (a, b) {
      return ((map.get(a.f.key) || 0) - (map.get(b.f.key) || 0)) || (a.i - b.i);
    }).map(function (x) { return x.f; });
  }
  function byAge(list) { return byAgeIn(list, since); }

  function updateUI() {
    const n = lastFiring.length;

    const w = lastWarn.length;
    hud.classList.toggle('gsa-red', n > 0);
    hud.classList.toggle('gsa-amber', n === 0 && amberOn());
    hud.classList.toggle('gsa-sweep', sweeping);

    if (sweeping) {
      sub.textContent = 'Sweeping · ' + lastFound;
    } else if (n === 0 && dogActive) {
      sub.textContent = 'Watchdog' + (dogAcked ? ' · ack’d' : '');
    } else if (n === 0 && w > 0) {
      sub.textContent = w + ' warn of ' + lastFound;
    } else if (n === 0) {
      sub.textContent = lastFound ? 'All ' + lastFound + ' nominal' : 'Searching…';
    } else if (unackedCount === 0) {
      sub.textContent = n + ' red · ack’d';
    } else {
      sub.textContent = n + ' red of ' + lastFound;
    }
    sub.title = lastFound + ' panels watched';

    const live = unackedCount > 0 || (!!dogActive && !dogAcked);
    ackBtn.disabled = !live;
    ackBtn.classList.toggle('gsa-live', live);
    ackBtn.title = live ? 'Acknowledge — stop the alert tone' : 'Nothing to acknowledge';
    ackBtn.setAttribute('aria-label', ackBtn.title);

    /* ---- hover detail card ---- */
    const ackN = n - unackedCount;
    popTitle.textContent = n ? '▲ ' + n + ' alert' + (n === 1 ? '' : 's')
      : dogActive ? '◆ Watchdog'
      : w ? '◆ ' + w + ' warning' + (w === 1 ? '' : 's') : 'All systems nominal';
    popCount.textContent = ackN ? ackN + ' ack’d' : '';
    popMeta.textContent = (sweeping ? 'Sweeping dashboard · ' : '') + 'Watching ' + lastFound +
      ' panel' + (lastFound === 1 ? '' : 's') +
      (lastScanAt ? ' · last scan ' + lastScanAt.toLocaleTimeString() : '') + (muted ? ' · muted' : '') +
      ' · JARVIS engine v' + VERSION;

    popItems.textContent = '';
    if (dogActive) {
      const row = document.createElement('div');
      row.className = 'gsa-item gsa-warn gsa-dog' + (dogAcked ? ' gsa-acked' : '');
      const ico = document.createElement('i');
      ico.textContent = dogAcked ? '✓' : '◆';
      const name = document.createElement('span');
      name.textContent = 'WATCHDOG · ' + dogActive;
      const val = document.createElement('b');
      const state = document.createElement('small');
      state.textContent = (dogAcked ? 'Acknowledged' : 'Firing') + ageText(dogSince);
      row.append(ico, name, val, state);
      popItems.appendChild(row);
    }
    if (n === 0) {
      const ok = document.createElement('div');
      ok.className = 'gsa-ok';
      ok.textContent = lastFound ? '✓ No red panels' : 'No Grafana panels found yet…';
      popItems.appendChild(ok);
    }
    byAge(lastFiring).forEach(function (f) {
      const isAck = acked.has(f.key);
      const row = document.createElement('div');
      row.className = 'gsa-item' + (isAck ? ' gsa-acked' : '');
      row.title = 'Jump to panel';
      const ico = document.createElement('i');
      ico.textContent = isAck ? '✓' : '▲';
      const name = document.createElement('span');
      name.textContent = f.title;
      const val = document.createElement('b');
      val.textContent = f.value;
      const state = document.createElement('small');
      state.textContent = (isAck ? 'Acknowledged' : 'Firing') + sinceText(f.key);
      row.append(ico, name, val, state);
      row.onclick = function () { jumpTo(f.el); };
      popItems.appendChild(row);
    });
    byAgeIn(lastWarn, warnSince).forEach(function (f) {
      const row = document.createElement('div');
      row.className = 'gsa-item gsa-warn';
      row.title = 'Jump to panel';
      const ico = document.createElement('i');
      ico.textContent = '◆';
      const name = document.createElement('span');
      name.textContent = f.title;
      const val = document.createElement('b');
      val.textContent = f.value;
      const state = document.createElement('small');
      state.textContent = 'Warning' + sinceText(f.key, warnSince);
      row.append(ico, name, val, state);
      row.onclick = function () { jumpTo(f.el); };
      popItems.appendChild(row);
    });
  }

  /* ---- restore saved position ---- */
  try {
    const saved = JSON.parse(localStorage.getItem(POS_KEY) || 'null');
    if (saved) placeAt(saved.x, saved.y);
  } catch (e) { /* ignore */ }

  /* =========================================================================
   * DIAGNOSTIC OVERLAY  (Shift+click the reactor ring)
   * Labels every visible panel with what the scanner sees: RED/ok, the
   * background colour and the colour of the biggest text. Photograph it
   * if a red tile is ever missed.
   * ======================================================================= */
  let debugOn = false;
  let debugLayer = null;

  function colorsIn(v) {
    return colourTokens(String(v)).slice(0, 2).join(' ');
  }

  function renderDebug() {
    if (!debugLayer) {
      debugLayer = document.createElement('div');
      debugLayer.className = 'gsa-dbg';
      document.body.appendChild(debugLayer);
    }
    debugLayer.textContent = '';
    findPanels().forEach(function (p) {
      const rect = p.getBoundingClientRect();
      if (rect.bottom < 0 || rect.top > window.innerHeight || rect.width < 40) return;
      const r = readPanel(p);
      const root = p.querySelector(CONTENT_SEL) || p;
      let bg = '', fg = '', big = 0, n = 0;
      for (const el of root.querySelectorAll('*')) {
        if (++n > MAX_ELS_PER_PANEL) break;
        if (el instanceof SVGElement || el.tagName === 'CANVAS') continue;
        const cs = getComputedStyle(el);
        if (!bg && cs.backgroundImage !== 'none') bg = colorsIn(cs.backgroundImage);
        else if (!bg && cs.backgroundColor !== 'rgba(0, 0, 0, 0)') bg = colorsIn(cs.backgroundColor);
        const own = ownText(el);
        const size = parseFloat(cs.fontSize) || 0;
        if (own && size > big) { big = size; fg = colorsIn(cs.color) + ' "' + own.slice(0, 12) + '"'; }
      }
      const tag = document.createElement('div');
      if (r.red) tag.className = 'gsa-dred';
      tag.textContent = (r.red ? 'RED ' + r.value : 'ok') + '  ' + (panelTitle(p) || '(untitled)').slice(0, 24) +
        '\nbg ' + (bg || '-') + '\nfg ' + (fg || '-');
      tag.style.left = Math.max(0, rect.left + 3) + 'px';
      tag.style.top = Math.max(0, rect.top + 3) + 'px';
      tag.style.maxWidth = Math.max(120, rect.width - 6) + 'px';
      debugLayer.appendChild(tag);
    });
  }

  function toggleDebug() {
    debugOn = !debugOn;
    if (debugOn) renderDebug();
    else if (debugLayer) { debugLayer.remove(); debugLayer = null; }
  }

  /* ---- full stop (used when the bookmark is clicked again) --------------- */
  function stopAll() {
    stopped = true;
    timers.forEach(function (t) { clearTimeout(t); clearInterval(t); });
    stopTone();
    stopGlow();
    closeNotes();
    hush();
    releaseWake();
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('resize', onResize);
    [hud, glow, style, debugLayer].forEach(function (el) { if (el) el.remove(); });
    try { ctx.close(); } catch (e) { /* ignore */ }
    if (window.__gsa === self) window.__gsa = null;
  }

  /* ---- boot -------------------------------------------------------------- */
  ctx = new (window.AudioContext || window.webkitAudioContext)();
  renderMute();
  renderEye();
  renderVoice();
  acquireWake();
  updateUI();
  bootChime();
  every(check, CHECK_EVERY_MS);
  later(check, FIRST_CHECK_MS);
  if (SWEEP_ON_LOAD) later(sweep, 1500);
  if (SWEEP_EVERY_MS > 0) every(sweep, SWEEP_EVERY_MS);
})();
