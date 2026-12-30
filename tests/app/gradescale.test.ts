import { describe, it } from 'node:test';
import { expect } from './support/expect.ts';
import { load, type Finding, type Shares, type Wear } from './support/centering-scripts.ts';

const { BinderGradeScale: G } = load();
const IDS = ['PSA', 'TAG', 'CGC', 'BGS', 'SGC', 'ACE'];

// front and back as [left/right share, top/bottom share]
const of = (front: [number | null, number | null] | null, back: [number | null, number | null] | null = null): Shares => ({
  front: front && { x: front[0], y: front[1] },
  back: back && { x: back[0], y: back[1] },
});
const grade = (id: string, shares: Shares) => {
  const g = G.centeringGrade(id, shares);
  return g && g.row.label;
};
const all = (shares: Shares) => IDS.map((id) => grade(id, shares));

describe('the graders', () => {
  it('are in order, each with its source, best row first', () => {
    expect(G.GRADERS.map((g) => g.id)).toEqual(IDS);
    expect(G.AS_OF).toBe('2026-12-30');
    for (const g of G.GRADERS) {
      expect(g.source.length).toBeGreaterThan(0);
      for (let i = 1; i < g.rows.length; i++) expect(g.rows[i]?.n ?? 0).toBeLessThanOrEqual(g.rows[i - 1]?.n ?? 0);
    }
  });

  it('give their best grade to a card within the 51/49 rule', () => {
    expect(all(of([50.4, 50.4], [50.4, 50.4]))).toEqual(['10', 'Pristine 10', 'Pristine 10', '10', 'Pristine 10', '10']);
  });

  it('judge 55/45 on the front and 75/25 on the back', () => {
    expect(all(of([55, 50], [75, 50]))).toEqual(['10', '9', 'Gem Mint 10', '8', 'Gem 10', '7']);
  });

  it('judge 60/40 on both sides', () => {
    expect(all(of([60, 60], [60, 60]))).toEqual(['9', '9', '9', '8', '9', '9']);
    expect(G.centeringGrade('CGC', of([60, 60], [60, 60]))?.row.sports).toBe(true);
    expect(G.rowLabel(G.centeringGrade('CGC', of([60, 60]))?.row ?? { label: '', n: 0, f: null, b: null })).toBe('9*');
  });

  it('judge 62.5/37.5 on the front and 85/15 on the back', () => {
    expect(all(of([62.5, 50], [85, 50]))).toEqual(['8', '8.5', '8', '7', '8.5', '1']);
  });

  it('make ACE figures strict', () => {
    expect(grade('ACE', of([59.9, 50], [59.9, 50]))).toBe('10');
    expect(grade('ACE', of([60, 50], [59.9, 50]))).toBe('9');
  });

  it('give BGS 9.5 only when one front direction is even', () => {
    expect(grade('BGS', of([55, 50], [55, 50]))).toBe('9.5');
    expect(grade('BGS', of([55, 55], [55, 50]))).toBe('9');
  });

  it('star CGC’s sports-card figures only, which 3.5 isn’t one of', () => {
    const cgc = G.GRADERS.find((g) => g.id === 'CGC');
    expect(cgc?.rows.filter((r) => r.sports).map((r) => r.label)).toEqual(['9', '8', '7.5', '7', '6', '4.5']);
    const low = G.centeringGrade('CGC', of([88, 50]));
    expect(low && G.rowLabel(low.row)).toBe('3.5');
  });

  it('put CGC past 90 on the front under 3.5', () => {
    const g = G.centeringGrade('CGC', of([92, 50]));
    expect(g?.row.label).toBe('under 3.5');
    expect(g?.row.n).toBe(3);
    expect(g?.row.none).toBe(true);
  });

  it('hold a lower row’s back limit against a higher one that states none', () => {
    expect(grade('CGC', of([50, 50], [80, 50]))).toBe('9');
  });

  it('say what holds a card back from the next grade', () => {
    const g = G.centeringGrade('PSA', of([52, 50], [78, 50]));
    expect(g?.row.label).toBe('9');
    expect(g?.heldBy).toEqual([{ side: 'back', axis: 'x', share: 78, limit: 75 }]);
    expect(G.centeringGrade('PSA', of([50, 50], [50, 50]))?.heldBy).toEqual([]);
  });

  it('say which border is wider on what holds it back', () => {
    const shares: Shares = { front: { x: 57.1, y: 50, bigger: { x: 'left', y: 'top' } }, back: { x: 50, y: 78, bigger: { x: 'left', y: 'bottom' } } };
    expect(G.centeringGrade('PSA', shares)?.heldBy.map((h) => [h.side, h.axis, h.bigger])).toEqual([['front', 'x', 'left'], ['back', 'y', 'bottom']]);
    // BGS's "one direction must be exact" names the worse one's wider border too.
    const exact: Shares = { front: { x: 52, y: 53, bigger: { x: 'left', y: 'bottom' } }, back: null };
    expect(G.centeringGrade('BGS', exact)?.heldBy.map((h) => [h.limit, h.bigger])).toEqual([[50, 'bottom']]);
  });

  it('use what was measured: front only, one direction only, or nothing', () => {
    expect(G.centeringGrade('PSA', of([52, 52]))?.unmeasured).toEqual([{ side: 'back', axis: 'x' }, { side: 'back', axis: 'y' }]);
    expect(grade('PSA', of([58, null], [null, null]))).toBe('9');
    expect(G.centeringGrade('PSA', of(null, null))).toBeNull();
    expect(G.centeringGrade('PSA', of([null, null], [null, null]))).toBeNull();
    expect(G.centeringGrade('SGC', of(null, [60, 60]))).toBeNull(); // SGC has no back figure
  });

  it('note PSA’s leeway on the front', () => {
    expect(G.leeway(of([58, 50]))?.label).toBe('10');
    expect(G.leeway(of([50, 50]))).toBeNull();
  });

  it('give a range when the tolerance reaches another grade', () => {
    const range = G.centeringRange('PSA', of([55.2, 50]), of([1, 0.5]));
    expect([range?.best.label, range?.worst.label]).toEqual(['10', '9']);
    const even = G.centeringRange('PSA', of([50.2, 50]), of([1, 1]));
    expect([even?.best.label, even?.worst.label]).toEqual(['10', '10']);
  });
});

describe('what wasn’t measured', () => {
  it('is listed for each direction the grader has a figure for', () => {
    expect(G.centeringGrade('SGC', of([52, 52]))?.unmeasured).toEqual([]);
    expect(G.centeringGrade('PSA', of([52, null], [50, 50]))?.unmeasured).toEqual([{ side: 'front', axis: 'y' }]);
  });

  it('holds nothing back, BGS’s one exact front direction included', () => {
    const one = G.centeringGrade('BGS', of([53, null], [50, 50]));
    expect(one?.row.label).toBe('9.5');
    expect(one?.unmeasured).toEqual([{ side: 'front', axis: 'y' }]);
    expect(grade('BGS', of([53, 53], [50, 50]))).toBe('9');
  });

  it('reads as whole sides or single directions', () => {
    expect(G.unmeasuredText([{ side: 'back', axis: 'x' }, { side: 'back', axis: 'y' }])).toBe('the back');
    expect(G.unmeasuredText([{ side: 'front', axis: 'y' }])).toBe('the front, top/bottom');
    expect(G.unmeasuredText([{ side: 'front', axis: 'x' }, { side: 'back', axis: 'x' }, { side: 'back', axis: 'y' }])).toBe('the front, left/right; the back');
    expect(G.unmeasuredText([])).toBe('');
  });
});

describe('every grader’s answer', () => {
  const axis = (share: number, tol = 0.5) => ({ a: share, b: 100 - share, share, bigger: 'left' as const, tol });
  const nothing = { levels: [], checked: false, unsure: true };

  it('is one for each grader, in order, with the tolerance allowed for and PSA’s leeway', () => {
    const all = G.grades({ front: { x: axis(55.5, 2), y: axis(50) }, back: null }, { levels: [], checked: true, unsure: true });
    expect(all.map((x) => x.id)).toEqual(IDS);
    expect([all[0]?.within?.best.label, all[0]?.within?.worst.label]).toEqual(['10', '9']);
    expect(all.filter((x) => x.leeway).map((x) => x.id)).toEqual(['PSA']);
    expect(all[0]?.leeway?.label).toBe('10');
    expect(all[0]?.row?.label).toBe('9');
  });

  it('has no grade or range with nothing measured and no wear looked at, and a range from wear alone', () => {
    const none = G.grades({ front: { x: null, y: null }, back: null }, nothing);
    expect(none.map((x) => [x.row, x.range])).toEqual(IDS.map(() => [null, null]));
    const worn = G.grades({ front: { x: null, y: null }, back: null }, { levels: [1], checked: true, unsure: false });
    expect(worn[0]?.range).toEqual({ lo: 7, hi: 9, noCentering: true });
  });
});

describe('adding the result to notes', () => {
  it('puts it on a line of its own', () => {
    expect(G.addToNotes('', 'line')).toBe('line');
    expect(G.addToNotes('mint', 'line')).toBe('mint\nline');
    expect(G.addToNotes('mint\n\n', 'line')).toBe('mint\nline');
    expect(G.addToNotes('\n', 'line')).toBe('line');
  });

  it('refuses what notes can’t hold', () => {
    expect(G.NOTES_MAX).toBe(10000);
    expect(G.addToNotes('a'.repeat(9995), 'line')?.length).toBe(10000);
    expect(G.addToNotes('a'.repeat(9996), 'line')).toBeNull();
  });
});

describe('the estimate', () => {
  const ten = G.centeringGrade('PSA', of([50, 50], [50, 50]));
  const times = (n: number, level: number) => Array.from({ length: n }, () => level);

  it('reads wear as a band', () => {
    const bands: [number[], number, number][] = [
      [[], 8, 10],
      [[1], 7, 9],
      [times(2, 1), 6, 8],
      [times(3, 1), 6, 8],
      [times(4, 1), 5, 7],
      [[2], 5, 7],
      [times(2, 2), 4, 6],
      [times(3, 2), 4, 6],
      [times(4, 2), 2, 5],
      [[3], 2, 5],
      [[3, 3], 1, 3],
    ];
    for (const [levels, lo, hi] of bands) expect(G.wearBand(levels), String(levels)).toEqual({ lo, hi });
  });

  it('never gives a single grade, except 1', () => {
    for (const id of IDS) {
      for (const front of [50, 58, 68, 78, 88, 99]) {
        for (const levels of [[], [1], [2], [3], [3, 3]]) {
          const e = G.estimate(id, { centering: G.centeringGrade(id, of([front, front], [front, front])), levels });
          if (e.hi > 1) expect(e.lo ?? 0, `${id} ${front} ${levels}`).toBeLessThan(e.hi);
        }
      }
    }
  });

  it('is capped by the centering', () => {
    expect(G.estimate('PSA', { centering: ten })).toEqual({ lo: 8, hi: 10 });
    const six = G.centeringGrade('PSA', of([78, 50]));
    expect(G.estimate('PSA', { centering: six })).toEqual({ lo: 5, hi: 6 });
  });

  it('lets BGS go one above its centering subgrade, within its rules', () => {
    const eight = G.centeringGrade('BGS', of([60, 60], [60, 60]));
    expect(G.estimate('BGS', { centering: eight }).hi).toBe(9);
    const nine = G.centeringGrade('BGS', of([55, 55], [55, 50]));
    expect(G.estimate('BGS', { centering: nine }).hi).toBe(9.5);
  });

  it('widens downwards when something is unsure, and says "up to" when wear could not be checked', () => {
    expect(G.estimate('PSA', { centering: ten, unsure: true })).toEqual({ lo: 7, hi: 10 });
    expect(G.estimate('PSA', { centering: ten, checked: false })).toEqual({ lo: null, hi: 10 });
    expect(G.rangeText({ lo: null, hi: 9 })).toBe('up to 9');
    expect(G.estimate('PSA', { centering: null, levels: [1] })).toEqual({ lo: 7, hi: 9, noCentering: true });
  });

  it('is summed up in one line of text', () => {
    const axis = (a: number, b: number) => ({ a, b, share: Math.max(a, b), bigger: 'left', tol: 0.5 });
    const text = G.summary(
      {
        sides: { front: { x: axis(56.3, 43.7), y: axis(52, 48) }, back: { x: axis(50, 50), y: null } },
        graders: [
          { id: 'PSA', row: { label: '9', n: 9 }, range: { lo: 7, hi: 9 } },
          { id: 'CGC', row: { label: '9', n: 9, sports: true }, range: { lo: null, hi: 9 } },
        ],
      },
      '2026-12-30',
    );
    expect(text).toBe(
      'Centering 2026-12-30: front 56.3/43.7 left/right, 52.0/48.0 top/bottom; back 50.0/50.0 left/right. Centering allows PSA 9, CGC 9*. Photo estimate: PSA 7–9, CGC up to 9.',
    );
    expect(text).not.toContain('\n');
  });
});

describe('what the estimate is fed', () => {
  const finding = (id: string, level: number, counts = true): Finding => ({ id, place: id, kind: 'whitening', level, mm: 1, marks: [], counts });
  const wear = (findings: Finding[] = [], extra: Partial<Wear> = {}): Wear => ({ findings, unsure: [], quality: [], checked: true, ...extra });

  it('is sure only when both sides were looked at with nothing in doubt', () => {
    expect(G.tally({ front: { wear: wear() }, back: { wear: wear() } })).toEqual({ findings: { front: [], back: [] }, levels: [], checked: true, unsure: false, clean: true });
    expect(G.tally({ front: { wear: wear() }, back: null }).unsure).toBe(true);
    expect(G.tally({ front: { wear: wear() }, back: { wear: null } }).unsure).toBe(true);
    expect(G.tally({ front: { wear: wear() }, back: { wear: wear([], { quality: ['blurred'] }) } }).unsure).toBe(true);
    expect(G.tally({ front: { wear: wear() }, back: { wear: wear([], { unsure: [{ place: 'top edge', why: 'glare' }] }) } }).unsure).toBe(true);
  });

  it('is unchecked when no side’s wear could be looked at, until the person adds something', () => {
    const sides = { front: { wear: wear([], { checked: false }) }, back: null };
    expect(G.tally(sides).checked).toBe(false);
    expect(G.tally(sides).clean).toBe(false);
    const added = G.tally(sides, {}, [{ ...finding('added:1', 2), side: 'front' }, { ...finding('added:2', 3), side: 'back' }]);
    expect(added.levels).toEqual([2]); // there is no back photo
    expect(added.checked).toBe(true);
  });

  it('takes the person’s severity, and leaves out what doesn’t count until given one', () => {
    const sides = { front: { wear: wear([finding('a', 2), finding('b', 3, false)]) }, back: { wear: wear([finding('a', 1)]) } };
    expect(G.tally(sides).levels).toEqual([2, 1]);
    expect(G.tally(sides).findings.front.map((f) => [f.key, f.level])).toEqual([['front:a', 2], ['front:b', 0]]);
    expect(G.tally(sides, { 'front:a': 0, 'front:b': 1 }).levels).toEqual([1, 1]);
    const none = G.tally(sides, { 'front:a': 0, 'back:a': 0 });
    expect(none.levels).toEqual([]);
    expect(none.clean).toBe(true);
  });
});
