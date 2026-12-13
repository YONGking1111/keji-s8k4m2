/* ==========================================================================
   LiquidGlass engine
   - Specular rim map : geometry-derived edge lighting (all browsers, incl. iOS Safari)
   - Refraction map   : SVG feDisplacementMap on backdrop-filter (Chromium / Edge only;
                        iOS WebKit ignores url() inside backdrop-filter, so it falls back)
   See docs/LIQUID_GLASS_HANDOFF.md for the full route and open work.
   ========================================================================== */
(function () {
  'use strict';

  const ua = navigator.userAgent || '';
  const isIOS = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const canRefract = !isIOS && /(Chrome|Edg)\/\d+/.test(ua) && !!(window.CSS && CSS.supports && CSS.supports('backdrop-filter', 'blur(1px)'));

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const XLINK_NS = 'http://www.w3.org/1999/xlink';

  // Light direction (screen space, pointing from element centre toward the light)
  let lightAngle = -125 * Math.PI / 180;

  const TARGETS = [
    { sel: '.ios-tabbar-glass', bezel: 16, D: 20, ca: 0.14, rim: 1.0, blur: 2.5, sat: 1.7, bri: 1.04 },
    { sel: '.ios-tab-pill',     bezel: 14, D: 14, ca: 0.12, rim: 1.0, blur: 1.5, sat: 1.5, bri: 1.06 },
    { sel: '.ios-orb-fab',      bezel: 16, D: 16, ca: 0.10, rim: 0.9, blur: 1.5, sat: 1.6, bri: 1.04 },
    { sel: '.ios-glass-search', bezel: 14, D: 14, ca: 0.12, rim: 1.0, blur: 2.5, sat: 1.7, bri: 1.04 }
  ];

  const registry = new Map();
  let defs = null;
  let seq = 0;

  function ensureDefs() {
    if (defs) return defs;
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('width', '0');
    svg.setAttribute('height', '0');
    svg.setAttribute('aria-hidden', 'true');
    svg.style.cssText = 'position:absolute;width:0;height:0;pointer-events:none';
    svg.appendChild(document.createElementNS(SVG_NS, 'defs'));
    document.body.appendChild(svg);
    defs = svg.firstChild;
    return defs;
  }

  // Signed distance to a rounded rectangle centred at origin (negative inside)
  function sdRoundRect(px, py, hw, hh, r) {
    const qx = Math.abs(px) - (hw - r);
    const qy = Math.abs(py) - (hh - r);
    const ox = Math.max(qx, 0);
    const oy = Math.max(qy, 0);
    return Math.hypot(ox, oy) + Math.min(Math.max(qx, qy), 0) - r;
  }

  function normalAt(px, py, hw, hh, r) {
    const e = 0.5;
    const nx = sdRoundRect(px + e, py, hw, hh, r) - sdRoundRect(px - e, py, hw, hh, r);
    const ny = sdRoundRect(px, py + e, hw, hh, r) - sdRoundRect(px, py - e, hw, hh, r);
    const len = Math.hypot(nx, ny) || 1;
    return [nx / len, ny / len];
  }

  // Displacement map: inside the bezel every pixel samples the backdrop from slightly
  // further toward the centre; strength peaks at the rim and decays smoothly (convex lens).
  function makeDisplacementMap(w, h, r, bezel, D) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(w, h);
    const d = img.data;
    const hw = w / 2;
    const hh = h / 2;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const px = x + 0.5 - hw;
        const py = y + 0.5 - hh;
        const sd = sdRoundRect(px, py, hw, hh, r);
        let dx = 0;
        let dy = 0;
        if (sd < 0 && -sd < bezel) {
          const t = -sd / bezel;
          const mag = D * Math.pow(1 - t, 2);
          const n = normalAt(px, py, hw, hh, r);
          dx = -n[0] * mag;
          dy = -n[1] * mag;
        }
        const i = (y * w + x) * 4;
        d[i] = Math.max(0, Math.min(255, 127.5 + (dx / (2 * D)) * 255));
        d[i + 1] = Math.max(0, Math.min(255, 127.5 + (dy / (2 * D)) * 255));
        d[i + 2] = 127;
        d[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return c.toDataURL('image/png');
  }

  // Specular rim: thin bright edge facing the light + weaker opposite lobe + soft inner glow.
  function makeSpecularMap(w, h, r, ratio, strength) {
    const W = Math.max(1, Math.round(w * ratio));
    const H = Math.max(1, Math.round(h * ratio));
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(W, H);
    const d = img.data;
    const hw = w / 2;
    const hh = h / 2;
    const lx = Math.cos(lightAngle);
    const ly = Math.sin(lightAngle);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const px = (x + 0.5) / ratio - hw;
        const py = (y + 0.5) / ratio - hh;
        const sd = sdRoundRect(px, py, hw, hh, r);
        let a = 0;
        if (sd < 0.4) {
          const depth = Math.max(0, -sd);
          const n = normalAt(px, py, hw, hh, r);
          const k = n[0] * lx + n[1] * ly;
          const lobeA = Math.pow(Math.max(0, k), 1.4);
          const lobeB = Math.pow(Math.max(0, -k), 2.0) * 0.55;
          const dir = 0.16 + lobeA * 0.84 + lobeB;
          const rim = Math.exp(-(depth * depth) / (2 * 0.85 * 0.85));
          const glow = Math.exp(-depth / 7) * 0.16;
          const edgeFade = sd > 0 ? Math.max(0, 1 - sd / 0.4) : 1;
          a = (rim * dir + glow * (0.35 + 0.65 * lobeA)) * strength * edgeFade;
        }
        const i = (y * W + x) * 4;
        d[i] = 255;
        d[i + 1] = 255;
        d[i + 2] = 255;
        d[i + 3] = Math.max(0, Math.min(255, Math.round(a * 255)));
      }
    }
    ctx.putImageData(img, 0, 0);
    return c.toDataURL('image/png');
  }

  function buildFilter(id, w, h, mapUrl, D, ca) {
    const S = 2 * D;
    const f = document.createElementNS(SVG_NS, 'filter');
    f.setAttribute('id', id);
    f.setAttribute('x', '0');
    f.setAttribute('y', '0');
    f.setAttribute('width', '100%');
    f.setAttribute('height', '100%');
    f.setAttribute('color-interpolation-filters', 'sRGB');

    const img = document.createElementNS(SVG_NS, 'feImage');
    img.setAttribute('x', '0');
    img.setAttribute('y', '0');
    img.setAttribute('width', String(w));
    img.setAttribute('height', String(h));
    img.setAttribute('preserveAspectRatio', 'none');
    img.setAttribute('result', 'map');
    img.setAttribute('href', mapUrl);
    img.setAttributeNS(XLINK_NS, 'xlink:href', mapUrl);
    f.appendChild(img);

    const scaleEls = [];
    const channel = (name, mult, matrix, result) => {
      const disp = document.createElementNS(SVG_NS, 'feDisplacementMap');
      disp.setAttribute('in', 'SourceGraphic');
      disp.setAttribute('in2', 'map');
      disp.setAttribute('xChannelSelector', 'R');
      disp.setAttribute('yChannelSelector', 'G');
      disp.setAttribute('result', name + 'd');
      disp.dataset.mult = String(mult);
      disp.setAttribute('scale', String(S * mult));
      f.appendChild(disp);
      scaleEls.push(disp);
      if (!matrix) return;
      const cm = document.createElementNS(SVG_NS, 'feColorMatrix');
      cm.setAttribute('in', name + 'd');
      cm.setAttribute('type', 'matrix');
      cm.setAttribute('values', matrix);
      cm.setAttribute('result', result);
      f.appendChild(cm);
    };

    if (ca > 0) {
      channel('r', 1 + ca, '1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0', 'cr');
      channel('g', 1, '0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0', 'cg');
      channel('b', 1 - ca, '0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0', 'cb');
      const b1 = document.createElementNS(SVG_NS, 'feBlend');
      b1.setAttribute('in', 'cr');
      b1.setAttribute('in2', 'cg');
      b1.setAttribute('mode', 'screen');
      b1.setAttribute('result', 'crg');
      f.appendChild(b1);
      const b2 = document.createElementNS(SVG_NS, 'feBlend');
      b2.setAttribute('in', 'crg');
      b2.setAttribute('in2', 'cb');
      b2.setAttribute('mode', 'screen');
      f.appendChild(b2);
    } else {
      channel('s', 1, null, null);
    }
    return { filter: f, scaleEls, baseScale: S };
  }

  function dprRatio(w, h) {
    let ratio = Math.min(3, Math.max(2, window.devicePixelRatio || 2));
    while (w * h * ratio * ratio > 420000 && ratio > 1) ratio -= 0.5;
    return Math.max(1, ratio);
  }

  function rebuild(el, cfg) {
    const w = Math.round(el.offsetWidth);
    const h = Math.round(el.offsetHeight);
    if (w < 8 || h < 8) return;
    const cs = getComputedStyle(el);
    let r = parseFloat(cs.borderTopLeftRadius) || Math.min(w, h) / 2;
    r = Math.min(r, Math.min(w, h) / 2);

    let rec = registry.get(el);
    if (!rec) {
      rec = { id: 'lg-' + (++seq), cfg, w: 0, h: 0, r: 0, scaleEls: [], base: 1, boost: 1, filterEl: null };
      registry.set(el, rec);
    }
    const geomSame = rec.w === w && rec.h === h && Math.abs(rec.r - r) < 0.5;
    if (geomSame && rec.angle === lightAngle) return;
    rec.w = w;
    rec.h = h;
    rec.r = r;
    rec.angle = lightAngle;

    const specUrl = makeSpecularMap(w, h, r, dprRatio(w, h), cfg.rim);
    el.style.setProperty('--lg-spec', 'url("' + specUrl + '")');

    if (geomSame && rec.bfReady) return;

    // Without lensing (iOS) a slightly wider blur keeps glyphs on top legible
    const blurPx = canRefract ? cfg.blur : cfg.blur * 3;
    let bf = 'blur(' + blurPx + 'px) saturate(' + cfg.sat + ') brightness(' + cfg.bri + ')';
    if (canRefract) {
      const mapUrl = makeDisplacementMap(w, h, r, cfg.bezel, cfg.D);
      const built = buildFilter(rec.id, w, h, mapUrl, cfg.D, cfg.ca);
      if (rec.filterEl && rec.filterEl.parentNode) rec.filterEl.parentNode.removeChild(rec.filterEl);
      ensureDefs().appendChild(built.filter);
      rec.filterEl = built.filter;
      rec.scaleEls = built.scaleEls;
      rec.base = built.baseScale;
      applyBoost(rec);
      bf = 'url(#' + rec.id + ') ' + bf;
    }
    el.style.setProperty('--lg-bf', bf);
    rec.bfReady = true;
    el.classList.add('lg');
    el.classList.toggle('lg-refract', canRefract);
  }

  function applyBoost(rec) {
    rec.scaleEls.forEach(function (n) {
      n.setAttribute('scale', String(rec.base * Number(n.dataset.mult || 1) * rec.boost));
    });
  }

  function attach(el, cfg) {
    if (!el || registry.has(el) && registry.get(el).ro) return;
    rebuild(el, cfg);
    let rec = registry.get(el);
    if (!rec) {
      rec = { id: 'lg-' + (++seq), cfg, w: 0, h: 0, r: 0, scaleEls: [], base: 1, boost: 1, filterEl: null };
      registry.set(el, rec);
    }
    if (typeof ResizeObserver === 'function') {
      rec.ro = new ResizeObserver(function () { rebuild(el, cfg); });
      rec.ro.observe(el);
    }
  }

  function init() {
    TARGETS.forEach(function (t) {
      document.querySelectorAll(t.sel).forEach(function (el) { attach(el, t); });
    });
  }

  function boost(el, k) {
    const rec = registry.get(el);
    if (!rec) return;
    rec.boost = k;
    applyBoost(rec);
  }

  let lightRaf = 0;
  let pendingLightDeg = null;
  function setLight(deg) {
    const next = deg * Math.PI / 180;
    if (Math.abs(next - lightAngle) < 0.08) return;
    pendingLightDeg = deg;
    if (lightRaf) return;
    lightRaf = requestAnimationFrame(function () {
      lightRaf = 0;
      if (pendingLightDeg === null) return;
      lightAngle = pendingLightDeg * Math.PI / 180;
      pendingLightDeg = null;
      registry.forEach(function (rec, el) { rebuild(el, rec.cfg); });
    });
  }

  window.LiquidGlass = { init: init, boost: boost, setLight: setLight, refract: canRefract, ios: isIOS };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
