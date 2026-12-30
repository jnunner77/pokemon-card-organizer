/* Check centering: what a photo shows of a card's wear. It works on the straightened card (BinderCentering's FLAT:
   20 px per mm with 3 mm of the photo around it) and looks for whitening along the edges and on the corners, corners
   blunter than the others, and thin light lines on plain colour. Every threshold here is our own. Plain arithmetic on
   pixel arrays, so the tests load it the way the page does.
   A plain script: the page uses window.BinderCardWear. */
(function (root) {
  "use strict";

  const S = 20, M = 3, CARD = { w: 63, h: 88 };
  const X0 = M * S, Y0 = M * S, CW = CARD.w * S, CH = CARD.h * S;
  const WHITE = [235, 235, 230];
  const EDGES = ["top", "right", "bottom", "left"];
  const CORNERS = [
    { name: "top left", sx: -1, sy: -1, edges: [["top", false], ["left", false]] },
    { name: "top right", sx: 1, sy: -1, edges: [["top", true], ["right", false]] },
    { name: "bottom right", sx: 1, sy: 1, edges: [["bottom", true], ["right", true]] },
    { name: "bottom left", sx: -1, sy: 1, edges: [["bottom", false], ["left", true]] },
  ];
  /* contrast: how far the border must be from white to judge it; share and slack: the whitening test; deep: depths
     looked at along an edge (flat pixels); pale: positions of an edge too light to judge before it's said; rays: per corner; blunt: how much shorter a corner's radius must be (px). */
  const OPTS = { contrast: 90, share: 0.35, slack: 20, deep: [3, 18], rays: 40, blunt: [8, 16], few: 8, low: 14, pale: S, blur: 0.4, bright: 0.04, angle: 0.06 };

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const median = list => { const a = list.slice().sort((x, y) => x - y), n = a.length; return n ? (n % 2 ? a[(n - 1) / 2] : (a[n / 2 - 1] + a[n / 2]) / 2) : NaN; };
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const dist3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const fromWhite = c => dist3(c, WHITE);

  function pixel(flat, x, y) {
    const i = (y * flat.w + x) * 4, d = flat.data;
    return [d[i], d[i + 1], d[i + 2], d[i + 3]];
  }

  /* The median colour of pixels, or null when too few of them are in the photo. */
  function medianColour(pixels) {
    const seen = pixels.filter(p => p[3] > 0);
    if (seen.length < Math.max(1, pixels.length / 2)) return null;
    return [0, 1, 2].map(c => median(seen.map(p => p[c])));
  }

  /* Whether a pixel has lost the border's colour towards white. ref: the border around it. */
  function whitened(flat, x, y, ref, D) {
    const i = (y * flat.w + x) * 4, d = flat.data;
    if (!d[i + 3]) return false;
    let dot = 0;
    for (let c = 0; c < 3; c++) dot += (d[i + c] - ref[c]) * (WHITE[c] - ref[c]);
    const f = dot / (D * D);
    if (f < OPTS.share) return false;
    let off = 0;
    for (let c = 0; c < 3; c++) { const v = d[i + c] - ref[c] - f * (WHITE[c] - ref[c]); off += v * v; }
    return Math.sqrt(off) <= OPTS.share * D + OPTS.slack;
  }

  /* Flat pixel of a side at position u along it and depth v inwards from the card's edge (negative is outside). */
  const AT = {
    top: (u, v) => [X0 + u, Y0 + v],
    right: (u, v) => [X0 + CW - 1 - v, Y0 + u],
    bottom: (u, v) => [X0 + u, Y0 + CH - 1 - v],
    left: (u, v) => [X0 + v, Y0 + u],
  };
  const lengthOf = side => side === "top" || side === "bottom" ? CW : CH;

  /* How wide the printed border is at the middle of a side, in mm. */
  function borderAt(innerMm, side) {
    const i = EDGES.indexOf(side), p = innerMm[i], q = innerMm[(i + 1) % 4];
    if (side === "top" || side === "bottom") {
      const y = p[1] + (q[1] - p[1]) * ((CARD.w / 2 - p[0]) / (q[0] - p[0]));
      return side === "top" ? y : CARD.h - y;
    }
    const x = p[0] + (q[0] - p[0]) * ((CARD.h / 2 - p[1]) / (q[1] - p[1]));
    return side === "left" ? x : CARD.w - x;
  }

  /* The depths (flat pixels) a side's own colour is read at. */
  function refDepths(innerMm, axes, side) {
    const on = side === "left" || side === "right" ? axes.x : axes.y, width = on ? borderAt(innerMm, side) : null;
    if (width == null || width < 0.9 || width >= 2) return [20, 36];
    const from = Math.round(Math.max(0.4, width - 0.5) * S);
    return [from, Math.max(from + 1, Math.round((width - 0.2) * S))];
  }

  /* The border's colour around position u: the median over 60 px either side. */
  function refAt(flat, side, u, depths) {
    const pixels = [], len = lengthOf(side);
    for (let a = Math.max(0, u - 60); a <= Math.min(len - 1, u + 60); a += 2) {
      for (let v = depths[0]; v <= depths[1]; v += 2) pixels.push(pixel(flat, ...AT[side](a, v)));
    }
    return medianColour(pixels);
  }

  const boxMm = (side, u0, u1, depth) => {
    const at = u0 / S, len = (u1 - u0) / S;
    if (side === "top") return { x: at, y: 0, w: len, h: depth };
    if (side === "bottom") return { x: at, y: CARD.h - depth, w: len, h: depth };
    if (side === "left") return { x: 0, y: at, w: depth, h: len };
    return { x: CARD.w - depth, y: at, w: depth, h: len };
  };

  function checkEdge(flat, side, depths, unsure) {
    const len = lengthOf(side), from = 5 * S, to = len - 5 * S, place = `${side} edge`;
    const [shallow, deep] = OPTS.deep;
    const flagged = [];
    let ref = null, pale = 0;
    for (let u = from; u < to; u++) {
      if ((u - from) % 10 === 0) ref = refAt(flat, side, u + 5, depths);
      if (!ref) continue;
      const D = fromWhite(ref);
      if (D < OPTS.contrast) { pale++; continue; }
      const white = v => whitened(flat, ...AT[side](u, v), ref, D);
      let run = 0, last = -1, count = 0;
      for (let v = shallow; v <= deep; v++) {
        if (white(v)) { run++; count++; if (run >= 3 && (last >= 0 || v - run + 1 <= 8)) last = v; }
        else if (last >= 0) break;
        else run = 0;
      }
      if (last < 0) continue;
      let beyond = 0;
      for (let v = 20; v <= 30; v++) if (white(v)) beyond++;
      flagged.push({ u, depth: (last + 1) / S, full: count === deep - shallow + 1 && beyond > 5 });
    }
    if (pale > OPTS.pale) unsure.push({ place, why: "too light to check" });
    if (!flagged.length) return null;
    // the table just outside: when it is as light as whitening, a misplaced edge can't be told from wear
    const outside = [];
    for (let u = from; u < to; u += 8) for (let v = -50; v <= -16; v += 4) outside.push(pixel(flat, ...AT[side](u, v)));
    const table = medianColour(outside);
    const whole = flagged.length > (to - from) * 0.7;
    if (whole && table && dist3(table, WHITE) < 60) {
      unsure.push({ place, why: "the table shows past the edge" });
      return null;
    }
    // wear is patchy: a light line all along is more often how the border is printed, or the edge set a little out
    if (whole) unsure.push({ place, why: "light all along, which may be how it's printed" });
    const runs = [];
    for (const f of flagged) {
      const run = runs[runs.length - 1];
      if (run && f.u - run.to - 1 <= 10) { run.to = f.u; run.n++; run.full += Number(f.full); run.depth = Math.max(run.depth, f.depth); }
      else runs.push({ from: f.u, to: f.u, n: 1, full: Number(f.full), depth: f.depth });
    }
    const kept = runs.filter(r => r.to - r.from + 1 >= 8);
    const glare = kept.filter(r => r.full > r.n * 0.6);
    if (glare.length) unsure.push({ place, why: "glare" });
    const worn = kept.filter(r => !glare.includes(r));
    if (!worn.length) return null;
    const mm = worn.reduce((sum, r) => sum + r.to - r.from + 1, 0) / S, depth = Math.max(...worn.map(r => r.depth));
    const level = mm >= 20 || (depth >= 0.9 && mm >= 5) ? 3 : mm >= 6 || (depth >= 0.6 && mm >= 1.5) ? 2 : 1;
    return {
      id: `edge:${side}`, place, kind: "whitening", level, mm, counts: !whole && pale <= OPTS.pale,
      marks: worn.map(r => boxMm(side, r.from, r.to + 1, r.depth)),
    };
  }

  /* One corner: where its outline runs (the radius on each ray from the arc's centre, 3 mm in from both edges),
     and what has whitened just inside it. */
  function readCorner(flat, corner, depths) {
    const { sx, sy } = corner;
    const tipX = sx < 0 ? X0 : X0 + CW, tipY = sy < 0 ? Y0 : Y0 + CH;
    const cx = tipX - sx * 3 * S, cy = tipY - sy * 3 * S;
    const outside = [];
    for (let a = 10; a <= 46; a += 2) for (let b = 10; b <= 46; b += 2) {
      outside.push(pixel(flat, tipX + sx * a - (sx < 0 ? 1 : 0), tipY + sy * b - (sy < 0 ? 1 : 0)));
    }
    const table = medianColour(outside);
    const refs = corner.edges.map(([side, far]) => refAt(flat, side, far ? lengthOf(side) - 5 * S : 5 * S, depths[side])).filter(Boolean);
    if (!refs.length) return { place: `${corner.name} corner`, why: "use a dark, plain surface" };
    const ref = [0, 1, 2].map(c => refs.reduce((sum, r) => sum + r[c], 0) / refs.length);
    const light = outside.filter(p => p[3] && dist3(p, WHITE) < 60).length;
    if (!table || light > outside.length * 0.2) return { place: `${corner.name} corner`, why: "use a dark, plain surface" };
    const least = Math.max(25, dist3(table, ref) / 2), radius = [];
    for (let i = 0; i < OPTS.rays; i++) {
      const t = (i + 0.5) * Math.PI / 2 / OPTS.rays, dx = sx * Math.cos(t), dy = sy * Math.sin(t);
      let found = null, run = 0;
      for (let r = Math.round(4.3 * S); r > 20 && found == null; r--) {
        const p = pixel(flat, Math.floor(cx + dx * r), Math.floor(cy + dy * r));
        if (p[3] && dist3(p, table) >= least) { if (++run === 2) found = r + 1; } else run = 0;
      }
      radius.push(found ?? 20);
    }
    const D = fromWhite(ref);
    let area = 0;
    const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    if (D >= OPTS.contrast) {
      for (let a = 0; a < 3 * S + 30; a++) for (let b = 0; b < 3 * S + 30; b++) {
        const dx = a + 0.5, dy = b + 0.5, r = Math.hypot(dx, dy);
        const x = Math.floor(cx + sx * dx), y = Math.floor(cy + sy * dy);
        const edge = radius[clamp(Math.floor(Math.atan2(dy, dx) / (Math.PI / 2) * OPTS.rays), 0, OPTS.rays - 1)];
        if (r > edge - 2 || r < edge - 20 || !whitened(flat, x, y, ref, D)) continue;
        area++;
        const mx = x / S - M, my = y / S - M;
        box.x0 = Math.min(box.x0, mx); box.y0 = Math.min(box.y0, my); box.x1 = Math.max(box.x1, mx + 1 / S); box.y1 = Math.max(box.y1, my + 1 / S);
      }
    }
    const middle = median(radius.slice(Math.floor(OPTS.rays / 3), Math.ceil(OPTS.rays * 2 / 3)));
    return { area: area / (S * S), box, middle, pale: D < OPTS.contrast, tip: { x: sx < 0 ? 0 : CARD.w - 3, y: sy < 0 ? 0 : CARD.h - 3, w: 3, h: 3 } };
  }

  function checkCorners(flat, depths, unsure) {
    const read = CORNERS.map(c => readCorner(flat, c, depths)), findings = [];
    const edges = new Set(unsure.map(x => x.place)); // a corner next to an edge that can't be judged is only a possible one
    const radii = read.filter(r => r.middle != null).map(r => r.middle), usual = radii.length ? median(radii) : null;
    read.forEach((r, i) => {
      const name = CORNERS[i].name, place = `${name} corner`, slug = name.replace(" ", "-");
      if (r.why) return void unsure.push(r);
      if (r.pale) unsure.push({ place, why: "too light to check" });
      if (r.area >= 0.08) {
        findings.push({
          id: `corner:${slug}`, place, kind: "whitening", level: r.area < 0.5 ? 1 : r.area < 2 ? 2 : 3, mm: null, area: r.area,
          counts: !CORNERS[i].edges.some(([side]) => edges.has(`${side} edge`)),
          marks: [{ x: r.box.x0, y: r.box.y0, w: r.box.x1 - r.box.x0, h: r.box.y1 - r.box.y0 }],
        });
      }
      const short = usual - r.middle;
      if (short >= OPTS.blunt[0]) {
        findings.push({ id: `blunt:${slug}`, place, kind: "blunt", level: short >= OPTS.blunt[1] ? 2 : 1, mm: short / S, counts: true, marks: [r.tip] });
      }
    });
    return findings;
  }

  /* Thin light lines on plain colour that don't run with the card's printed lines: only possible marks. */
  function surfaceMarks(flat) {
    const w = flat.w >> 1, h = flat.h >> 1, luma = new Float32Array(w * h), mask = new Uint8Array(w * h), d = flat.data;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let sum = 0;
      for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        const i = ((y * 2 + b) * flat.w + x * 2 + a) * 4;
        sum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      }
      luma[y * w + x] = sum / 4;
    }
    const half = S / 2, x0 = (M + 2) * half, y0 = (M + 2) * half, x1 = (M + CARD.w - 2) * half, y1 = (M + CARD.h - 2) * half;
    for (let ty = y0; ty < y1; ty += 25) for (let tx = x0; tx < x1; tx += 25) {
      const tile = [];
      for (let y = ty; y < Math.min(ty + 25, y1); y++) for (let x = tx; x < Math.min(tx + 25, x1); x++) tile.push(luma[y * w + x]);
      const mid = median(tile);
      if (median(tile.map(v => Math.abs(v - mid))) > 4) continue;
      for (let y = ty; y < Math.min(ty + 25, y1); y++) for (let x = tx; x < Math.min(tx + 25, x1); x++) {
        if (luma[y * w + x] >= mid + 25) mask[y * w + x] = 1;
      }
    }
    const found = [], stack = [];
    for (let start = 0; start < mask.length; start++) {
      if (mask[start] !== 1) continue;
      mask[start] = 2;
      stack.push(start);
      const xs = [], ys = [];
      while (stack.length) {
        const i = stack.pop(), x = i % w, y = (i / w) | 0;
        xs.push(x); ys.push(y);
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const j = i + dy * w + dx;
          if (mask[j] === 1) { mask[j] = 2; stack.push(j); }
        }
      }
      const n = xs.length;
      if (n < 20) continue;
      const mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n;
      let xx = 0, yy = 0, xy = 0;
      for (let i = 0; i < n; i++) { const a = xs[i] - mx, b = ys[i] - my; xx += a * a / n; yy += b * b / n; xy += a * b / n; }
      const spread = Math.hypot((xx - yy) / 2, xy), major = (xx + yy) / 2 + spread, minor = Math.max(0, (xx + yy) / 2 - spread);
      const length = Math.sqrt(12 * major + 1), width = Math.sqrt(12 * minor + 1);
      if (length < 3 * half || width > 0.5 * half || length < 4 * width) continue;
      const angle = Math.abs(0.5 * Math.atan2(2 * xy, xx - yy)) * 180 / Math.PI;
      if (angle < 2 || angle > 88) continue;
      const bx = Math.min(...xs) / half - M, by = Math.min(...ys) / half - M;
      found.push({
        id: `mark:${Math.round(mx / half - M)}-${Math.round(my / half - M)}`, place: "surface", kind: "mark", level: 1, mm: length / half, counts: false,
        marks: [{ x: bx, y: by, w: (Math.max(...xs) + 1) / half - M - bx, h: (Math.max(...ys) + 1) / half - M - by }],
      });
    }
    return found.sort((a, b) => b.mm - a.mm).slice(0, 5);
  }

  /* What would make the photo's answer unreliable. */
  function quality(flat, pxPerMm, rise, outer) {
    const out = [];
    if (pxPerMm < OPTS.low) out.push("the card is small in this photo: move closer");
    if (rise != null && rise / pxPerMm > OPTS.blur) out.push("looks blurry");
    let bright = 0;
    for (let y = Y0; y < Y0 + CH; y++) for (let x = X0; x < X0 + CW; x++) {
      const i = (y * flat.w + x) * 4;
      if (flat.data[i] >= 250 && flat.data[i + 1] >= 250 && flat.data[i + 2] >= 250) bright++;
    }
    if (bright > OPTS.bright * CW * CH) out.push("very bright areas: glare or a sleeve can hide or fake wear");
    if (outer) {
      const lengths = [0, 1, 2, 3].map(i => dist(outer[i], outer[(i + 1) % 4]));
      const off = (a, b) => Math.abs(a - b) / Math.max(a, b) > OPTS.angle;
      if (off(lengths[0], lengths[2]) || off(lengths[1], lengths[3])) out.push("taken at an angle");
    }
    return out;
  }

  /* flat: the straightened card; innerMm: the printed frame as a quad in card mm; axes: which of its borders exist;
     pxPerMm and rise: how sharp the photo is; outer: the card's quad in the photo. Returns {findings, unsure:
     [{place, why}], quality: [text], checked (false: too few pixels to say anything)}. A finding is {id, place,
     kind: "whitening"|"blunt"|"mark", level (1-3), mm, marks: [{x, y, w, h} in mm], counts}. counts is false for what
     may well not be wear: it's listed, and counts only once the person gives it a severity. */
  function check({ flat, innerMm, axes = { x: true, y: true }, pxPerMm, rise = null, outer = null }) {
    const notes = quality(flat, pxPerMm, rise, outer);
    if (pxPerMm < OPTS.few) return { findings: [], unsure: [], quality: ["too few pixels to check wear", ...notes.slice(1)], checked: false };
    const unsure = [], depths = Object.fromEntries(EDGES.map(side => [side, refDepths(innerMm, axes, side)]));
    const findings = [
      ...EDGES.map(side => checkEdge(flat, side, depths[side], unsure)).filter(Boolean),
      ...checkCorners(flat, depths, unsure),
      ...surfaceMarks(flat),
    ];
    return { findings, unsure, quality: notes, checked: true };
  }

  root.BinderCardWear = { OPTS, CORNERS, EDGES, check };
})(window);
