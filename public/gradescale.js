/* Check centering: what PSA, TAG, CGC, BGS, SGC and ACE publish about centering, the best grade a measurement allows
   at each, and the binder's own estimate of a grade range once wear is counted in. No grader publishes measurements
   for wear, so that part is ours. Plain data and arithmetic, so the tests load it the way the page does.
   A plain script: the page uses window.BinderGradeScale. */
(function (root) {
  "use strict";

  /* When the figures were read. */
  const AS_OF = "2026-12-30";
  /* A photo can't prove a card is exactly 50/50, so a limit of 50 accepts up to 50 + EVEN. Our choice; the page says so. */
  const EVEN = 1;

  /* rows(...[label, n, front, back]): front/back are the limits for the larger share, null when not published. */
  const rows = (...list) => list.map(([label, n, f, b, extra]) => ({ label, n, f, b, ...extra }));
  const sports = { sports: true };

  const SECOND_HAND = "Second-hand (blakecrosley.com, quoting the graders)";

  /* Best rows first. */
  const GRADERS = [
    {
      id: "PSA", source: "GameStop's copy of PSA's standards",
      rows: rows(["10", 10, 55, 75], ["9", 9, 60, 90], ["8", 8, 65, 90], ["7", 7, 70, 90], ["6", 6, 80, 90], ["5", 5, 85, 90],
        ["4", 4, 85, 90], ["3", 3, 90, 90], ["2", 2, 90, 90], ["1.5", 1.5, 90, 90], ["1", 1, null, null]),
      notes: ["PSA may allow about 5% on the front for 7 and up, at its discretion.", "PSA half grades have no centering figures of their own."],
    },
    {
      id: "TAG", source: "Pristine and score bands from TAG (official), the other limits second-hand",
      rows: rows(["Pristine 10", 10, 51, 52], ["Gem Mint 10", 10, 55, 65], ["9", 9, 60, 75], ["8.5", 8.5, 62.5, 85], ["8", 8, 65, 95],
        ["7.5", 7.5, 67.5, null], ["7", 7, 70, null], ["6.5", 6.5, 72.5, null], ["6", 6, 75, null], ["5.5", 5.5, 77.5, null],
        ["5", 5, 80, null], ["4.5", 4.5, 82.5, null], ["4", 4, 85, null], ["3.5", 3.5, 87.5, null], ["3", 3, 90, null],
        ["2.5", 2.5, 92.5, null], ["2", 2, 95, null], ["1.5", 1.5, 98.33, null], ["1", 1, null, null]),
      notes: ["TAG has no 9.5.", "Below 8 the back only needs a sliver of border."],
    },
    {
      id: "CGC", source: SECOND_HAND,
      rows: rows(["Pristine 10", 10, 50, null], ["Gem Mint 10", 10, 55, 75], ["9", 9, 60, 90, sports], ["8", 8, 65, null, sports],
        ["7.5", 7.5, 65, null, sports], ["7", 7, 70, null, sports], ["6", 6, 75, null, sports], ["4.5", 4.5, 85, null, sports],
        ["3.5", 3.5, 90, null]),
      under: { label: "under 3.5", n: 3, none: true },
      notes: ["* CGC gives these figures for sports cards only. It publishes no ratio for trading card games below Gem Mint 10. Its 3.5 figure names no card type.", "CGC no longer gives subgrades."],
    },
    {
      id: "BGS", source: SECOND_HAND,
      rows: rows(["10", 10, 50, 60], ["9.5", 9.5, 55, 60, { oneEven: true }], ["9", 9, 55, 70], ["8", 8, 60, 80], ["7", 7, 65, 90],
        ["6", 6, 70, 95], ["5", 5, 75, 95], ["4", 4, 80, 100], ["3", 3, 85, 100], ["2", 2, 90, 100], ["1", 1, null, null]),
      notes: ["This is the centering subgrade. BGS's overall grade isn't an average, and is rarely more than two half-steps above the lowest subgrade.", "Half grades 8.5 and below aren't published."],
    },
    {
      id: "SGC", source: SECOND_HAND,
      rows: rows(["Pristine 10", 10, 50, null], ["Gem 10", 10, 55, null], ["9", 9, 60, null], ["8.5", 8.5, 65, null], ["8", 8, 65, null],
        ["7.5", 7.5, 70, null], ["7", 7, 70, null], ["6", 6, 75, null], ["5", 5, 80, null], ["4", 4, 85, null], ["3", 3, 90, null],
        ["2", 2, 90, null], ["1.5", 1.5, 90, null], ["1", 1, null, null]),
      notes: ["SGC publishes no back figure, and none for 9.5."],
    },
    {
      id: "ACE", source: "ACE's grading scale (official)", strict: true,
      rows: rows(["10", 10, 60, 60], ["9", 9, 65, 70], ["8", 8, 70, 75], ["7", 7, 75, 80], ["6", 6, 80, 80], ["5", 5, 80, 80],
        ["4", 4, 80, 80], ["3", 3, 85, 85], ["2", 2, 85, 85], ["1", 1, null, null]),
      notes: ["ACE gives one figure for a 10 (used here for both sides) and only whole grades. Its figures must be bettered, so 60/40 misses a 10.", "ACE may add an OC mark when centering is 2 or more grades below the rest.", "1 is ACE's lowest grade, so its 85/85 for it isn't applied as a limit."],
    },
  ];

  const byId = id => GRADERS.find(g => g.id === id);
  const AXES = ["x", "y"];
  const SIDES = ["front", "back"];

  /* The shares a grader has a figure for: [{side, axis, share}]. */
  function measured(grader, shares) {
    const out = [];
    for (const side of SIDES) {
      const key = side === "front" ? "f" : "b";
      if (!grader.rows.some(r => r[key] != null)) continue;
      for (const axis of AXES) {
        const share = shares[side]?.[axis];
        if (share != null) out.push({ side, axis, share, bigger: shares[side].bigger?.[axis] });
      }
    }
    return out;
  }

  const misses = (grader, share, limit) => {
    if (limit == null) return false;
    const top = limit === 50 ? 50 + EVEN : limit;
    return grader.strict ? share >= top : share > top;
  };

  /* The directions this grader has a figure for that have no share, front first. */
  function unmeasured(grader, shares) {
    const out = [];
    for (const side of SIDES) {
      const key = side === "front" ? "f" : "b";
      if (!grader.rows.some(r => r[key] != null)) continue;
      for (const axis of AXES) if (shares[side]?.[axis] == null) out.push({ side, axis });
    }
    return out;
  }
  const AXIS_NAME = { x: "left/right", y: "top/bottom" };
  function unmeasuredText(list) {
    return SIDES.map(side => {
      const axes = list.filter(u => u.side === side).map(u => u.axis);
      return !axes.length ? "" : axes.length === AXES.length ? `the ${side}` : `the ${side}, ${AXIS_NAME[axes[0]]}`;
    }).filter(Boolean).join("; ");
  }

  /* What stops the measurement getting row i: it must meet its limits and every lower row's. */
  function fails(grader, table, checks, i) {
    const out = [];
    for (const c of checks) {
      const key = c.side === "front" ? "f" : "b";
      const limit = table.slice(i).map(r => r[key]).find(v => misses(grader, c.share, v));
      if (limit != null) out.push({ ...c, limit });
    }
    const even = table[i].oneEven && checks.filter(c => c.side === "front");
    if (even && even.length === 2 && even.every(c => misses(grader, c.share, 50)) && !out.some(f => f.side === "front")) {
      const worst = even[0].share > even[1].share ? even[0] : even[1];
      out.push({ ...worst, limit: 50 });
    }
    return out;
  }

  function gradeOn(grader, table, shares) {
    const checks = measured(grader, shares);
    if (!checks.length) return null;
    let i = table.findIndex((_, k) => !fails(grader, table, checks, k).length);
    if (i < 0) i = table.length;
    const row = i < table.length ? table[i] : grader.under;
    const better = i > 0 ? i - 1 : null;
    return { row, heldBy: better == null ? [] : fails(grader, table, checks, better), unmeasured: unmeasured(grader, shares) };
  }

  /* shares = {front: {x, y, bigger?} | null, back: {x, y, bigger?} | null} of the larger share per axis (or null);
     bigger: {x, y} names the wider border. Returns {row, heldBy: what misses the next better row, unmeasured}, or null
     when nothing this grader has a figure for was measured. A direction with no share holds nothing back: BGS's 9.5 asks
     for one exact direction only when both front ones were measured. */
  function centeringGrade(id, shares) {
    const grader = byId(id);
    return gradeOn(grader, grader.rows, shares);
  }

  /* The grade with every share better, and worse, by its tolerance: {best, worst} rows, or null. */
  function centeringRange(id, shares, tols) {
    const shift = sign => Object.fromEntries(SIDES.map(side => [side, shares[side] && Object.fromEntries(AXES.map(a => {
      const v = shares[side][a];
      return [a, v == null ? null : Math.max(50, v + sign * (tols[side]?.[a] || 0))];
    }))]));
    const best = centeringGrade(id, shift(-1)), worst = centeringGrade(id, shift(1));
    return best && { best: best.row, worst: worst.row };
  }

  /* PSA's leeway: the better row that 5 more points on the front would reach (7 and up), or null. */
  function leeway(shares) {
    const psa = byId("PSA"), now = gradeOn(psa, psa.rows, shares);
    if (!now) return null;
    const wide = psa.rows.map(r => r.n >= 7 && r.f != null ? { ...r, f: r.f + 5 } : r);
    const then = gradeOn(psa, wide, shares);
    return then.row.n > now.row.n ? psa.rows.find(r => r.label === then.row.label) : null;
  }

  /* Our own reading of wear findings (levels: 1 slight, 2 moderate, 3 heavy) as a grade range, for every grader. */
  function wearBand(levels) {
    const n = l => levels.filter(v => v === l).length, slight = n(1), moderate = n(2), heavy = n(3);
    if (heavy >= 2) return { lo: 1, hi: 3 };
    if (moderate >= 4 || heavy) return { lo: 2, hi: 5 };
    if (moderate >= 2) return { lo: 4, hi: 6 };
    if (slight >= 4 || moderate) return { lo: 5, hi: 7 };
    if (slight >= 2) return { lo: 6, hi: 8 };
    if (slight) return { lo: 7, hi: 9 };
    return { lo: 8, hi: 10 };
  }

  /* What the estimate is fed. sides = {front: {wear} | null, back}: null is a side with no photo, wear is what
     BinderCardWear.check returned (or null). choices: severity by "side:id"; added: findings the person entered, each
     with its side. A finding that doesn't count stays at level 0 until it's given a severity. Returns {findings by
     side, levels, checked, unsure, clean: wear was looked at and nothing counts}. */
  function tally(sides, choices = {}, added = []) {
    const findings = {}, levels = [];
    let looked = false, unsure = false;
    for (const side of SIDES) {
      const photo = sides[side], wear = photo?.wear;
      findings[side] = !photo ? [] : [...(wear?.findings || []), ...added.filter(a => a.side === side)].map(f => {
        const key = `${side}:${f.id}`;
        return { ...f, key, level: choices[key] ?? (f.counts ? f.level : 0) };
      });
      levels.push(...findings[side].map(f => f.level).filter(Boolean));
      if (wear?.checked) looked = true;
      if (!wear?.checked || wear.unsure.length || wear.quality.length) unsure = true;
    }
    return { findings, levels, checked: looked || levels.length > 0, unsure, clean: looked && !levels.length };
  }

  /* The estimate for one grader: {lo, hi, noCentering?}. lo is null when no side's wear could be checked ("up to hi").
     centering: what centeringGrade returned; unsure: something couldn't be checked. */
  function estimate(id, { centering, levels = [], checked = true, unsure = false }) {
    const n = centering ? centering.row.n : null;
    let cap = n ?? 10;
    if (n != null && id === "BGS") cap = Math.min(n + 1, n < 9 ? 9 : n < 10 ? 9.5 : 10);
    const extra = n == null ? { noCentering: true } : {};
    if (!checked) return { hi: Math.min(10, cap), lo: null, ...extra };
    const band = wearBand(levels), hi = Math.min(band.hi, cap);
    let lo = Math.min(band.lo, n ?? band.lo);
    if (unsure) lo -= 1;
    lo = Math.max(1, Math.min(lo, hi - 1));
    return { lo, hi, ...extra };
  }

  /* Every grader's answer for what was measured. sides = {front: {x, y} | null, back} as BinderCentering.ratios gives
     them; tallied: what tally returned. Returns [{id, centering, row, within, leeway, range}] in the graders' order:
     range is null when there's neither a centering grade nor checked wear, leeway is PSA's alone. */
  function grades(sides, tallied) {
    const { levels, checked, unsure } = tallied, shares = {}, tols = {};
    for (const side of SIDES) {
      const m = sides[side];
      shares[side] = m && { x: m.x?.share ?? null, y: m.y?.share ?? null, bigger: { x: m.x?.bigger, y: m.y?.bigger } };
      tols[side] = m && { x: m.x?.tol ?? 0, y: m.y?.tol ?? 0 };
    }
    return GRADERS.map(({ id }) => {
      const centering = centeringGrade(id, shares);
      return {
        id, centering, row: centering?.row || null,
        within: centering && centeringRange(id, shares, tols),
        leeway: id === "PSA" && centering ? leeway(shares) : null,
        range: centering || checked ? estimate(id, { centering, levels, checked, unsure }) : null,
      };
    });
  }

  const NOTES_MAX = 10000;
  /* A card's notes with a line added at the end, or null when that's more than notes can hold. */
  function addToNotes(old, line) {
    const before = old.replace(/\n+$/, ""), notes = before ? `${before}\n${line}` : line;
    return notes.length > NOTES_MAX ? null : notes;
  }

  /* A row as it's written: CGC's sports-card figures carry a star. */
  const rowLabel = row => row.label + (row.sports ? "*" : "");
  const rangeText = e => e.lo == null ? `up to ${e.hi}` : e.lo === e.hi ? String(e.hi) : `${e.lo}–${e.hi}`;
  const pct = v => v.toFixed(1);

  /* One line of plain text. result = {sides: {front: {x, y} | null, back}, graders: [{id, row, range}]}, x/y as
     BinderCentering.measure gives them. */
  function summary(result, date) {
    const sides = SIDES.map(side => {
      const m = result.sides[side];
      const parts = m ? [m.x && `${pct(m.x.a)}/${pct(m.x.b)} left/right`, m.y && `${pct(m.y.a)}/${pct(m.y.b)} top/bottom`].filter(Boolean) : [];
      return parts.length ? `${side} ${parts.join(", ")}` : null;
    }).filter(Boolean);
    const out = [`Centering ${date}: ${sides.length ? sides.join("; ") : "not measured"}.`];
    const allow = result.graders.filter(g => g.row).map(g => `${g.id} ${rowLabel(g.row)}`);
    if (allow.length) out.push(`Centering allows ${allow.join(", ")}.`);
    const est = result.graders.filter(g => g.range).map(g => `${g.id} ${rangeText(g.range)}`);
    if (est.length) out.push(`Photo estimate: ${est.join(", ")}.`);
    return out.join(" ");
  }

  root.BinderGradeScale = { AS_OF, EVEN, GRADERS, centeringGrade, centeringRange, leeway, wearBand, tally, estimate, grades, AXIS_NAME, unmeasuredText, NOTES_MAX, addToNotes, rowLabel, rangeText, summary };
})(window);
