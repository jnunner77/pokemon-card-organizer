/* Check centering: finding the card and its printed frame in a photo, and measuring the borders. The card's cut
   edge and the printed frame are both quads [top left, top right, bottom right, bottom left] of [x, y] in photo pixels,
   so the same handles and functions move either, frame lines may tilt, and moving the card edge doesn't drag the frame.
   Ratios come from mapping the frame through the card edge's homography onto a 63 x 88 mm card.
   Everything here is plain arithmetic on pixel arrays (no camera, no canvas), so the tests load it the way the page does.
   A plain script: the page uses window.BinderCentering. */
(function (root) {
  "use strict";

  const CARD = { w: 63, h: 88 };
  /* The straightened picture of the card: s pixels per mm, with m mm of the photo around the card on every side,
     so card point (X, Y) mm is flat pixel ((X + m) * s, (Y + m) * s). */
  const FLAT = { s: 20, m: 3, w: 1380, h: 1880 };
  const SIDES = ["top", "right", "bottom", "left"]; // side i joins corners i and (i+1)%4

  /* found: longest side of the shrunk picture the card is looked for in; ring: share of it that counts as background;
     masks and openings: the further difference thresholds, and line widths rubbed out (pixels of the shrunk picture),
     that outlines are looked for with besides Otsu's (clamped to tMin and tMax); area: smallest share of the photo a
     card may be; shape: how far width/height may be off 63:88; edge: the smallest colour step that makes an edge;
     samples: positions a side is fitted at; weak: a side with a smaller share of them on its line is pointed out.
     For being sure of an outline: round: how far in (mm) the colour outside a round corner lasts; hug: how near the
     photo's edge (share of its longest side) a side can't be told from it; sureCover: share of samples every side needs.
     guessCover: the same for an outline fitted from the guessed box.
     For the printed frame: frameStep and frameCover: the colour step, and share of a side showing it, that make a line;
     thin: a line nearer the card's edge than this (mm) is doubted; narrow: so are both sides of an axis whose borders
     add up to less (mm); uneven: and the thinner side past this share (percent). */
  const OPTS = {
    found: 480, ring: 0.02, tMin: 20, tMax: 60, masks: [60, 90], openings: [0, 2, 4], area: 0.12, shape: 0.18, edge: 12,
    samples: 60, weak: 0.5, round: [0.55, 1.45], hug: 0.012, sureCover: 0.6, guessCover: 0.6, frameStep: 12, frameCover: 0.6,
    thin: 1, narrow: 2.5, uneven: 85,
  };

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const round1 = v => Math.round(v * 10) / 10;
  const median = list => { const a = Array.from(list).sort((x, y) => x - y), n = a.length; return n ? (n % 2 ? a[(n - 1) / 2] : (a[n / 2 - 1] + a[n / 2]) / 2) : NaN; };
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const cardCorners = () => [[0, 0], [CARD.w, 0], [CARD.w, CARD.h], [0, CARD.h]];

  /* ---------- geometry ---------- */

  /* The perspective map taking the four points `from` to `to`, as 9 numbers, or null when there isn't one. */
  function homography(from, to) {
    const A = [];
    for (let i = 0; i < 4; i++) {
      const [x, y] = from[i], [u, v] = to[i];
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
      A.push([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
    }
    for (let c = 0; c < 8; c++) {
      let p = c;
      for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
      if (Math.abs(A[p][c]) < 1e-9) return null;
      [A[c], A[p]] = [A[p], A[c]];
      for (let r = 0; r < 8; r++) {
        if (r === c) continue;
        const f = A[r][c] / A[c][c];
        for (let k = c; k < 9; k++) A[r][k] -= f * A[c][k];
      }
    }
    const H = A.map((row, i) => row[8] / row[i]);
    H.push(1);
    return H;
  }

  function project(H, p) {
    const [x, y] = p, d = H[6] * x + H[7] * y + H[8];
    return [(H[0] * x + H[1] * y + H[2]) / d, (H[3] * x + H[4] * y + H[5]) / d];
  }

  const toCard = outer => homography(outer, cardCorners());   // photo pixels to card mm
  const toPhoto = outer => homography(cardCorners(), outer);  // card mm to photo pixels

  /* Convex, clockwise on screen, and every side at least 20 px. */
  function sound(quad) {
    for (let i = 0; i < 4; i++) {
      const a = quad[i], b = quad[(i + 1) % 4], c = quad[(i + 2) % 4];
      if (dist(a, b) < 20) return false;
      if ((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]) <= 0) return false;
    }
    return true;
  }

  /* Where the line through p and q meets the line through r and s; null when they're parallel. */
  function intersect(p, q, r, s) {
    const dx = q[0] - p[0], dy = q[1] - p[1], ex = s[0] - r[0], ey = s[1] - r[1];
    const den = dx * ey - dy * ex;
    if (Math.abs(den) < 1e-9) return null;
    const t = ((r[0] - p[0]) * ey - (r[1] - p[1]) * ex) / den;
    return [p[0] + t * dx, p[1] + t * dy];
  }

  /* The quad whose side i lies on lines[i] (two points); null when two neighbouring lines are parallel. */
  function quadOf(lines) {
    const quad = [];
    for (let i = 0; i < 4; i++) {
      const p = intersect(...lines[(i + 3) % 4], ...lines[i]);
      if (!p) return null;
      quad.push(p);
    }
    return quad;
  }

  function moveCorner(quad, i, dx, dy) {
    const next = quad.map(p => [p[0], p[1]]);
    next[i] = [quad[i][0] + dx, quad[i][1] + dy];
    return sound(next) ? next : quad;
  }

  /* Edge i shifted along its own normal; the two neighbouring lines stay where they are. */
  function moveEdge(quad, i, dx, dy) {
    const p = quad[i], q = quad[(i + 1) % 4], len = dist(p, q);
    if (!len) return quad;
    const n = [-(q[1] - p[1]) / len, (q[0] - p[0]) / len], d = dx * n[0] + dy * n[1];
    const line = [[p[0] + d * n[0], p[1] + d * n[1]], [q[0] + d * n[0], q[1] + d * n[1]]];
    const a = intersect(...line, quad[(i + 3) % 4], p), b = intersect(...line, q, quad[(i + 2) % 4]);
    if (!a || !b) return quad;
    const next = quad.map(x => [x[0], x[1]]);
    next[i] = a;
    next[(i + 1) % 4] = b;
    return sound(next) ? next : quad;
  }

  /* The point a handle sits at: a corner, or the middle of a side. handle = {kind: "corner"|"edge", i}. */
  function handleAt(quad, handle) {
    if (handle.kind === "corner") return quad[handle.i];
    const a = quad[handle.i], b = quad[(handle.i + 1) % 4];
    return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  }

  /* Photo pixels per mm of card around one photo point. */
  function localScale(outer, point) {
    const H = toCard(outer), P = toPhoto(outer);
    if (!H || !P) return pxPerMm(outer);
    const c = project(H, point);
    const x = dist(project(P, [c[0] - 0.5, c[1]]), project(P, [c[0] + 0.5, c[1]]));
    const y = dist(project(P, [c[0], c[1] - 0.5]), project(P, [c[0], c[1] + 0.5]));
    return (x + y) / 2;
  }

  /* A handle moved `mm` in a direction of the picture (dir = [dx, dy] of length 1); outer gives the scale. */
  function nudge(quad, handle, dir, mm, outer) {
    const k = mm * localScale(outer, handleAt(quad, handle));
    const move = handle.kind === "corner" ? moveCorner : moveEdge;
    return move(quad, handle.i, dir[0] * k, dir[1] * k);
  }

  function pxPerMm(outer) {
    const across = (dist(outer[0], outer[1]) + dist(outer[3], outer[2])) / 2;
    const down = (dist(outer[1], outer[2]) + dist(outer[0], outer[3])) / 2;
    return Math.min(across / CARD.w, down / CARD.h);
  }

  /* The straightened card (FLAT) as RGBA, bilinear; alpha is 0 where the sample falls outside the photo. */
  function warp(rgba, w, h, outer) {
    const { s, m, w: W, h: H } = FLAT, data = new Uint8ClampedArray(W * H * 4), P = toPhoto(outer);
    if (!P) return { data, w: W, h: H };
    for (let j = 0, o = 0; j < H; j++) {
      const Y = (j + 0.5) / s - m;
      for (let i = 0; i < W; i++, o += 4) {
        const X = (i + 0.5) / s - m;
        const d = P[6] * X + P[7] * Y + P[8];
        const px = (P[0] * X + P[1] * Y + P[2]) / d, py = (P[3] * X + P[4] * Y + P[5]) / d;
        if (!(px >= 0 && py >= 0 && px <= w && py <= h)) continue;
        const x = clamp(px - 0.5, 0, w - 1), y = clamp(py - 0.5, 0, h - 1);
        const x0 = x | 0, y0 = y | 0, x1 = Math.min(x0 + 1, w - 1), y1 = Math.min(y0 + 1, h - 1), fx = x - x0, fy = y - y0;
        const a = (y0 * w + x0) * 4, b = (y0 * w + x1) * 4, c = (y1 * w + x0) * 4, e = (y1 * w + x1) * 4;
        for (let k = 0; k < 3; k++) {
          const top = rgba[a + k] + (rgba[b + k] - rgba[a + k]) * fx;
          const bottom = rgba[c + k] + (rgba[e + k] - rgba[c + k]) * fx;
          data[o + k] = top + (bottom - top) * fy;
        }
        data[o + 3] = 255;
      }
    }
    return { data, w: W, h: H };
  }

  /* ---------- ratios ---------- */

  const lineAtY = (p, q, y) => p[0] + (q[0] - p[0]) * ((y - p[1]) / (q[1] - p[1]));
  const lineAtX = (p, q, x) => p[1] + (q[1] - p[1]) * ((x - p[0]) / (q[0] - p[0]));

  /* The borders at three positions along each axis, and the most off-centre one (as PSA measures): per axis
     {a, b (left/right or top/bottom percentages), share (the larger), bigger (that side), tol}, or null. */
  function measure(outer, inner, axes = { x: true, y: true }) {
    const H = toCard(outer);
    if (!H) return { x: null, y: null };
    const q = inner.map(p => project(H, p)), mmPx = Math.max(0.05, 1 / pxPerMm(outer));
    const axis = (on, names, at) => {
      if (!on) return null;
      let best = null;
      for (const [one, two] of at) {
        const a = Math.max(0, one), b = Math.max(0, two);
        if (a + b < 0.2) continue;
        const share = 100 * Math.max(a, b) / (a + b);
        if (!best || share > best.share) best = { a, b, share };
      }
      if (!best) return null;
      const sum = best.a + best.b, a = round1(100 * best.a / sum), b = round1(100 * best.b / sum);
      return { a, b, share: Math.max(a, b), bigger: best.a >= best.b ? names[0] : names[1], tol: round1(clamp(100 * mmPx / sum, 0.5, 5)) };
    };
    const x = [0.15, 0.5, 0.85].map(f => f * CARD.h).map(y => [lineAtY(q[3], q[0], y), CARD.w - lineAtY(q[1], q[2], y)]);
    const y = [0.15, 0.5, 0.85].map(f => f * CARD.w).map(v => [lineAtX(q[0], q[1], v), CARD.h - lineAtX(q[3], q[2], v)]);
    return { x: axis(axes.x !== false, ["left", "right"], x), y: axis(axes.y !== false, ["top", "bottom"], y) };
  }

  /* ---------- what a photo's lines are good for ---------- */

  /* A photo here is the page's record of one: {outer, inner, axes, missing, doubt, weak, sure, moved}. */

  /* Whether the card's edges are known: found for certain, or put there or confirmed by the person. */
  const edgeKnown = photo => !!photo && !!(photo.sure || photo.moved);
  /* Card edges the person has moved, or said are right, are known and no longer hard to see. */
  const edgeSet = (photo, sides = SIDES) => ({ moved: true, weak: photo.weak.filter(s => !sides.includes(s)) });
  const lineOk = (lines, side) => !lines.missing.includes(side) && !lines.doubt.includes(side);
  /* The axes a ratio can be had on: switched on, with both lines neither missing nor in doubt. */
  const usableAxes = lines => ({
    x: lines.axes.x && lineOk(lines, "left") && lineOk(lines, "right"),
    y: lines.axes.y && lineOk(lines, "top") && lineOk(lines, "bottom"),
  });
  /* Frame lines the person has put right, or said are right, are neither missing nor in doubt. */
  const settled = (lines, sides) => ({
    missing: lines.missing.filter(s => !sides.includes(s)),
    doubt: lines.doubt.filter(s => !sides.includes(s)),
  });
  /* The sides a handle moves: a corner takes two. */
  const sidesOf = handle => (handle.kind === "corner" ? [handle.i, (handle.i + 3) % 4] : [handle.i]).map(i => SIDES[i]);
  const ratios = photo => edgeKnown(photo) ? measure(photo.outer, photo.inner, usableAxes(photo)) : { x: null, y: null };

  /* ---------- finding the card ---------- */

  function shrink(rgba, w, h, max) {
    const k = Math.min(1, max / Math.max(w, h));
    const sw = Math.max(1, Math.round(w * k)), sh = Math.max(1, Math.round(h * k));
    const sum = new Float64Array(sw * sh * 3), n = new Uint32Array(sw * sh);
    for (let y = 0; y < h; y++) {
      const row = Math.min(sh - 1, (y * sh / h) | 0);
      for (let x = 0; x < w; x++) {
        const i = row * sw + Math.min(sw - 1, (x * sw / w) | 0), j = (y * w + x) * 4;
        sum[i * 3] += rgba[j]; sum[i * 3 + 1] += rgba[j + 1]; sum[i * 3 + 2] += rgba[j + 2]; n[i]++;
      }
    }
    for (let i = 0; i < n.length; i++) for (let c = 0; c < 3; c++) sum[i * 3 + c] /= n[i] || 1;
    return { data: sum, w: sw, h: sh };
  }

  function otsu(hist, total) {
    let all = 0;
    for (let i = 0; i < 256; i++) all += i * hist[i];
    let w0 = 0, sum0 = 0, best = 0, at = 0;
    for (let t = 0; t < 256; t++) {
      w0 += hist[t]; sum0 += t * hist[t];
      if (!w0 || w0 === total) continue;
      const diff = sum0 / w0 - (all - sum0) / (total - w0), v = w0 * (total - w0) * diff * diff;
      if (v > best) { best = v; at = t; }
    }
    return at;
  }

  /* How far every pixel of the shrunk photo is from the nearest of the four sides' own background colours. */
  function awayFromRim(rgba, w, h) {
    const small = shrink(rgba, w, h, OPTS.found), sw = small.w, sh = small.h, n = sw * sh;
    const ring = Math.max(1, Math.round(OPTS.ring * Math.max(sw, sh)));
    const rim = SIDES.map(() => [[], [], []]);
    for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
      const on = [y < ring, x >= sw - ring, y >= sh - ring, x < ring];
      for (let i = 0; i < 4; i++) if (on[i]) for (let c = 0; c < 3; c++) rim[i][c].push(small.data[(y * sw + x) * 3 + c]);
    }
    const bg = rim.map(side => side.map(median)), d = new Uint8Array(n), hist = new Uint32Array(256);
    for (let i = 0; i < n; i++) {
      let least = 255;
      for (const b of bg) least = Math.min(least, Math.hypot(small.data[i * 3] - b[0], small.data[i * 3 + 1] - b[1], small.data[i * 3 + 2] - b[2]));
      d[i] = Math.round(least);
      hist[d[i]]++;
    }
    return { d, w: sw, h: sh, T: clamp(otsu(hist, n), OPTS.tMin, OPTS.tMax) };
  }

  /* The mask with everything thinner than 2r+1 pixels rubbed out (a sleeve's or top loader's edge, a line in the table). */
  function opened(mask, w, h, r) {
    if (!r) return mask;
    // Each pixel becomes `want` when any pixel within r of it along the line is; a running count keeps it quick.
    const run = (from, to, len, count, along, across, want) => {
      for (let line = 0; line < count; line++) {
        const start = line * across;
        let n = 0;
        for (let i = 0; i < Math.min(r, len); i++) if (from[start + i * along] === want) n++;
        for (let i = 0; i < len; i++) {
          if (i + r < len && from[start + (i + r) * along] === want) n++;
          if (i > r && from[start + (i - r - 1) * along] === want) n--;
          to[start + i * along] = n ? want : 1 - want;
        }
      }
    };
    const pass = (src, want) => {
      const mid = new Uint8Array(src.length), out = new Uint8Array(src.length);
      run(src, mid, w, h, 1, w, want);
      run(mid, out, h, w, w, 1, want);
      return out;
    };
    return pass(pass(mask, 0), 1);
  }

  /* The corners of the largest thing in the mask, in photo pixels; null when it's empty. */
  function blob(map, T, r, w, h) {
    const sw = map.w, sh = map.h, n = sw * sh;
    const mask = opened(map.d.map(v => (v > T ? 1 : 0)), sw, sh, r);
    const seen = new Uint8Array(n), stack = new Int32Array(n);
    let best = null;
    for (let start = 0; start < n; start++) {
      if (seen[start] || !mask[start]) continue;
      seen[start] = 1;
      let top = 0, size = 0;
      stack[top++] = start;
      const c = [[0, 0, Infinity], [0, 0, -Infinity], [0, 0, -Infinity], [0, 0, Infinity]]; // x, y, score
      while (top) {
        const i = stack[--top], x = i % sw, y = (i / sw) | 0;
        size++;
        const px = x + 0.5, py = y + 0.5;
        if (px + py < c[0][2]) c[0] = [px, py, px + py];
        if (px - py > c[1][2]) c[1] = [px, py, px - py];
        if (px + py > c[2][2]) c[2] = [px, py, px + py];
        if (px - py < c[3][2]) c[3] = [px, py, px - py];
        const next = [x > 0 ? i - 1 : -1, x < sw - 1 ? i + 1 : -1, y > 0 ? i - sw : -1, y < sh - 1 ? i + sw : -1];
        for (const j of next) if (j >= 0 && !seen[j] && mask[j]) { seen[j] = 1; stack[top++] = j; }
      }
      if (!best || size > best.size) best = { size, c };
    }
    return best && best.c.map(p => [p[0] * w / sw, p[1] * h / sh]);
  }

  function shapeOf(quad) {
    return ((dist(quad[0], quad[1]) + dist(quad[3], quad[2])) / 2) / ((dist(quad[1], quad[2]) + dist(quad[0], quad[3])) / 2);
  }
  const near = (value, aim) => Math.abs(value / aim - 1) <= OPTS.shape;
  function areaOf(q) {
    let s = 0;
    for (let i = 0; i < 4; i++) { const a = q[i], b = q[(i + 1) % 4]; s += a[0] * b[1] - b[0] * a[1]; }
    return Math.abs(s) / 2;
  }
  const plausible = (quad, w, h) => !!quad && sound(quad) && areaOf(quad) >= OPTS.area * w * h && near(shapeOf(quad), CARD.w / CARD.h);

  /* The straight line through most of the points [u, v] (v against u): Theil-Sen, then least squares on the points
     within `tol` of it. Returns {a, b (v = a + b*u), inliers (their indexes)}, or null. */
  function robustLine(points, tol) {
    if (points.length < 2) return null;
    const slopes = [];
    for (let i = 0; i < points.length; i++) for (let j = i + 1; j < points.length; j++) {
      if (points[j][0] !== points[i][0]) slopes.push((points[j][1] - points[i][1]) / (points[j][0] - points[i][0]));
    }
    if (!slopes.length) return null;
    let b = median(slopes), a = median(points.map(p => p[1] - b * p[0]));
    const inliers = [];
    points.forEach((p, i) => { if (Math.abs(p[1] - a - b * p[0]) <= tol) inliers.push(i); });
    if (inliers.length >= 2) {
      let su = 0, sv = 0, suu = 0, suv = 0;
      for (const i of inliers) { const [u, v] = points[i]; su += u; sv += v; suu += u * u; suv += u * v; }
      const n = inliers.length, den = n * suu - su * su;
      if (Math.abs(den) > 1e-9) { b = (n * suv - su * sv) / den; a = (sv - b * su) / n; }
    }
    return { a, b, inliers };
  }

  /* How far a parabola through three values puts its peak from the middle one (-0.5 to 0.5). */
  function peak(a, b, c) {
    const den = a - 2 * b + c;
    return den < 0 ? clamp(0.5 * (a - c) / den, -0.5, 0.5) : 0;
  }

  /* The outermost strong edge along the side from p to q (inside of the card to the right of that direction), within
     `reach` pixels of it. Returns {line: [point, point], cover, rise (how many pixels the edge is spread over)}. */
  function fitSide(rgba, w, h, p, q, reach) {
    const len = dist(p, q), along = [(q[0] - p[0]) / len, (q[1] - p[1]) / len], into = [-along[1], along[0]];
    const sample = (x, y, out) => {
      x = clamp(x - 0.5, 0, w - 1); y = clamp(y - 0.5, 0, h - 1);
      const x0 = x | 0, y0 = y | 0, x1 = Math.min(x0 + 1, w - 1), y1 = Math.min(y0 + 1, h - 1), fx = x - x0, fy = y - y0;
      for (let c = 0; c < 3; c++) {
        const top = rgba[(y0 * w + x0) * 4 + c] * (1 - fx) + rgba[(y0 * w + x1) * 4 + c] * fx;
        const bottom = rgba[(y1 * w + x0) * 4 + c] * (1 - fx) + rgba[(y1 * w + x1) * 4 + c] * fx;
        out[c] += (top * (1 - fy) + bottom * fy) / 3;
      }
    };
    const R = Math.max(3, Math.round(reach)), n = 2 * R + 1;
    const colour = (u, s) => {
      const out = [0, 0, 0];
      for (const t of [-2, 0, 2]) sample(p[0] + along[0] * (u + t) + into[0] * s, p[1] + along[1] * (u + t) + into[1] * s, out);
      return out;
    };
    const step = (a, b) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
    const points = [], sharp = [], c = new Array(n + 3), g = new Float64Array(n);
    for (let i = 0; i < OPTS.samples; i++) {
      const u = len * (0.12 + 0.76 * i / (OPTS.samples - 1));
      for (let j = 0; j < n + 3; j++) c[j] = colour(u, -R - 1.5 + j);
      let max = 0;
      for (let j = 0; j < n; j++) { g[j] = step(c[j + 3], c[j]); if (g[j] > max) max = g[j]; }
      const least = Math.max(OPTS.edge, max / 2);
      for (let j = 1; j < n - 1; j++) {
        if (g[j] < least || g[j] < g[j - 1] || g[j] <= g[j + 1]) continue;
        const s = -R + j + peak(g[j - 1], g[j], g[j + 1]);
        points.push([u, s]);
        sharp.push(step(colour(u, s + 12), colour(u, s - 12)) / (g[j] / 3));
        break;
      }
    }
    const line = robustLine(points, Math.max(1.5, 0.0015 * len));
    if (!line) return { line: [p, q], cover: 0, rise: null };
    const at = u => [p[0] + along[0] * u + into[0] * (line.a + line.b * u), p[1] + along[1] * u + into[1] * (line.a + line.b * u)];
    return { line: [at(0), at(len)], cover: line.inliers.length / OPTS.samples, rise: median(line.inliers.map(i => sharp[i])) };
  }

  /* Each side of the quad fitted to the edge near it: the new quad and what each side found. */
  function fitQuad(rgba, w, h, quad, share) {
    const width = (dist(quad[0], quad[1]) + dist(quad[3], quad[2])) / 2;
    const sides = SIDES.map((_, i) => fitSide(rgba, w, h, quad[i], quad[(i + 1) % 4], share * width));
    const next = quadOf(sides.map(s => s.line));
    return { quad: next && sound(next) ? next : quad, sides };
  }

  /* How many of the quad's corners are rounded like a card's: going in along the corner's diagonal, the colour outside
     lasts for ROUND mm of each side (a 3 mm radius leaves 0.88). A printed frame's corners are square, or nearly. */
  function roundCorners(rgba, w, h, quad) {
    const P = toPhoto(quad);
    if (!P) return 0;
    const colour = (X, Y) => {
      const p = project(P, [X, Y]), out = [0, 0, 0];
      let n = 0;
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
        const x = Math.floor(p[0]) + i, y = Math.floor(p[1]) + j;
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        for (let c = 0; c < 3; c++) out[c] += rgba[(y * w + x) * 4 + c];
        n++;
      }
      return n ? out.map(v => v / n) : null;
    };
    const apart = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    let count = 0;
    for (let i = 0; i < 4; i++) {
      const at = v => colour(i === 0 || i === 3 ? v : CARD.w - v, i < 2 ? v : CARD.h - v);
      const out = at(-0.7), into = at(1.8);
      if (!out || !into) continue;
      const least = Math.max(12, apart(out, into) / 2);
      let v = -0.5;
      for (; v < 3; v += 0.05) { const c = at(v); if (c && apart(c, out) > least) break; }
      if (v >= OPTS.round[0] && v <= OPTS.round[1]) count++;
    }
    return count;
  }

  /* Whether a side of the quad lies along the photo's own edge, where a card's edge can't be told from the photo's. */
  function hugs(quad, w, h) {
    const m = OPTS.hug * Math.max(w, h);
    return [quad[0][1] < m && quad[1][1] < m, quad[1][0] > w - m && quad[2][0] > w - m, quad[2][1] > h - m && quad[3][1] > h - m, quad[3][0] < m && quad[0][0] < m];
  }

  /* The card's cut edge in a photo: {how: "background"|"guess"|"cropped"|"none", outer, turned (the card lies on its
     side), weak (sides with little to go on), rise, sure}. sure is false when the outline may not be the card's edge:
     the person is asked before anything is measured from it. "cropped" (the photo's own corners, for a photo of the
     card's shape with no sure card in it) is never sure. With "none", outer is only a place to start from. */
  function findCard(rgba, w, h) {
    const found = (how, first, share) => {
      const one = fitQuad(rgba, w, h, first, share), two = fitQuad(rgba, w, h, one.quad, 0.01);
      const rises = two.sides.map(s => s.rise).filter(v => v != null);
      const cover = two.sides.map((s, i) => Math.max(s.cover, one.sides[i].cover)), hug = hugs(two.quad, w, h);
      const ok = plausible(two.quad, w, h), round = ok ? roundCorners(rgba, w, h, two.quad) : 0;
      return {
        ok, round, cover: Math.min(...cover),
        // Sure only of an outline with a card's round corners, a clear edge all round, and table on every side.
        card: {
          how, outer: two.quad, turned: false, rise: rises.length ? median(rises) : null,
          weak: SIDES.filter((_, i) => cover[i] < OPTS.weak || hug[i]),
          sure: ok && round >= 3 && cover.every(c => c >= OPTS.sureCover) && !hug.includes(true),
        },
      };
    };
    const map = awayFromRim(rgba, w, h), tried = [];
    let turned = null, best = null;
    for (const T of [map.T, ...OPTS.masks]) for (const r of OPTS.openings) {
      const c = blob(map, T, r, w, h);
      if (!c || !sound(c) || areaOf(c) < OPTS.area * w * h) continue;
      if (tried.some(q => q.every((p, i) => dist(p, c[i]) < 3))) continue;
      tried.push(c);
      if (near(shapeOf(c), CARD.h / CARD.w)) { turned = turned || c; continue; }
      if (!plausible(c, w, h)) continue;
      // A round corner's furthest point lies 0.88 mm in from both sides: start from where the sides would meet, looking
      // only close by, then more widely (a line in the table near the card can be taken for its edge that way).
      const P = toPhoto(c), wide = [[-0.88, -0.88], [CARD.w + 0.88, -0.88], [CARD.w + 0.88, CARD.h + 0.88], [-0.88, CARD.h + 0.88]].map(p => project(P, p));
      for (const [start, reach] of [[wide, 0.012], [c, 0.04]]) {
        const got = found("background", start, reach);
        if (!got.ok) continue;
        if (got.card.sure) return got.card;
        if (!best || got.round > best.round || (got.round === best.round && got.cover > best.cover)) best = got;
      }
    }
    if (Math.abs((w / h) / (CARD.w / CARD.h) - 1) <= 0.03) {
      return { how: "cropped", outer: [[0, 0], [w, 0], [w, h], [0, h]], turned: false, weak: [], rise: null, sure: false };
    }
    if (best) return best.card;
    if (turned) return { how: "background", outer: turned, turned: true, weak: [], rise: null, sure: false };
    let bh = 0.8 * h, bw = bh * CARD.w / CARD.h;
    if (bw > 0.9 * w) { bw = 0.9 * w; bh = bw * CARD.h / CARD.w; }
    const x = (w - bw) / 2, y = (h - bh) / 2, box = [[x, y], [x + bw, y], [x + bw, y + bh], [x, y + bh]];
    const guess = found("guess", box, 0.12);
    return guess.ok && guess.cover >= OPTS.guessCover ? guess.card : { how: "none", outer: box, turned: false, weak: [], rise: null, sure: false };
  }

  /* ---------- finding the printed frame ---------- */

  /* The frame in the straightened card: {inner (a quad in card mm), axes: {x, y}, missing: [sides], doubt: [sides]}.
     A side in doubt has a line that may well not be the printed frame: no ratio from it until the person says so. */
  function findInner(flat) {
    const { s, m } = FLAT, data = flat.data, W = flat.w;
    const x0 = m * s, y0 = m * s, cw = CARD.w * s, ch = CARD.h * s;
    const FIRST = 12, LAST = 240, POS = 80, DEEP = 260;
    // flat pixel index of depth d (inwards from the card's edge) at position u along the side
    const pixel = [
      (u, d) => (y0 + d) * W + x0 + u,
      (u, d) => (y0 + u) * W + x0 + cw - 1 - d,
      (u, d) => (y0 + ch - 1 - d) * W + x0 + u,
      (u, d) => (y0 + u) * W + x0 + d,
    ];
    const lines = SIDES.map((_, side) => {
      const len = side % 2 ? ch : cw, at = [], steps = [], mid = len / 2;
      for (let t = 0; t < POS; t++) {
        const u = Math.round(len * (0.15 + 0.7 * t / (POS - 1)));
        const prof = new Float64Array((DEEP + 1) * 3), step = new Float64Array(DEEP - 4);
        for (let d = 0; d <= DEEP; d++) for (let o = -3; o <= 3; o++) {
          const i = pixel[side](u + o, d) * 4;
          for (let c = 0; c < 3; c++) prof[d * 3 + c] += data[i + c] / 7;
        }
        for (let k = 4; k < DEEP - 4; k++) {
          let best = 0;
          for (let c = 0; c < 3; c++) {
            let after = 0, before = 0;
            for (let j = 1; j <= 4; j++) { after += prof[(k + j) * 3 + c]; before += prof[(k - j) * 3 + c]; }
            best = Math.max(best, Math.abs(after - before) / 4);
          }
          step[k] = best;
        }
        at.push(u); steps.push(step);
      }
      const slopes = [];
      for (let i = -6; i <= 6; i++) slopes.push(i * 0.0025);
      const rows = [];
      for (let k = FIRST; k <= LAST; k++) {
        let best = { cover: 0, mean: 0, k, slope: 0 };
        for (const slope of slopes) {
          let n = 0, sum = 0;
          for (let t = 0; t < POS; t++) {
            const v = steps[t][Math.round(k + slope * (at[t] - mid))];
            if (v >= OPTS.frameStep) n++;
            sum += v;
          }
          const cover = n / POS, mean = sum / POS;
          if (cover >= OPTS.frameCover && (best.cover < OPTS.frameCover || mean > best.mean)) best = { cover, mean, k, slope };
          else if (best.cover < OPTS.frameCover && cover > best.cover) best = { cover, mean, k, slope };
        }
        rows.push(best);
      }
      // Each run of depths with a line: its strongest depth.
      const runs = [];
      for (let i = 0; i < rows.length; i++) {
        if (rows[i].cover < OPTS.frameCover) continue;
        let top = rows[i];
        for (; i < rows.length && rows[i].cover >= OPTS.frameCover; i++) if (rows[i].mean > top.mean) top = rows[i];
        runs.push(top);
      }
      if (!runs.length) return null;
      // A line under 1 mm in is more often the card's own thickness, its shadow or a bevel: take the next one, if there is one near.
      const deeper = runs.find(r => r.k >= OPTS.thin * s && r.k <= 5 * s);
      const thin = runs[0].k < OPTS.thin * s, pick = thin && deeper ? deeper : runs[0];
      const points = [];
      for (let t = 0; t < POS; t++) {
        const step = steps[t], centre = Math.round(pick.k + pick.slope * (at[t] - mid));
        let k = -1;
        for (let j = Math.max(5, centre - 6); j <= Math.min(DEEP - 6, centre + 6); j++) if (k < 0 || step[j] > step[k]) k = j;
        // the boundary lies half a pixel past the first of the two depths that see it whole
        if (step[k] >= OPTS.frameStep) points.push([at[t], k + peak(step[k - 1], step[k], step[k + 1]) + 0.5]);
      }
      const line = robustLine(points, Math.max(1.5, 0.0015 * len));
      return line && { a: line.a, b: line.b, mid: line.a + line.b * mid, len, thin };
    });
    const missing = [], axes = { x: true, y: true };
    for (const [axis, one, two] of [["x", 3, 1], ["y", 0, 2]]) {
      if (!lines[one] && !lines[two]) axes[axis] = false;
      else for (const i of [one, two]) if (!lines[i]) missing.push(SIDES[i]);
    }
    const doubt = new Set();
    for (const [one, two] of [[3, 1], [0, 2]]) {
      const a = lines[one], b = lines[two];
      for (const i of [one, two]) if (lines[i] && lines[i].thin) doubt.add(SIDES[i]);
      if (!a || !b) continue;
      const least = Math.min(a.mid, b.mid) / s, sum = (a.mid + b.mid) / s;
      if (sum < OPTS.narrow) { doubt.add(SIDES[one]); doubt.add(SIDES[two]); }
      else if (100 * (1 - least / sum) > OPTS.uneven) doubt.add(SIDES[a.mid < b.mid ? one : two]);
    }
    const depth = (i, u) => {
      const own = lines[i], opposite = lines[(i + 2) % 4];
      if (own) return (own.a + own.b * u) / s;
      return opposite ? opposite.mid / s : 3;
    };
    const end = i => {
      const len = i % 2 ? ch : cw, a = depth(i, 0), b = depth(i, len), L = len / s;
      return [
        [[0, a], [L, b]],
        [[CARD.w - a, 0], [CARD.w - b, L]],
        [[0, CARD.h - a], [L, CARD.h - b]],
        [[a, 0], [b, L]],
      ][i];
    };
    return { inner: quadOf([0, 1, 2, 3].map(end)), axes, missing: SIDES.filter(x => missing.includes(x)), doubt: SIDES.filter(x => doubt.has(x)) };
  }

  /* The frame lines 3 mm in, for when there's nothing to go on. */
  const defaultInner = () => [[3, 3], [CARD.w - 3, 3], [CARD.w - 3, CARD.h - 3], [3, CARD.h - 3]];

  /* The printed frame for a card edge already placed: inner in photo pixels, plus axes, missing, doubt and the flat picture. */
  function findFrame(rgba, w, h, outer) {
    const flat = warp(rgba, w, h, outer), f = findInner(flat), P = toPhoto(outer);
    return { inner: (f.inner || defaultInner()).map(p => project(P, p)), axes: f.axes, missing: f.missing, doubt: f.doubt, flat };
  }

  const axisOf = side => side === "left" || side === "right" ? "x" : "y";

  /* What a frame search found, under the person's own "No printed border" answers (chosen: {x?, y?}, true = it has
     one), which stand over every later search. An axis found without a border has only stand-in lines, so both count
     as missing should the person say there is one. */
  function withChoices(found, chosen = {}) {
    return {
      axes: { x: chosen.x ?? found.axes.x, y: chosen.y ?? found.axes.y },
      missing: SIDES.filter(s => found.missing.includes(s) || !found.axes[axisOf(s)]),
      doubt: [...found.doubt],
    };
  }

  /* The sides among these that there's something to say about: those whose border is switched on. */
  const openSides = (axes, sides) => sides.filter(s => axes[axisOf(s)]);

  /* Everything a photo shows. A card lying on its side is reported (turned) without looking for its frame. */
  function detect(rgba, w, h) {
    const card = findCard(rgba, w, h);
    if (card.turned) return { ...card, inner: null, axes: { x: true, y: true }, missing: [], doubt: [], flat: null };
    return { ...card, ...findFrame(rgba, w, h, card.outer) };
  }

  root.BinderCentering = {
    SIDES, homography, project, toCard, toPhoto, sound, moveCorner, moveEdge, handleAt, localScale, nudge,
    pxPerMm, warp, measure, edgeKnown, edgeSet, lineOk, usableAxes, settled, sidesOf, ratios, findFrame, withChoices, openSides, detect,
  };
})(window);
