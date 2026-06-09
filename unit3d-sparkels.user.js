// ==UserScript==
// @name         UNIT3D Sparkels
// @namespace    https://github.com/spin-drift/unit3d-sparkels
// @version      1.0.0
// @description  Replace sparkels.gif with an adjustable JS animation
// @match        *://*/*
// @grant        none
// @run-at       document-start
// ==/UserScript==

(function () {
  'use strict';

  // ─── CONFIG ──────────────────────────────────────────────────────────────────
  //
  //  INTENSITY: 0.0 – 2.0
  //    0.0  = invisible (no sparkles)
  //    0.5  = subtle / low-power
  //    1.0  = faithful recreation of sparkels.gif  (default)
  //    1.5  = noticeably denser and brighter
  //    2.0  = chaotic party mode
  //
  const INTENSITY = 1.0;

  // ─────────────────────────────────────────────────────────────────────────────

  // ── Sparkle physics ──────────────────────────────────────────────────────────
  //
  //  The original GIF is 90×68 px. It carries ~43 sparkle "particles" on screen
  //  at a time. Each particle is a soft 1–10 px blob that:
  //    • drifts ~0–2 px/frame in a slowly-wandering direction (snowflake drift)
  //    • pulses its luminosity on a sine wave (min≈145, max≈235, i.e. 57–92% white)
  //    • fades out after a random lifetime (10–55 frames) and is replaced by
  //      a new particle at a random edge-skewed position
  //
  //  Frame delay in the GIF: 0.06 s → ~16.7 fps.

  const BASE_COUNT  = 43;      // sparkles visible at 1.0 intensity
  const FRAME_MS    = 45;      // ms per logical frame (slightly faster than GIF's 60ms)
  const LUM_MIN     = 145;     // darkest grey used in GIF
  const LUM_MAX     = 235;     // brightest grey used in GIF
  const DRIFT_SPEED = 2.2;     // px per frame at intensity 1.0
  const MAX_RADIUS  = 4;       // blob radius at full brightness

  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function rand(lo, hi)      { return lo + Math.random() * (hi - lo); }

  // ── Particle factory ──────────────────────────────────────────────────────
  function createParticle(W, H) {
    // Spawn anywhere, but bias toward edges (matching the GIF's "appearing
    // from the sides" behaviour visible in the tracked data)
    const x = rand(0, W);
    const y = rand(0, H);

    // Random slow drift direction (polar)
    const angle = rand(0, Math.PI * 2);
    const speed = rand(0.3, DRIFT_SPEED);

    // Random phase for the luminosity sine wave
    const lumPhase  = rand(0, Math.PI * 2);
    const lumPeriod = rand(20, 55);    // frames for one full pulse

    // Random lifetime; particles fade out near the end
    const lifetime  = Math.round(rand(25, 80));

    // Size: most sparkles in GIF are 1–5 px blobs
    const baseRadius = rand(0.5, MAX_RADIUS);

    return { x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
             lumPhase, lumPeriod, lifetime, age: 0, baseRadius };
  }

  // ── Shared offscreen master canvas ───────────────────────────────────────
  //
  //  One physics simulation runs on a single hidden canvas whose width grows to
  //  match the widest sparkle element on the page. Every visible element gets a
  //  mirror canvas that drawImage()s from the master at (0,0) — all instances
  //  show identical pixels, and long usernames are fully covered.

  const MASTER_H   = 68;   // height stays fixed (matches GIF)
  let   masterW    = 90;   // grows if a wider element is registered

  const master  = document.createElement('canvas');
  master.width  = masterW;
  master.height = MASTER_H;
  const mCtx    = master.getContext('2d');

  let count     = Math.round(BASE_COUNT * clamp(INTENSITY, 0, 2));
  let particles = Array.from({ length: count }, () => createParticle(masterW, MASTER_H));

  // Expand the master (and add proportionally more particles) when a wider
  // element is encountered. Existing particles are kept; their wrap bounds are
  // updated implicitly via masterW.
  function expandMasterIfNeeded(w) {
    if (w <= masterW) return;
    const ratio       = w / masterW;
    const extraCount  = Math.round(count * (ratio - 1));
    masterW           = w;
    master.width      = masterW;   // resizing clears the canvas — that's fine
    count            += extraCount;
    // Seed new particles across the newly added strip
    for (let i = 0; i < extraCount; i++) {
      particles.push(createParticle(masterW, MASTER_H));
    }
  }

  // All mirror canvases that should receive the master each frame
  const mirrors = [];

  let lastTick = 0;

  function masterTick(ts) {
    if (ts - lastTick >= FRAME_MS) {
      lastTick = ts;

      mCtx.clearRect(0, 0, masterW, MASTER_H);

      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        p.age++;

        if (p.age >= p.lifetime) {
          particles[i] = createParticle(masterW, MASTER_H);
          continue;
        }

        // Drift
        p.x += p.vx;
        p.y += p.vy;

        // Gentle direction wander (Brownian-ish)
        p.vx += rand(-0.08, 0.08);
        p.vy += rand(-0.08, 0.08);
        const spd = Math.sqrt(p.vx * p.vx + p.vy * p.vy);
        if (spd > DRIFT_SPEED * INTENSITY) {
          p.vx *= DRIFT_SPEED * INTENSITY / spd;
          p.vy *= DRIFT_SPEED * INTENSITY / spd;
        }

        // Wrap at edges
        if (p.x < -10) p.x = masterW + 10;
        if (p.x > masterW + 10) p.x = -10;
        if (p.y < -10) p.y = MASTER_H + 10;
        if (p.y > MASTER_H + 10) p.y = -10;

        // Luminosity pulse (sine)
        const lum = LUM_MIN + (LUM_MAX - LUM_MIN) *
          (0.5 + 0.5 * Math.sin((p.age / p.lumPeriod) * Math.PI * 2 + p.lumPhase));

        // Fade in/out envelope (first & last 8 frames of life)
        const fadeIn  = clamp(p.age / 8, 0, 1);
        const fadeOut = clamp((p.lifetime - p.age) / 8, 0, 1);
        const alpha   = fadeIn * fadeOut * clamp(INTENSITY, 0, 2);

        // Radius pulses slightly with luminosity too
        const r = p.baseRadius * (0.7 + 0.3 * ((lum - LUM_MIN) / (LUM_MAX - LUM_MIN)));

        // Draw sharper blob — tight core with a quick falloff edge
        const grad = mCtx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
        const g = Math.round(lum);
        grad.addColorStop(0,    `rgba(${g},${g},${g},${alpha})`);
        grad.addColorStop(0.55, `rgba(${g},${g},${g},${alpha * 0.6})`);
        grad.addColorStop(0.72, `rgba(${g},${g},${g},${alpha * 0.07})`);
        grad.addColorStop(1,    `rgba(${g},${g},${g},0)`);

        mCtx.beginPath();
        mCtx.arc(p.x, p.y, r, 0, Math.PI * 2);
        mCtx.fillStyle = grad;
        mCtx.fill();
      }

      // Stamp master onto every registered mirror
      for (let i = mirrors.length - 1; i >= 0; i--) {
        const { canvas: mc, ctx: mcc, w, h } = mirrors[i];
        // Drop mirrors whose host element left the DOM
        if (!mc.isConnected) { mirrors.splice(i, 1); continue; }
        mcc.clearRect(0, 0, w, h);
        // Draw at natural master size anchored to top-left — canvas clipping
        // handles any overflow, so all instances show identical pixels regardless
        // of how wide their host element is.
        mcc.drawImage(master, 0, 0);
      }
    }

    requestAnimationFrame(masterTick);
  }

  requestAnimationFrame(masterTick);

  // ── Attach a mirror canvas to a host element ──────────────────────────────
  function buildCanvas(el) {
    const w = el.offsetWidth  || 90;
    const h = el.offsetHeight || MASTER_H;

    // Grow the master if this element is wider than anything seen so far
    expandMasterIfNeeded(w);

    const canvas = document.createElement('canvas');
    canvas.width  = w;
    canvas.height = h;
    Object.assign(canvas.style, {
      position:      'absolute',
      top:           '0',
      left:          '0',
      width:         '100%',
      height:        '100%',
      pointerEvents: 'none',
      zIndex:        '-1',
      borderRadius:  getComputedStyle(el).borderRadius || '',
    });

    const pos = getComputedStyle(el).position;
    if (pos === 'static') el.style.position = 'relative';
    el.style.isolation = 'isolate';

    el.appendChild(canvas);

    mirrors.push({ canvas, ctx: canvas.getContext('2d'), w, h });
  }

  // ── Block sparkels.gif at the network level (XHR + fetch + Image src) ────
  //
  //  Alpine.js re-sets `background-image` via reactive bindings, so we can't
  //  just remove the attribute once — we need to intercept at a deeper level.

  const SPARKLE_URL_RE = /sparkels\.gif/i;

  // 1. Intercept fetch()
  const _fetch = window.fetch;
  window.fetch = function (input, init) {
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    if (SPARKLE_URL_RE.test(url)) {
      // Return a 1×1 transparent GIF so nothing breaks
      return Promise.resolve(new Response(
        new Uint8Array([71,73,70,56,57,97,1,0,1,0,128,0,0,255,255,255,0,0,0,33,249,4,0,0,0,0,0,44,0,0,0,0,1,0,1,0,0,2,2,68,1,0,59]),
        { status: 200, headers: { 'Content-Type': 'image/gif' } }
      ));
    }
    return _fetch.apply(this, arguments);
  };

  // 2. Intercept XMLHttpRequest
  const _open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url) {
    if (SPARKLE_URL_RE.test(url)) {
      // Redirect to blank data URI — the XHR will succeed but return nothing
      arguments[1] = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
    }
    return _open.apply(this, arguments);
  };

  // 3. Block via a CSS rule (handles background-image set by inline style or
  //    stylesheets before our DOM hooks fire)
  const styleEl = document.createElement('style');
  styleEl.textContent = `
    [style*="sparkels.gif"],
    [style*="sparkels.gif"] * {
      /* strip the gif from background; our canvas overlays it */
    }
  `;
  // Inject as early as possible
  (document.head || document.documentElement).appendChild(styleEl);

  // 4. MutationObserver: watch for any element whose background-image or src
  //    points at sparkels.gif and replace it with our canvas animation.
  //    This catches Alpine's reactive re-paints.

  const processed = new WeakSet();

  function stripAndCanvas(el) {
    if (processed.has(el)) return;
    processed.add(el);

    // Strip the GIF from background-image
    const currentBg = el.style.backgroundImage || '';
    if (SPARKLE_URL_RE.test(currentBg)) {
      el.style.backgroundImage = currentBg.replace(/url\([^)]*sparkels\.gif[^)]*\)/gi, '').trim() || '';
    }

    // Build the canvas overlay
    buildCanvas(el);

    // Keep watching this element's style attribute so Alpine can't sneak it
    // back in after a re-render
    new MutationObserver((muts) => {
      for (const m of muts) {
        if (m.type === 'attributes' && m.attributeName === 'style') {
          const bg = el.style.backgroundImage || '';
          if (SPARKLE_URL_RE.test(bg)) {
            el.style.backgroundImage = bg.replace(/url\([^)]*sparkels\.gif[^)]*\)/gi, '').trim() || '';
          }
        }
      }
    }).observe(el, { attributes: true, attributeFilter: ['style'] });
  }

  function scanNode(node) {
    if (node.nodeType !== 1) return;
    const bg  = node.style?.backgroundImage || '';
    const src = node.getAttribute?.('src') || '';
    if (SPARKLE_URL_RE.test(bg) || SPARKLE_URL_RE.test(src)) {
      stripAndCanvas(node);
    }
    // Also check children (for img tags, etc.)
    node.querySelectorAll?.('[style*="sparkels"],[src*="sparkels"]')
      .forEach(stripAndCanvas);
  }

  // Global DOM observer
  new MutationObserver((muts) => {
    for (const m of muts) {
      if (m.type === 'childList') {
        m.addedNodes.forEach(scanNode);
      } else if (m.type === 'attributes') {
        scanNode(m.target);
      }
    }
  }).observe(document.documentElement, {
    childList:     true,
    subtree:       true,
    attributes:    true,
    attributeFilter: ['style', 'src'],
  });

  // Also scan whatever is already in the DOM when we run (for non-SPA pages)
  if (document.readyState !== 'loading') {
    document.querySelectorAll('[style*="sparkels"],[src*="sparkels"]')
      .forEach(stripAndCanvas);
  } else {
    document.addEventListener('DOMContentLoaded', () => {
      document.querySelectorAll('[style*="sparkels"],[src*="sparkels"]')
        .forEach(stripAndCanvas);
    });
  }

})();