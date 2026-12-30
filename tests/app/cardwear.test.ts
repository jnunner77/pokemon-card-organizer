import { describe, it } from 'node:test';
import { expect } from './support/expect.ts';
import { BLUE, box, paint, SILVER_BORDER, WHITE_BORDER, YELLOW, type CardPhoto } from './support/cardphoto.ts';
import { load, type Finding } from './support/centering-scripts.ts';

const { BinderCentering: BC, BinderCardWear: W } = load();

// The check as the page runs it: detect, then look at the straightened card.
function look(options: CardPhoto = {}) {
  const photo = paint(options);
  const got = BC.detect(photo.data, photo.w, photo.h);
  const { flat, inner, outer } = got;
  if (!flat || !inner) throw new Error('the card was not found');
  const H = BC.toCard(outer);
  return W.check({
    flat, outer, axes: got.axes, rise: got.rise, pxPerMm: BC.pxPerMm(outer),
    innerMm: [BC.project(H, inner[0]), BC.project(H, inner[1]), BC.project(H, inner[2]), BC.project(H, inner[3])],
  });
}
const worn = (findings: Finding[]) => findings.filter((f) => f.counts);
const ids = (findings: Finding[]) => worn(findings).map((f) => f.id);

describe('a clean card', () => {
  for (const [name, border] of [['yellow', YELLOW], ['blue', BLUE]] as const) {
    it(`has no findings with a ${name} border`, () => {
      const got = look({ border });
      expect(got.checked).toBe(true);
      expect(got.findings).toEqual([]);
      expect(got.unsure).toEqual([]);
      // the drawn card is about 11 px per mm: enough to check, and said to be small
      expect(got.quality).toEqual(['the card is small in this photo: move closer']);
    });
  }
});

describe('whitening on the edges', () => {
  for (const [name, border] of [['yellow', YELLOW], ['blue', BLUE]] as const) {
    it(`finds a 5 mm patch on the top edge of a ${name} card, slight`, () => {
      const got = look({ border, wear: [{ x: 20, y: 0, w: 5, h: 0.5 }] });
      expect(ids(got.findings)).toEqual(['edge:top']);
      const f = got.findings[0];
      expect(f?.level).toBe(1);
      expect(Math.abs((f?.mm ?? 0) - 5)).toBeLessThanOrEqual(0.6);
      expect(Math.abs((f?.marks[0]?.x ?? 0) - 20)).toBeLessThanOrEqual(0.6);
      expect(f?.marks[0]?.y).toBe(0);
    });
  }
  it('calls 25 mm heavy', () => {
    const got = look({ wear: [{ x: 15, y: 0, w: 25, h: 0.5 }] });
    expect(ids(got.findings)).toEqual(['edge:top']);
    expect(got.findings[0]?.level).toBe(3);
  });
  it('takes a patch running deep into the card for glare', () => {
    const got = look({ wear: [{ x: 30, y: 0, w: 2.5, h: 3 }] });
    expect(ids(got.findings)).toEqual([]);
    expect(got.unsure).toContainEqual({ place: 'top edge', why: 'glare' });
  });
  it('does not pass over a light patch too wide to compare with the border around it', () => {
    const got = look({ wear: [{ x: 26, y: 0, w: 12, h: 3 }] });
    expect(got.unsure).toContainEqual({ place: 'top edge', why: 'too light to check' });
  });
});

describe('corners', () => {
  it('finds a whitened corner there and nowhere else', () => {
    const got = look({ wear: [{ x: 60.5, y: 0, w: 2.5, h: 2.5 }] });
    expect(ids(got.findings)).toEqual(['corner:top-right']);
  });
  it('reports a corner blunter than the others', () => {
    const got = look({ blunt: { corner: 2, radius: 5.5 } });
    expect(ids(got.findings)).toEqual(['blunt:bottom-right']);
    expect(got.findings[0]?.level).toBe(2);
    const slightly = look({ blunt: { corner: 0, radius: 4.3 } });
    expect(ids(slightly.findings)).toEqual(['blunt:top-left']);
    expect(slightly.findings[0]?.level).toBe(1);
  });
});

describe('what can not be told', () => {
  it('says a white border is too light to check', () => {
    const got = look({ border: WHITE_BORDER });
    expect(worn(got.findings)).toEqual([]);
    for (const side of ['top', 'right', 'bottom', 'left']) expect(got.unsure).toContainEqual({ place: `${side} edge`, why: 'too light to check' });
  });
  it('asks for a darker surface when the table is light', () => {
    const got = look({ table: [222, 222, 218] });
    expect(ids(got.findings)).toEqual([]);
    for (const corner of ['top left', 'top right', 'bottom right', 'bottom left']) {
      expect(got.unsure).toContainEqual({ place: `${corner} corner`, why: 'use a dark, plain surface' });
    }
  });
  it('does not check wear with too few pixels', () => {
    const got = look({ width: 450, height: 600, quad: box(85, 101, 279, 390) });
    expect(got.checked).toBe(false);
    expect(got.findings).toEqual([]);
    // one line for the size, with what to do about it
    expect(got.quality[0]).toBe('too few pixels to check wear: move closer');
    expect(got.quality.filter((q) => q.includes('move closer')).length).toBe(1);
  });
});

describe('findings that may not be wear', () => {
  const patch = { x: 12, y: 0, w: 5, h: 0.5 }, pale = { x: 30, y: 0, w: 20, h: 3 }, corner = { x: 0, y: 0, w: 2.5, h: 2.5 };
  const silver = (options: CardPhoto) => look({ border: SILVER_BORDER, ...options });
  const listed = (findings: Finding[], id: string) => findings.find((f) => f.id === id);

  it('counts whitening on a silver border that can be judged', () => {
    const f = listed(silver({ wear: [patch] }).findings, 'edge:top');
    expect([f?.level, f?.counts]).toEqual([1, true]);
  });
  it('lists but does not count whitening on an edge partly too light to check', () => {
    const got = silver({ wear: [patch], pale });
    expect(listed(got.findings, 'edge:top')?.counts).toBe(false);
    expect(got.unsure).toContainEqual({ place: 'top edge', why: 'too light to check' });
  });
  it('takes a light patch of border alone for no whitening', () => {
    expect(silver({ pale }).findings.filter((f) => f.kind === 'whitening')).toEqual([]);
  });
  it('lists but does not count a whitened corner beside an edge that could not be judged', () => {
    expect(listed(silver({ pale, wear: [corner] }).findings, 'corner:top-left')?.counts).toBe(false);
  });
  it('lists but does not count an edge light all along', () => {
    const got = look({ wear: [{ x: 0, y: 0, w: 63, h: 0.5 }] });
    expect(listed(got.findings, 'edge:top')?.counts).toBe(false);
    expect(got.unsure).toContainEqual({ place: 'top edge', why: "light all along, which may be how it's printed" });
  });
});

describe('surface marks', () => {
  const plain = { x: 15, y: 25, w: 33, h: 35 };
  it('offers a diagonal streak on plain colour, not counted until confirmed', () => {
    const got = look({ plain, streaks: [{ from: [20, 30], to: [30, 42], width: 0.25 }] });
    const marks = got.findings.filter((f) => f.kind === 'mark');
    expect(marks).toHaveLength(1);
    expect(marks[0]?.counts).toBe(false);
    expect(ids(got.findings)).toEqual([]);
  });
  it('leaves a vertical line alone, as a printed one', () => {
    const got = look({ plain, streaks: [{ from: [25, 30], to: [25, 45], width: 0.25 }] });
    expect(got.findings).toEqual([]);
  });
});
