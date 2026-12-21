/* Find a card → Scan, and Scan cards: when to take the picture by itself. The camera picture inside the outline is
   shrunk to a small grey sample (SAMPLE); the card counts as in frame when a strong edge runs along each of the
   outline's four sides and the four make a portrait card shape. Once that has held steady for a few samples in a row
   (not moving, not drifting) the page takes the picture, then waits for the outline to clear before it will take another.
   Everything here is plain arithmetic on grey pixels (no camera, no canvas), so the tests load it the way the page does.
   A plain script: the page uses window.BinderAutoCapture. */
(function (root) {
  "use strict";

  /* The size the camera picture is shrunk to before it is looked at. */
  const SAMPLE = { w: 120, h: 160 };

  /* band: how far from the outline each side is looked for (share of the outline's height or width); inner: the middle
     share of each side that is checked, so rounded corners don't count; edge: the grey step (0-255) that makes an edge;
     cover: the share of a side's pixels that must be on an edge; aspect and aspectTol: the card's shape (width / height)
     and how far off it may be; motion: the mean grey change per pixel between two samples that still counts as steady;
     shift: how far (in sample pixels) the card's edges may move between samples; hold: steady samples in a row before
     the picture is taken; clear: samples without a card before the next one may be taken; everyMs: time between samples. */
  const OPTS = { band: 0.08, inner: 0.7, edge: 28, cover: 0.6, aspect: 63 / 88, aspectTol: 0.12, motion: 6, shift: 2, hold: 6, clear: 3, everyMs: 125 };

  /* The outline's box (pixels from the top left of the camera view, as the page measures it) in sample pixels. */
  function outlineIn(view, frame, w, h) {
    const kx = w / view.w, ky = h / view.h;
    return { x: frame.x * kx, y: frame.y * ky, w: frame.w * kx, h: frame.h * ky };
  }

  /* Grey of RGBA canvas pixels (the same weights as BinderScan.toGray); alpha is ignored. */
  function luma(rgba, w, h) {
    const out = new Uint8Array(w * h);
    for (let i = 0, j = 0; i < out.length; i++, j += 4) out[i] = 0.299 * rgba[j] + 0.587 * rgba[j + 1] + 0.114 * rgba[j + 2];
    return out;
  }

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  /* The best line across [from, to] (positions along one axis) near `side`: for each candidate position, the share of
     the points `a..b` along it whose grey steps by at least `edge` across the line. Returns {pos, cover}. */
  function bestLine(side, reach, lo, hi, a, b, grad, edge) {
    const first = clamp(Math.round(side - reach), lo, hi), last = clamp(Math.round(side + reach), lo, hi);
    let best = { pos: clamp(Math.round(side), lo, hi), cover: 0 };
    for (let p = first; p <= last; p++) {
      let n = 0, total = 0;
      for (let t = a; t <= b; t++) { total++; if (grad(p, t) >= edge) n++; }
      const cover = total ? n / total : 0;
      if (cover > best.cover) best = { pos: p, cover };
    }
    return best;
  }

  /* Whether the card's four edges are on the outline's four sides: {found, rect, sides}. */
  function findCard(gray, w, h, outline, opts = OPTS) {
    const g = (x, y) => gray[y * w + x];
    const vert = (y, x) => Math.abs(g(x, y + 1) - g(x, y - 1));   // across a horizontal edge
    const horiz = (x, y) => Math.abs(g(x + 1, y) - g(x - 1, y));  // across a vertical edge
    const mx = (1 - opts.inner) / 2;
    const xa = clamp(Math.round(outline.x + outline.w * mx), 1, w - 2), xb = clamp(Math.round(outline.x + outline.w * (1 - mx)), 1, w - 2);
    const ya = clamp(Math.round(outline.y + outline.h * mx), 1, h - 2), yb = clamp(Math.round(outline.y + outline.h * (1 - mx)), 1, h - 2);
    const ty = Math.max(2, Math.round(opts.band * outline.h)), tx = Math.max(2, Math.round(opts.band * outline.w));
    const sides = {
      top: bestLine(outline.y, ty, 1, h - 2, xa, xb, vert, opts.edge),
      bottom: bestLine(outline.y + outline.h, ty, 1, h - 2, xa, xb, vert, opts.edge),
      left: bestLine(outline.x, tx, 1, w - 2, ya, yb, horiz, opts.edge),
      right: bestLine(outline.x + outline.w, tx, 1, w - 2, ya, yb, horiz, opts.edge),
    };
    const rect = { x: sides.left.pos, y: sides.top.pos, w: sides.right.pos - sides.left.pos, h: sides.bottom.pos - sides.top.pos };
    const ok = s => s.cover >= opts.cover;
    let found = ok(sides.top) && ok(sides.bottom) && ok(sides.left) && ok(sides.right) && rect.w > 0 && rect.h > 0;
    if (found) {
      const ratio = rect.w / rect.h;
      found = ratio >= opts.aspect * (1 - opts.aspectTol) && ratio <= opts.aspect * (1 + opts.aspectTol);
    }
    return { found, rect, sides };
  }

  /* Mean grey change per pixel between two samples; Infinity when there is no earlier one to compare. */
  function motion(prev, cur) {
    if (!prev || !cur || prev.length !== cur.length || !cur.length) return Infinity;
    let sum = 0;
    for (let i = 0; i < cur.length; i++) sum += Math.abs(cur[i] - prev[i]);
    return sum / cur.length;
  }

  /* The state to start with: ready to see a card. */
  function start() { return { phase: "armed", hits: 0, last: null, clear: 0 }; }

  /* The largest move of any of the rect's four edges. */
  function shiftOf(a, b) {
    return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y), Math.abs(a.x + a.w - b.x - b.w), Math.abs(a.y + a.h - b.y - b.h));
  }

  /* One sample later: from the state, what findCard saw (det) and how much the picture moved (moved), to
     {state, fire (take the picture now), seen (a card is lined up), progress (0-1 towards taking it)}. Never changes its input. */
  function step(state, det, moved, opts = OPTS) {
    if (state.phase === "waitclear") {
      const clear = det.found ? 0 : state.clear + 1;
      if (clear >= opts.clear) return { state: start(), fire: false, seen: false, progress: 0 };
      return { state: { phase: "waitclear", hits: 0, last: null, clear }, fire: false, seen: false, progress: 0 };
    }
    let hits = 0;
    if (det.found) {
      const steady = moved <= opts.motion && (state.last == null || shiftOf(state.last, det.rect) <= opts.shift);
      hits = steady ? state.hits + 1 : 1;
    }
    if (hits >= opts.hold) return { state: { phase: "waitclear", hits: 0, last: null, clear: 0 }, fire: true, seen: true, progress: 1 };
    return { state: { phase: "armed", hits, last: det.found ? det.rect : null, clear: 0 }, fire: false, seen: det.found, progress: Math.min(1, hits / opts.hold) };
  }

  /* After a picture was taken by hand: wait for the outline to clear before taking another by itself. */
  function afterShot(state) { return { phase: "waitclear", hits: 0, last: null, clear: 0 }; }

  /* While nothing is being looked at (waiting, switched off, page hidden): steadiness counted so far is dropped, but a card
     that was just taken still has to leave the outline before the next one is taken. */
  function pause(state) { return state.phase === "waitclear" ? { phase: "waitclear", hits: 0, last: null, clear: 0 } : start(); }

  root.BinderAutoCapture = { SAMPLE, OPTS, outlineIn, luma, findCard, motion, start, step, afterShot, pause };
})(window);
