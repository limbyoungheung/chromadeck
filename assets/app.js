/* ChromaDeck — client-side palette generator, gradient builder, palette gallery.
 * 100% local: no network requests, no analytics, no cookies. localStorage only. */
(function () {
  'use strict';

  var DATA = window.CHROMADECK_DATA || { palettes: [], gradientPresets: [], harmonyModes: [] };
  var THEME_KEY = 'chromadeck-theme';
  var FAV_KEY = 'chromadeck.favorites.v1';

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  /* ------------------------------------------------------------------ *
   *  Color utilities
   * ------------------------------------------------------------------ */
  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
  function rand(lo, hi) { return lo + Math.random() * (hi - lo); }
  function mod360(h) { return ((h % 360) + 360) % 360; }

  function parseHex(input) {
    if (typeof input !== 'string') return null;
    var s = input.trim().replace(/^#/, '');
    if (/^[0-9a-fA-F]{3}$/.test(s)) {
      s = s[0] + s[0] + s[1] + s[1] + s[2] + s[2];
    }
    if (!/^[0-9a-fA-F]{6}$/.test(s)) return null;
    return '#' + s.toUpperCase();
  }
  function hexToRgb(hex) {
    var h = parseHex(hex) || '#000000';
    return {
      r: parseInt(h.slice(1, 3), 16),
      g: parseInt(h.slice(3, 5), 16),
      b: parseInt(h.slice(5, 7), 16)
    };
  }
  function rgbToHex(r, g, b) {
    function c(v) { var n = Math.round(clamp(v, 0, 255)); return (n < 16 ? '0' : '') + n.toString(16).toUpperCase(); }
    return '#' + c(r) + c(g) + c(b);
  }
  function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    var max = Math.max(r, g, b), min = Math.min(r, g, b);
    var h = 0, s = 0, l = (max + min) / 2;
    var d = max - min;
    if (d !== 0) {
      s = d / (1 - Math.abs(2 * l - 1));
      if (max === r) h = ((g - b) / d) % 6;
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h *= 60;
      if (h < 0) h += 360;
    }
    return { h: h, s: s * 100, l: l * 100 };
  }
  function hslToRgb(h, s, l) {
    h = mod360(h); s = clamp(s, 0, 100) / 100; l = clamp(l, 0, 100) / 100;
    var c = (1 - Math.abs(2 * l - 1)) * s;
    var x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    var m = l - c / 2;
    var r, g, b;
    if (h < 60) { r = c; g = x; b = 0; }
    else if (h < 120) { r = x; g = c; b = 0; }
    else if (h < 180) { r = 0; g = c; b = x; }
    else if (h < 240) { r = 0; g = x; b = c; }
    else if (h < 300) { r = x; g = 0; b = c; }
    else { r = c; g = 0; b = x; }
    return { r: (r + m) * 255, g: (g + m) * 255, b: (b + m) * 255 };
  }
  function hslToHex(h, s, l) {
    var c = hslToRgb(h, s, l);
    return rgbToHex(c.r, c.g, c.b);
  }
  function hexLabel(hex) { return (parseHex(hex) || '#000000').toUpperCase(); }
  function fmtRgb(hex) {
    var c = hexToRgb(hex);
    return 'rgb(' + c.r + ', ' + c.g + ', ' + c.b + ')';
  }
  function fmtHsl(hex) {
    var c = hexToRgb(hex);
    var h = rgbToHsl(c.r, c.g, c.b);
    return 'hsl(' + Math.round(h.h) + ', ' + Math.round(h.s) + '%, ' + Math.round(h.l) + '%)';
  }
  function srgbToLinear(v) {
    v /= 255;
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  }
  function linearToSrgb(v) {
    v = clamp(v, 0, 1);
    v = v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
    return Math.round(clamp(v, 0, 1) * 255);
  }
  function luminance(hex) {
    var c = hexToRgb(hex);
    return 0.2126 * srgbToLinear(c.r) + 0.7152 * srgbToLinear(c.g) + 0.0722 * srgbToLinear(c.b);
  }
  function contrastRatio(a, b) {
    var la = luminance(a), lb = luminance(b);
    var hi = Math.max(la, lb), lo = Math.min(la, lb);
    return (hi + 0.05) / (lo + 0.05);
  }
  function mixHex(a, b, t) {
    var ca = hexToRgb(a), cb = hexToRgb(b);
    return rgbToHex(ca.r + (cb.r - ca.r) * t, ca.g + (cb.g - ca.g) * t, ca.b + (cb.b - ca.b) * t);
  }
  function readableOn(hex) {
    return luminance(hex) > 0.45 ? '#101318' : '#FFFFFF';
  }

  /* Color vision deficiency simulation (Viénot / Brettel style matrices in linear RGB) */
  var CVD_MATRICES = {
    protanopia: [[0.567, 0.433, 0], [0.558, 0.442, 0], [0, 0.242, 0.758]],
    deuteranopia: [[0.625, 0.375, 0], [0.700, 0.300, 0], [0, 0.300, 0.700]],
    tritanopia: [[0.950, 0.050, 0], [0, 0.433, 0.567], [0, 0.475, 0.525]]
  };
  function cvdSimulate(hex, type) {
    if (type === 'normal' || !type) return hexLabel(hex);
    var c = hexToRgb(hex);
    var r = srgbToLinear(c.r), g = srgbToLinear(c.g), b = srgbToLinear(c.b);
    var rr, gg, bb;
    if (type === 'achromatopsia') {
      var y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      rr = y; gg = y; bb = y;
    } else {
      var m = CVD_MATRICES[type];
      if (!m) return hexLabel(hex);
      rr = m[0][0] * r + m[0][1] * g + m[0][2] * b;
      gg = m[1][0] * r + m[1][1] * g + m[1][2] * b;
      bb = m[2][0] * r + m[2][1] * g + m[2][2] * b;
    }
    return rgbToHex(linearToSrgb(rr), linearToSrgb(gg), linearToSrgb(bb));
  }

  /* ------------------------------------------------------------------ *
   *  Shared UI helpers (toast, clipboard, download, theme)
   * ------------------------------------------------------------------ */
  var toastTimer = null;
  function toast(msg) {
    var el = $('#toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('show'); }, 1900);
  }
  function fallbackCopy(text) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-1000px';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      return true;
    } catch (e) { return false; }
  }
  function copyText(text, okMsg) {
    var msg = okMsg || ('Copied ' + text);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { toast(msg); }, function () {
        if (fallbackCopy(text)) toast(msg); else toast('Copy failed — select and copy manually');
      });
    } else if (fallbackCopy(text)) {
      toast(msg);
    } else {
      toast('Copy failed — select and copy manually');
    }
  }
  function triggerDownload(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 5000);
  }

  function initTheme() {
    var btn = $('#themeToggle');
    var root = document.documentElement;
    function paint() {
      var t = root.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
      if (btn) {
        btn.textContent = t === 'dark' ? '☀️' : '🌙';
        btn.setAttribute('aria-label', t === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');
        btn.setAttribute('title', t === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');
      }
    }
    paint();
    if (btn) {
      btn.addEventListener('click', function () {
        var next = root.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
        root.setAttribute('data-theme', next);
        try { localStorage.setItem(THEME_KEY, next); } catch (e) {}
        paint();
      });
    }
  }

  /* ------------------------------------------------------------------ *
   *  1. Palette generator
   * ------------------------------------------------------------------ */
  var COPY_SVG = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>';
  function lockSvg(locked) {
    return '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/>' +
      (locked ? '<path d="M8 11V7a4 4 0 0 1 8 0v4"/>' : '<path d="M8 11V7a4 4 0 0 1 7.5-2"/>') + '</svg>';
  }

  function makeHarmony(mode, base) {
    var hs = [];
    var i;
    function vary(c, hj, sj, lj) {
      return {
        h: mod360(c.h + rand(-hj, hj)),
        s: clamp(c.s + rand(-sj, sj), 18, 96),
        l: clamp(c.l + rand(-lj, lj), 14, 90)
      };
    }
    if (mode === 'analogous') {
      var offs = [-40, -20, 0, 20, 40];
      var ls = [40, 54, 66, 46, 60];
      for (i = 0; i < 5; i++) {
        hs.push(vary({ h: base.h + offs[i], s: base.s, l: ls[i] }, 4, 8, 5));
      }
    } else if (mode === 'complementary') {
      var comp = base.h + 180;
      var spec = [
        { h: base.h, s: base.s, l: base.l - 16 },
        { h: base.h, s: base.s + 6, l: base.l + 4 },
        { h: base.h, s: base.s - 18, l: base.l + 20 },
        { h: comp, s: base.s + 6, l: base.l },
        { h: comp, s: base.s - 6, l: base.l + 18 }
      ];
      for (i = 0; i < 5; i++) hs.push(vary(spec[i], 4, 6, 5));
    } else if (mode === 'triadic') {
      var t3 = [base.h, base.h + 120, base.h + 240];
      var tspec = [
        { h: t3[0], s: base.s, l: base.l - 6 },
        { h: t3[1], s: base.s + 4, l: base.l + 4 },
        { h: t3[2], s: base.s + 2, l: base.l },
        { h: t3[0], s: base.s - 14, l: base.l + 24 },
        { h: t3[1], s: base.s - 20, l: base.l + 20 }
      ];
      for (i = 0; i < 5; i++) hs.push(vary(tspec[i], 4, 6, 5));
    } else if (mode === 'split-complementary') {
      var a1 = base.h + 150, a2 = base.h + 210;
      var sspec = [
        { h: base.h, s: base.s, l: base.l - 6 },
        { h: a1, s: base.s + 2, l: base.l + 2 },
        { h: a2, s: base.s + 2, l: base.l + 8 },
        { h: base.h, s: base.s - 16, l: base.l + 24 },
        { h: a2, s: base.s - 16, l: base.l + 22 }
      ];
      for (i = 0; i < 5; i++) hs.push(vary(sspec[i], 4, 6, 5));
    } else if (mode === 'monochrome') {
      var lv = [24, 38, 52, 68, 86];
      for (i = 0; i < 5; i++) {
        hs.push(vary({ h: base.h, s: base.s, l: lv[i] }, 3, 8, 4));
      }
    } else {
      for (i = 0; i < 5; i++) {
        hs.push({ h: Math.random() * 360, s: rand(46, 88), l: rand(34, 74) });
      }
    }
    return hs.map(function (c) { return hslToHex(c.h, clamp(c.s, 10, 96), clamp(c.l, 10, 92)); });
  }

  function generateColors(mode, prev, locked) {
    var base = null;
    var i;
    for (i = 0; i < 5; i++) {
      if (locked[i] && prev && prev[i]) {
        var c = hexToRgb(prev[i]);
        base = rgbToHsl(c.r, c.g, c.b);
        break;
      }
    }
    if (!base) base = { h: Math.random() * 360, s: rand(62, 84), l: rand(46, 58) };
    var fresh = makeHarmony(mode, base);
    return fresh.map(function (hex, idx) {
      return (locked[idx] && prev && prev[idx]) ? hexLabel(prev[idx]) : hex;
    });
  }

  function initGenerator() {
    var strip = $('#paletteStrip');
    if (!strip) return;

    var state = {
      colors: ['#000000', '#000000', '#000000', '#000000', '#000000'],
      locked: [false, false, false, false, false],
      mode: 'random',
      cvd: 'normal'
    };
    var modeSelect = $('#harmonyMode');
    var modeHint = $('#modeHint');
    var cvdNote = $('#cvdNote');
    var matrix = $('#contrastMatrix');

    function modeInfo(mode) {
      for (var i = 0; i < DATA.harmonyModes.length; i++) {
        if (DATA.harmonyModes[i][0] === mode) return DATA.harmonyModes[i];
      }
      return DATA.harmonyModes[0] || ['random', 'Random', ''];
    }

    function writeHash() {
      var p = state.colors.map(function (c) { return c.slice(1).toUpperCase(); }).join('-');
      var hash = '#p=' + p + '&m=' + encodeURIComponent(state.mode);
      try { history.replaceState(null, '', hash); } catch (e) { /* no-op on file:// */ }
    }

    function parseHash(hash) {
      var clean = (hash || '').replace(/^#/, '');
      if (!clean) return null;
      var params = new URLSearchParams(clean);
      var p = params.get('p');
      if (!p) return null;
      var parts = p.split('-').map(function (s) { return parseHex(s); });
      if (parts.length !== 5 || parts.some(function (x) { return !x; })) return null;
      var m = params.get('m');
      var validMode = null;
      for (var i = 0; i < DATA.harmonyModes.length; i++) {
        if (DATA.harmonyModes[i][0] === m) validMode = m;
      }
      return { colors: parts, mode: validMode };
    }

    function renderPalette() {
      strip.innerHTML = state.colors.map(function (hex, i) {
        var disp = cvdSimulate(hex, state.cvd);
        var isLocked = state.locked[i];
        var sim = state.cvd !== 'normal';
        return '<article class="swatch' + (isLocked ? ' locked' : '') + (sim ? ' sim' : '') + '" role="listitem" data-index="' + i + '" data-hex="' + hexLabel(hex) + '" data-display="' + disp + '" style="--sw:' + hex + ';--sw-display:' + disp + ';--sw-fg:' + readableOn(disp) + '">' +
          '<div class="swatch-color">' +
            '<span class="swatch-num">0' + (i + 1) + '</span>' +
            '<button type="button" class="lock-btn" data-action="lock" data-index="' + i + '" aria-pressed="' + isLocked + '" aria-label="' + (isLocked ? 'Unlock' : 'Lock') + ' color ' + (i + 1) + ' ' + hexLabel(hex) + '" title="' + (isLocked ? 'Unlock' : 'Lock') + ' this color">' + lockSvg(isLocked) + '</button>' +
          '</div>' +
          '<div class="swatch-body">' +
            '<button type="button" class="hex-btn" data-action="copy" data-format="hex" data-index="' + i + '" title="Copy HEX" aria-label="Copy HEX ' + hexLabel(hex) + '"><span class="hex-val">' + hexLabel(hex) + '</span><span class="copy-ico" aria-hidden="true">' + COPY_SVG + '</span></button>' +
            '<button type="button" class="code-line" data-action="copy" data-format="rgb" data-index="' + i + '" title="Copy RGB" aria-label="Copy RGB ' + fmtRgb(hex) + '">' + fmtRgb(hex) + '</button>' +
            '<button type="button" class="code-line" data-action="copy" data-format="hsl" data-index="' + i + '" title="Copy HSL" aria-label="Copy HSL ' + fmtHsl(hex) + '">' + fmtHsl(hex) + '</button>' +
          '</div>' +
        '</article>';
      }).join('');
      if (cvdNote) cvdNote.hidden = state.cvd === 'normal';
      var card = strip.closest('.app-card');
      if (card) card.classList.toggle('cvd-on', state.cvd !== 'normal');
    }

    function levelFor(ratio) {
      if (ratio >= 7) return { cls: 'aaa', label: 'AAA' };
      if (ratio >= 4.5) return { cls: 'aa', label: 'AA' };
      if (ratio >= 3) return { cls: 'large', label: 'AA Large' };
      return { cls: 'fail', label: 'Fail' };
    }

    function renderMatrix() {
      if (!matrix) return;
      var html = '<caption class="sr-only">WCAG contrast ratios for the current five colors, rows over columns</caption><thead><tr><th scope="col"><span class="sr-only">Foreground</span><span class="th-corner">FG ↓ / BG →</span></th>';
      state.colors.forEach(function (hex, i) {
        html += '<th scope="col"><span class="dot" style="background:' + hex + '"></span><span class="col-num">' + (i + 1) + '</span><span class="sr-only">Color ' + (i + 1) + ' ' + hexLabel(hex) + '</span></th>';
      });
      html += '</tr></thead><tbody>';
      state.colors.forEach(function (rowHex, r) {
        html += '<tr><th scope="row"><span class="dot" style="background:' + rowHex + '"></span><span class="row-num">' + (r + 1) + '</span><span class="row-hex">' + hexLabel(rowHex) + '</span></th>';
        state.colors.forEach(function (colHex, c) {
          var ratio = contrastRatio(rowHex, colHex);
          var lv = levelFor(ratio);
          var txt = ratio.toFixed(2);
          html += '<td><button type="button" class="c-cell lvl-' + lv.cls + '" data-action="copy-contrast" data-row="' + r + '" data-col="' + c + '" data-ratio="' + txt + '" data-level="' + lv.cls + '" title="Click to copy this contrast pair" aria-label="Color ' + (r + 1) + ' ' + hexLabel(rowHex) + ' on color ' + (c + 1) + ' ' + hexLabel(colHex) + ': ' + txt + ' to 1, ' + lv.label + '">' +
            '<span class="ratio">' + txt + '</span><span class="lvl-tag">' + lv.label + '</span></button></td>';
        });
        html += '</tr>';
      });
      html += '</tbody>';
      matrix.innerHTML = html;
    }

    function syncControls() {
      if (modeSelect) modeSelect.value = state.mode;
      var info = modeInfo(state.mode);
      if (modeHint) modeHint.textContent = info[2] || '';
      $$('#cvdSeg [data-cvd]').forEach(function (b) {
        b.setAttribute('aria-checked', b.getAttribute('data-cvd') === state.cvd ? 'true' : 'false');
      });
    }

    function renderAll() {
      syncControls();
      renderPalette();
      renderMatrix();
    }

    function regenerate(announce) {
      state.colors = generateColors(state.mode, state.colors, state.locked);
      writeHash();
      renderAll();
      if (announce) toast('New palette generated');
    }

    function applyFromHash(hash, silent) {
      var parsed = parseHash(hash);
      if (!parsed) return false;
      state.colors = parsed.colors;
      if (parsed.mode) state.mode = parsed.mode;
      state.locked = [false, false, false, false, false];
      renderAll();
      if (!silent) toast('Palette loaded from link');
      return true;
    }

    function exportCssText() {
      var lines = [':root {'];
      state.colors.forEach(function (hex, i) {
        var c = hexToRgb(hex);
        lines.push('  --cd-color-' + (i + 1) + ': ' + hexLabel(hex) + ';');
        lines.push('  --cd-color-' + (i + 1) + '-rgb: ' + c.r + ', ' + c.g + ', ' + c.b + ';');
      });
      lines.push('}');
      return lines.join('\n') + '\n';
    }
    function exportJsonText() {
      var payload = {
        generator: 'ChromaDeck',
        version: 1,
        harmony: state.mode,
        exportedAt: new Date().toISOString(),
        colors: state.colors.map(function (hex, i) {
          var c = hexToRgb(hex);
          var h = rgbToHsl(c.r, c.g, c.b);
          return {
            index: i + 1,
            hex: hexLabel(hex),
            rgb: [c.r, c.g, c.b],
            hsl: [Math.round(h.h), Math.round(h.s), Math.round(h.l)]
          };
        })
      };
      return JSON.stringify(payload, null, 2) + '\n';
    }

    /* ---- events ---- */
    var btnGen = $('#btnGenerate');
    if (btnGen) btnGen.addEventListener('click', function () { regenerate(true); });

    if (modeSelect) {
      modeSelect.addEventListener('change', function () {
        state.mode = modeSelect.value;
        regenerate(true);
      });
    }

    strip.addEventListener('click', function (ev) {
      var btn = ev.target.closest('[data-action]');
      if (!btn) return;
      var idx = parseInt(btn.getAttribute('data-index'), 10);
      var action = btn.getAttribute('data-action');
      if (action === 'lock') {
        state.locked[idx] = !state.locked[idx];
        renderPalette();
        toast((state.locked[idx] ? 'Locked ' : 'Unlocked ') + hexLabel(state.colors[idx]));
      } else if (action === 'copy') {
        var fmt = btn.getAttribute('data-format');
        var hex = state.colors[idx];
        var text = fmt === 'rgb' ? fmtRgb(hex) : fmt === 'hsl' ? fmtHsl(hex) : hexLabel(hex);
        copyText(text, 'Copied ' + text);
      }
    });

    $$('#cvdSeg [data-cvd]').forEach(function (b) {
      b.addEventListener('click', function () {
        state.cvd = b.getAttribute('data-cvd');
        syncControls();
        renderPalette();
      });
    });

    if (matrix) {
      matrix.addEventListener('click', function (ev) {
        var cell = ev.target.closest('[data-action="copy-contrast"]');
        if (!cell) return;
        var r = parseInt(cell.getAttribute('data-row'), 10);
        var c = parseInt(cell.getAttribute('data-col'), 10);
        var ratio = cell.getAttribute('data-ratio');
        var lv = cell.querySelector('.lvl-tag').textContent;
        var text = hexLabel(state.colors[r]) + ' on ' + hexLabel(state.colors[c]) + ' — ' + ratio + ':1 (' + lv + ')';
        copyText(text, 'Copied contrast pair: ' + ratio + ':1 (' + lv + ')');
      });
    }

    var btnShare = $('#btnShare');
    if (btnShare) {
      btnShare.addEventListener('click', function () {
        writeHash();
        copyText(location.href, 'Share link copied');
      });
    }
    var btnCss = $('#btnExportCss');
    if (btnCss) {
      btnCss.addEventListener('click', function () {
        triggerDownload(new Blob([exportCssText()], { type: 'text/css;charset=utf-8' }), 'chromadeck-palette.css');
        toast('Exported chromadeck-palette.css');
      });
    }
    var btnJson = $('#btnExportJson');
    if (btnJson) {
      btnJson.addEventListener('click', function () {
        triggerDownload(new Blob([exportJsonText()], { type: 'application/json;charset=utf-8' }), 'chromadeck-palette.json');
        toast('Exported chromadeck-palette.json');
      });
    }

    document.addEventListener('keydown', function (ev) {
      if (ev.code !== 'Space' && ev.key !== ' ') return;
      if (ev.repeat || ev.ctrlKey || ev.metaKey || ev.altKey) return;
      var t = ev.target;
      if (t && t.closest && t.closest('input, textarea, select, button, a, [contenteditable="true"]')) return;
      ev.preventDefault();
      regenerate(true);
    });

    window.addEventListener('hashchange', function () {
      applyFromHash(location.hash, false);
    });

    /* ---- boot ---- */
    var fromHash = parseHash(location.hash);
    if (fromHash) {
      state.colors = fromHash.colors;
      if (fromHash.mode) state.mode = fromHash.mode;
    } else {
      state.colors = generateColors(state.mode, null, state.locked);
    }
    writeHash();
    renderAll();
  }

  /* ------------------------------------------------------------------ *
   *  2. CSS gradient builder
   * ------------------------------------------------------------------ */
  function initGradient() {
    var preview = $('#gradPreview');
    if (!preview) return;

    var codeEl = $('#gradCode');
    var typeSeg = $('#gradTypeSeg');
    var angleRange = $('#gradAngle');
    var angleVal = $('#gradAngleVal');
    var angleField = $('#angleField');
    var stopList = $('#stopList');
    var stopCount = $('#stopCount');
    var btnAdd = $('#btnAddStop');
    var btnCopy = $('#btnCopyCss');
    var btnPng = $('#btnDownloadPng');
    var btnRandom = $('#btnRandomGrad');
    var presetsWrap = $('#presetGrid');

    var gstate = {
      type: 'linear',
      angle: 135,
      stops: [
        { color: '#0F2027', pos: 0 },
        { color: '#2C5364', pos: 55 },
        { color: '#00F5D4', pos: 100 }
      ]
    };
    var MAX_STOPS = 8;

    function sortedStops() {
      return gstate.stops.slice().sort(function (a, b) { return a.pos - b.pos; });
    }
    function stopsCss() {
      return sortedStops().map(function (s) {
        return hexLabel(s.color) + ' ' + Math.round(s.pos) + '%';
      }).join(', ');
    }
    function gradientCss() {
      var s = stopsCss();
      if (gstate.type === 'radial') return 'radial-gradient(circle at 50% 50%, ' + s + ')';
      if (gstate.type === 'conic') return 'conic-gradient(from ' + Math.round(gstate.angle) + 'deg at 50% 50%, ' + s + ')';
      return 'linear-gradient(' + Math.round(gstate.angle) + 'deg, ' + s + ')';
    }
    function codeText() { return 'background: ' + gradientCss() + ';'; }

    function applyGradient() {
      var css = gradientCss();
      preview.style.background = css;
      if (codeEl) codeEl.textContent = 'background: ' + css + ';';
      if (angleVal) angleVal.textContent = Math.round(gstate.angle) + '°';
      if (angleRange && document.activeElement !== angleRange) angleRange.value = String(Math.round(gstate.angle));
      var radial = gstate.type === 'radial';
      if (angleRange) angleRange.disabled = radial;
      if (angleField) angleField.classList.toggle('is-disabled', radial);
      if (stopCount) stopCount.textContent = gstate.stops.length + ' stops';
      if (btnAdd) btnAdd.disabled = gstate.stops.length >= MAX_STOPS;
      if (typeSeg) {
        $$('[data-type]', typeSeg).forEach(function (b) {
          b.setAttribute('aria-checked', b.getAttribute('data-type') === gstate.type ? 'true' : 'false');
        });
      }
      $$('.stop-remove', stopList).forEach(function (b) {
        b.disabled = gstate.stops.length <= 2;
      });
    }

    function renderStops() {
      if (!stopList) return;
      stopList.innerHTML = gstate.stops.map(function (s, i) {
        return '<li class="stop-row" data-index="' + i + '">' +
          '<input type="color" class="stop-color" value="' + hexLabel(s.color) + '" aria-label="Stop ' + (i + 1) + ' color" data-field="color" data-index="' + i + '">' +
          '<input type="text" class="stop-hex" value="' + hexLabel(s.color) + '" maxlength="7" spellcheck="false" autocomplete="off" aria-label="Stop ' + (i + 1) + ' hex code" data-field="hex" data-index="' + i + '">' +
          '<input type="range" class="stop-pos" min="0" max="100" step="1" value="' + Math.round(s.pos) + '" aria-label="Stop ' + (i + 1) + ' position" data-field="pos" data-index="' + i + '">' +
          '<span class="stop-pos-val" data-posval="' + i + '">' + Math.round(s.pos) + '%</span>' +
          '<button type="button" class="stop-remove" aria-label="Remove stop ' + (i + 1) + '" title="Remove stop">✕</button>' +
        '</li>';
      }).join('');
      applyGradient();
    }

    if (stopList) {
      stopList.addEventListener('input', function (ev) {
        var el = ev.target;
        var field = el.getAttribute('data-field');
        if (!field) return;
        var i = parseInt(el.getAttribute('data-index'), 10);
        var stop = gstate.stops[i];
        if (!stop) return;
        if (field === 'color') {
          stop.color = hexLabel(el.value);
          var hexInput = stopList.querySelector('.stop-hex[data-index="' + i + '"]');
          if (hexInput) { hexInput.value = stop.color; hexInput.classList.remove('invalid'); }
          applyGradient();
        } else if (field === 'hex') {
          var parsed = parseHex(el.value);
          if (parsed) {
            stop.color = parsed;
            el.classList.remove('invalid');
            var colorInput = stopList.querySelector('.stop-color[data-index="' + i + '"]');
            if (colorInput) colorInput.value = parsed;
            applyGradient();
          } else {
            el.classList.add('invalid');
          }
        } else if (field === 'pos') {
          stop.pos = clamp(parseInt(el.value, 10) || 0, 0, 100);
          var pv = stopList.querySelector('[data-posval="' + i + '"]');
          if (pv) pv.textContent = stop.pos + '%';
          applyGradient();
        }
      });
      stopList.addEventListener('click', function (ev) {
        var btn = ev.target.closest('.stop-remove');
        if (!btn) return;
        if (gstate.stops.length <= 2) { toast('A gradient needs at least two stops'); return; }
        var i = parseInt(btn.closest('.stop-row').getAttribute('data-index'), 10);
        gstate.stops.splice(i, 1);
        renderStops();
        toast('Stop removed');
      });
    }

    if (btnAdd) {
      btnAdd.addEventListener('click', function () {
        if (gstate.stops.length >= MAX_STOPS) { toast('Maximum of ' + MAX_STOPS + ' stops'); return; }
        var ss = sortedStops();
        var bestA = ss[0], bestB = ss[1], bestGap = -1;
        for (var i = 0; i < ss.length - 1; i++) {
          var gap = ss[i + 1].pos - ss[i].pos;
          if (gap > bestGap) { bestGap = gap; bestA = ss[i]; bestB = ss[i + 1]; }
        }
        var midPos = Math.round((bestA.pos + bestB.pos) / 2);
        var midColor = mixHex(bestA.color, bestB.color, 0.5);
        gstate.stops.push({ color: midColor, pos: midPos });
        renderStops();
        toast('Stop added at ' + midPos + '%');
      });
    }

    if (typeSeg) {
      typeSeg.addEventListener('click', function (ev) {
        var btn = ev.target.closest('[data-type]');
        if (!btn) return;
        gstate.type = btn.getAttribute('data-type');
        applyGradient();
      });
    }
    if (angleRange) {
      angleRange.addEventListener('input', function () {
        gstate.angle = parseInt(angleRange.value, 10) || 0;
        applyGradient();
      });
    }

    if (btnCopy) {
      btnCopy.addEventListener('click', function () {
        copyText(codeText(), 'CSS copied to clipboard');
      });
    }

    function buildConicLut(stops) {
      var ss = stops.slice().sort(function (a, b) { return a.pos - b.pos; });
      var N = 3600;
      var lut = new Uint8Array(N * 3);
      var cols = ss.map(function (s) { return { pos: s.pos, rgb: hexToRgb(s.color) }; });
      var k = 0;
      for (var i = 0; i < N; i++) {
        var t = (i + 0.5) / N * 100;
        var c;
        if (t <= cols[0].pos) c = cols[0].rgb;
        else if (t >= cols[cols.length - 1].pos) c = cols[cols.length - 1].rgb;
        else {
          for (k = 0; k < cols.length - 1; k++) {
            if (t >= cols[k].pos && t <= cols[k + 1].pos) {
              var span = cols[k + 1].pos - cols[k].pos;
              var f = span > 0 ? (t - cols[k].pos) / span : 0;
              c = {
                r: cols[k].rgb.r + (cols[k + 1].rgb.r - cols[k].rgb.r) * f,
                g: cols[k].rgb.g + (cols[k + 1].rgb.g - cols[k].rgb.g) * f,
                b: cols[k].rgb.b + (cols[k + 1].rgb.b - cols[k].rgb.b) * f
              };
              break;
            }
          }
          if (!c) c = cols[cols.length - 1].rgb;
        }
        lut[i * 3] = Math.round(c.r);
        lut[i * 3 + 1] = Math.round(c.g);
        lut[i * 3 + 2] = Math.round(c.b);
      }
      return lut;
    }

    function renderGradientCanvas(canvas) {
      var W = canvas.width, H = canvas.height;
      var ctx = canvas.getContext('2d');
      var ss = sortedStops();
      if (gstate.type === 'linear') {
        var rad = gstate.angle * Math.PI / 180;
        var dx = Math.sin(rad), dy = -Math.cos(rad);
        var L = Math.abs(W * dx) + Math.abs(H * dy);
        var cx = W / 2, cy = H / 2;
        var g = ctx.createLinearGradient(cx - dx * L / 2, cy - dy * L / 2, cx + dx * L / 2, cy + dy * L / 2);
        ss.forEach(function (s) { g.addColorStop(clamp(s.pos / 100, 0, 1), hexLabel(s.color)); });
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, W, H);
      } else if (gstate.type === 'radial') {
        var r = Math.hypot(W / 2, H / 2);
        var rg = ctx.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, r);
        ss.forEach(function (s) { rg.addColorStop(clamp(s.pos / 100, 0, 1), hexLabel(s.color)); });
        ctx.fillStyle = rg;
        ctx.fillRect(0, 0, W, H);
      } else {
        var lut = buildConicLut(ss);
        var img = ctx.createImageData(W, H);
        var u32 = new Uint32Array(img.data.buffer);
        var from = mod360(gstate.angle);
        var cx2 = W / 2, cy2 = H / 2;
        var halfW = W / 2, halfH = H / 2;
        var N = 3600;
        var DEG = 180 / Math.PI;
        for (var y = 0; y < H; y++) {
          var dyv = (y + 0.5) - cy2;
          var row = y * W;
          for (var x = 0; x < W; x++) {
            var dxv = (x + 0.5) - cx2;
            var deg = Math.atan2(dxv, -dyv) * DEG;
            if (deg < 0) deg += 360;
            var t = deg - from;
            if (t < 0) t += 360;
            var idx = (t / 360 * N) | 0;
            if (idx >= N) idx = N - 1;
            var o = idx * 3;
            u32[row + x] = (255 << 24) | (lut[o + 2] << 16) | (lut[o + 1] << 8) | lut[o];
          }
        }
        ctx.putImageData(img, 0, 0);
      }
    }

    if (btnPng) {
      btnPng.addEventListener('click', function () {
        if (btnPng.disabled) return;
        var label = btnPng.getAttribute('data-label') || btnPng.textContent;
        btnPng.setAttribute('data-label', label);
        btnPng.disabled = true;
        btnPng.classList.add('busy');
        btnPng.textContent = 'Rendering 3840 × 2160…';
        setTimeout(function () {
          try {
            var canvas = document.createElement('canvas');
            canvas.width = 3840;
            canvas.height = 2160;
            renderGradientCanvas(canvas);
            canvas.toBlob(function (blob) {
              if (blob) {
                triggerDownload(blob, 'chromadeck-gradient-3840x2160.png');
                toast('Downloaded 4K PNG (3840 × 2160)');
              } else {
                toast('Could not render the PNG in this browser');
              }
              btnPng.disabled = false;
              btnPng.classList.remove('busy');
              btnPng.textContent = label;
            }, 'image/png');
          } catch (e) {
            toast('Could not render the PNG in this browser');
            btnPng.disabled = false;
            btnPng.classList.remove('busy');
            btnPng.textContent = label;
          }
        }, 30);
      });
    }

    function loadPreset(preset, announce) {
      gstate.type = preset.type;
      gstate.angle = preset.angle;
      gstate.stops = preset.stops.map(function (p) { return { color: hexLabel(p[0]), pos: p[1] }; });
      if (angleRange) angleRange.value = String(gstate.angle);
      renderStops();
      if (announce) toast('Loaded preset: ' + preset.name);
    }

    function renderPresets() {
      if (!presetsWrap) return;
      presetsWrap.innerHTML = DATA.gradientPresets.map(function (p, i) {
        var css = p.type === 'radial'
          ? 'radial-gradient(circle at 50% 50%, ' + p.stops.map(function (s) { return s[0] + ' ' + s[1] + '%'; }).join(', ') + ')'
          : p.type === 'conic'
            ? 'conic-gradient(from ' + p.angle + 'deg at 50% 50%, ' + p.stops.map(function (s) { return s[0] + ' ' + s[1] + '%'; }).join(', ') + ')'
            : 'linear-gradient(' + p.angle + 'deg, ' + p.stops.map(function (s) { return s[0] + ' ' + s[1] + '%'; }).join(', ') + ')';
        return '<button type="button" class="preset-card" data-preset="' + i + '" aria-label="Load ' + p.name + ' gradient preset">' +
          '<span class="preset-swatch" style="background:' + css + '"></span>' +
          '<span class="preset-meta"><span class="preset-name">' + p.name + '</span><span class="preset-kind">' + p.type + '</span></span>' +
        '</button>';
      }).join('');
    }
    if (presetsWrap) {
      presetsWrap.addEventListener('click', function (ev) {
        var btn = ev.target.closest('[data-preset]');
        if (!btn) return;
        var p = DATA.gradientPresets[parseInt(btn.getAttribute('data-preset'), 10)];
        if (p) loadPreset(p, true);
      });
    }

    if (btnRandom) {
      btnRandom.addEventListener('click', function () {
        var h = Math.random() * 360;
        var cols = [
          hslToHex(h, rand(60, 85), rand(35, 50)),
          hslToHex(h + rand(30, 70), rand(60, 88), rand(48, 62)),
          hslToHex(h + rand(80, 140), rand(55, 85), rand(58, 76))
        ];
        gstate.stops = [{ color: cols[0], pos: 0 }, { color: cols[1], pos: 50 }, { color: cols[2], pos: 100 }];
        gstate.angle = Math.round(rand(0, 360) / 15) * 15 % 360;
        if (angleRange) angleRange.value = String(gstate.angle);
        renderStops();
        toast('Random gradient generated');
      });
    }

    renderPresets();
    loadPreset(DATA.gradientPresets[0], false);
  }

  /* ------------------------------------------------------------------ *
   *  3. Curated palette gallery
   * ------------------------------------------------------------------ */
  function initPalettes() {
    var grid = $('#paletteGrid');
    if (!grid) return;

    var favs = [];
    try {
      var raw = JSON.parse(localStorage.getItem(FAV_KEY) || '[]');
      if (Array.isArray(raw)) favs = raw.filter(function (x) { return typeof x === 'string'; });
    } catch (e) { favs = []; }

    var state = { q: '', filter: 'all' };
    var search = $('#paletteSearch');
    var tabs = $$('#paletteTabs [data-filter]');
    var empty = $('#paletteEmpty');
    var countAll = $('#countAll');
    var countFav = $('#countFav');

    function saveFavs() {
      try { localStorage.setItem(FAV_KEY, JSON.stringify(favs)); } catch (e) {}
    }
    function isFav(slug) { return favs.indexOf(slug) !== -1; }

    function paletteHref(p) {
      var hexes = p.colors.map(function (c) { return c.replace('#', '').toUpperCase(); }).join('-');
      return '../index.html#p=' + hexes + '&m=random';
    }

    function render() {
      var q = state.q.trim().toLowerCase();
      var list = DATA.palettes.filter(function (p) {
        if (state.filter === 'fav' && !isFav(p.slug)) return false;
        if (!q) return true;
        var hay = (p.name + ' ' + p.tags.join(' ') + ' ' + p.colors.join(' ')).toLowerCase();
        return hay.indexOf(q) !== -1;
      });
      if (countAll) countAll.textContent = String(DATA.palettes.length);
      if (countFav) countFav.textContent = String(favs.length);
      tabs.forEach(function (t) {
        t.setAttribute('aria-pressed', t.getAttribute('data-filter') === state.filter ? 'true' : 'false');
      });
      if (!list.length) {
        grid.innerHTML = '';
        if (empty) {
          empty.hidden = false;
          empty.textContent = state.filter === 'fav'
            ? 'No favorites yet — tap the ☆ star on any palette to keep it here.'
            : 'No palettes match “' + state.q.trim() + '”. Try a color name like blue, warm or pastel.';
        }
        return;
      }
      if (empty) empty.hidden = true;
      grid.innerHTML = list.map(function (p) {
        var fav = isFav(p.slug);
        var chips = p.colors.map(function (c) {
          return '<button type="button" class="pc-chip" style="background:' + c + ';color:' + readableOn(c) + '" data-hex="' + hexLabel(c) + '" title="Copy ' + hexLabel(c) + '" aria-label="Copy ' + hexLabel(c) + '"><span>' + hexLabel(c) + '</span></button>';
        }).join('');
        return '<article class="palette-card" data-slug="' + p.slug + '" data-name="' + p.name + '" data-tags="' + p.tags.join(' ') + '">' +
          '<div class="pc-strip">' + chips + '</div>' +
          '<div class="pc-body">' +
            '<div class="pc-info"><h3>' + p.name + '</h3><p class="pc-tags">' + p.tags.map(function (t) { return '#' + t; }).join(' ') + '</p></div>' +
            '<div class="pc-actions">' +
              '<button type="button" class="fav-btn" data-action="fav" data-slug="' + p.slug + '" aria-pressed="' + fav + '" aria-label="' + (fav ? 'Remove ' : 'Add ') + p.name + (fav ? ' from favorites' : ' to favorites') + '" title="Save to favorites">' + (fav ? '★' : '☆') + '</button>' +
              '<a class="btn small primary" href="' + paletteHref(p) + '">Open in generator →</a>' +
            '</div>' +
          '</div>' +
        '</article>';
      }).join('');
    }

    grid.addEventListener('click', function (ev) {
      var chip = ev.target.closest('.pc-chip');
      if (chip) {
        var hex = chip.getAttribute('data-hex');
        copyText(hex, 'Copied ' + hex);
        return;
      }
      var favBtn = ev.target.closest('[data-action="fav"]');
      if (favBtn) {
        var slug = favBtn.getAttribute('data-slug');
        var idx = favs.indexOf(slug);
        if (idx === -1) { favs.push(slug); toast('Saved to favorites'); }
        else { favs.splice(idx, 1); toast('Removed from favorites'); }
        saveFavs();
        render();
      }
    });

    if (search) {
      search.addEventListener('input', function () {
        state.q = search.value;
        render();
      });
    }
    tabs.forEach(function (t) {
      t.addEventListener('click', function () {
        state.filter = t.getAttribute('data-filter');
        render();
      });
    });

    render();
  }

  /* ------------------------------------------------------------------ *
   *  Boot
   * ------------------------------------------------------------------ */
  function boot() {
    initTheme();
    initGenerator();
    initGradient();
    initPalettes();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
