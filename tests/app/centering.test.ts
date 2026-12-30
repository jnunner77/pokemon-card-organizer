import { describe, it } from 'node:test';
import { expect } from './support/expect.ts';
import { BLUE, box, paint, turned, UPRIGHT, WHITE_BORDER, YELLOW, type CardPhoto, type Quad } from './support/cardphoto.ts';
import { load } from './support/centering-scripts.ts';

const { BinderCentering: BC } = load();

type Frame = NonNullable<CardPhoto['frame']>;
const frame = (left: number, right: number, top: number, bottom: number): Frame => ({ left, right, top, bottom });
const share = (a: number, b: number) => (100 * Math.max(a, b)) / (a + b);
const close = (a: number, b: number, by: number) => expect(Math.abs(a - b), `${a} against ${b}`).toBeLessThanOrEqual(by);

describe('geometry', () => {
  const quad: Quad = [[100, 50], [700, 80], [680, 920], [90, 900]];
  const card: Quad = box(0, 0, 63, 88);

  it('maps there and back', () => {
    const H = BC.toCard(quad), back = BC.toPhoto(quad);
    for (const p of [[100, 50], [400, 500], [680, 920]] as const) {
      const again = BC.project(back, BC.project(H, p));
      close(again[0], p[0], 1e-6);
      close(again[1], p[1], 1e-6);
    }
    const corner = BC.project(H, quad[2]);
    close(corner[0], 63, 1e-9);
    close(corner[1], 88, 1e-9);
    expect(BC.homography([[0, 0], [1, 0], [2, 0], [3, 0]], card)).toBeNull();
  });

  it('moves one edge and keeps the other three lines', () => {
    const next = BC.moveEdge(quad, 1, 25, 3);
    expect(next[0]).toEqual(quad[0]);
    expect(next[3]).toEqual(quad[3]);
    const offLine = (p: readonly number[], a: readonly number[], b: readonly number[]) =>
      Math.abs(((b[0] ?? 0) - (a[0] ?? 0)) * ((p[1] ?? 0) - (a[1] ?? 0)) - ((b[1] ?? 0) - (a[1] ?? 0)) * ((p[0] ?? 0) - (a[0] ?? 0))) /
      Math.hypot((b[0] ?? 0) - (a[0] ?? 0), (b[1] ?? 0) - (a[1] ?? 0));
    close(offLine(next[1], quad[0], quad[1]), 0, 1e-6);
    close(offLine(next[2], quad[3], quad[2]), 0, 1e-6);
    expect(next[1][0]).toBeGreaterThan(quad[1][0]);
  });

  it('refuses a move that would leave the shape unsound', () => {
    expect(BC.moveCorner(quad, 0, 900, 0)).toBe(quad);
    expect(BC.moveEdge(quad, 0, 0, 2000)).toBe(quad);
    expect(BC.sound(quad)).toBe(true);
    expect(BC.sound([quad[0], quad[3], quad[2], quad[1]])).toBe(false);
  });

  it('nudges by 0.05 mm', () => {
    const flat = box(0, 0, 630, 880); // 10 px per mm
    close(BC.pxPerMm(flat), 10, 1e-9);
    close(BC.nudge(flat, { kind: 'corner', i: 0 }, [1, 0], 0.05, flat)[0][0], 0.5, 1e-9);
    const edge = BC.nudge(flat, { kind: 'edge', i: 0 }, [0, 1], 0.05, flat);
    close(edge[0][1], 0.5, 1e-9);
    close(edge[1][1], 0.5, 1e-9);
  });

  it('straightens the card into the flat picture', () => {
    const photo = paint({ width: 300, height: 400, quad: box(30, 40, 215, 300) });
    const flat = BC.warp(photo.data, photo.w, photo.h, box(30, 40, 215, 300));
    expect([flat.w, flat.h]).toEqual([1380, 1880]);
    const at = (x: number, y: number) => Array.from(flat.data.slice((y * flat.w + x) * 4, (y * flat.w + x) * 4 + 4));
    close(at(600, 90)[0] ?? 0, YELLOW[0], 6); // the top border
    close(at(600, 20)[0] ?? 0, 40, 6); // the table above the card
    const over = BC.warp(photo.data, photo.w, photo.h, box(0, 0, 215, 300));
    expect(over.data[3]).toBe(0); // outside the photo
  });
});

describe('measure', () => {
  const outer = box(0, 0, 630, 880);
  const inner = (l: number, r: number, t: number, b: number): Quad => box(l * 10, t * 10, (63 - l - r) * 10, (88 - t - b) * 10);

  it('gives the exact ratios', () => {
    const m = BC.measure(outer, inner(3.6, 2.4, 2, 3));
    expect([m.x?.a, m.x?.b, m.x?.share, m.x?.bigger]).toEqual([60, 40, 60, 'left']);
    expect([m.y?.a, m.y?.b, m.y?.share, m.y?.bigger]).toEqual([40, 60, 60, 'bottom']);
  });

  it('judges a tilted line at its most off-centre position', () => {
    // the left line runs from 2 mm at the top to 4 mm at the bottom; the right one stays 3 mm in
    const m = BC.measure(outer, [[20, 30], [600, 30], [600, 850], [40, 850]]);
    const at = (y: number) => 2 + (2 * (y - 3)) / 82;
    const worst = Math.max(...[13.2, 44, 74.8].map((y) => share(at(y), 3)));
    close(m.x?.share ?? 0, worst, 0.06);
  });

  it('gives no ratio on an axis that is off or has no border', () => {
    expect(BC.measure(outer, inner(3, 3, 3, 3), { x: false, y: true }).x).toBeNull();
    expect(BC.measure(outer, inner(0, 0, 3, 3)).x).toBeNull();
  });

  it('rounds to one decimal before anything is graded', () => {
    const m = BC.measure(outer, inner(3.3, 2.6, 3, 3));
    expect([m.x?.a, m.x?.b, m.x?.share]).toEqual([55.9, 44.1, 55.9]);
    expect(m.x?.tol).toBeGreaterThanOrEqual(0.5);
    expect(m.x?.tol).toBeLessThanOrEqual(5);
  });
});

describe('detect', () => {
  const check = (quad: Quad, options: CardPhoto = {}) => {
    const borders = options.frame ?? frame(3, 3, 3, 3);
    const photo = paint({ ...options, quad });
    const got = BC.detect(photo.data, photo.w, photo.h);
    expect(got.how).toBe('background');
    expect(got.turned).toBe(false);
    expect(got.missing).toEqual([]);
    const px = BC.pxPerMm(quad);
    got.outer.forEach((p, i) => close(Math.hypot(p[0] - (quad[i]?.[0] ?? 0), p[1] - (quad[i]?.[1] ?? 0)) / px, 0, 0.3));
    const m = BC.measure(got.outer, got.inner ?? got.outer, got.axes);
    close(m.x?.share ?? 0, share(borders.left, borders.right), 1.5);
    close(m.y?.share ?? 0, share(borders.top, borders.bottom), 1.5);
  };

  it('finds an upright card and its frame', () => check(UPRIGHT));
  it('finds a card turned 8 degrees', () => check(turned(box(120, 140, 645, 900), 8)));
  it('finds a card seen at an angle', () => check([[113, 100], [787, 100], [808, 1100], [92, 1100]]));
  it('measures a 60/40 border', () => check(UPRIGHT, { frame: frame(3.6, 2.4, 3, 3) }));
  it('measures a 70/30 border', () => check(UPRIGHT, { frame: frame(3, 3, 4.2, 1.8) }));
  it('finds a yellow border', () => check(UPRIGHT, { border: YELLOW, frame: frame(3.3, 2.7, 2.8, 3.2) }));
  it('finds a blue border', () => check(UPRIGHT, { border: BLUE, frame: frame(2.7, 3.3, 3.2, 2.8) }));
  it('finds a white border on a dark table', () => check(UPRIGHT, { border: WHITE_BORDER }));

  it('turns both axes off for a borderless card', () => {
    const photo = paint({ frame: frame(0, 0, 0, 0) });
    const got = BC.detect(photo.data, photo.w, photo.h);
    expect(got.axes).toEqual({ x: false, y: false });
    expect(got.missing).toEqual([]);
  });

  it('lists a side with no visible line as missing, and gives its axis no ratio of its own', () => {
    const photo = paint({ frame: frame(3, 0, 3, 3) });
    const got = BC.detect(photo.data, photo.w, photo.h);
    expect(got.axes).toEqual({ x: true, y: true });
    expect(got.missing).toEqual(['right']);
  });

  it('says a card lying on its side is turned', () => {
    const photo = paint({ width: 1200, height: 900, quad: [[1100, 92], [1100, 808], [100, 808], [100, 92]] });
    expect(BC.detect(photo.data, photo.w, photo.h).turned).toBe(true);
  });

  it('takes a picture of the card’s own shape as already cropped', () => {
    const photo = paint({ width: 630, height: 880, quad: box(0, 0, 630, 880) });
    const got = BC.detect(photo.data, photo.w, photo.h);
    expect(got.how).toBe('cropped');
    expect(got.outer).toEqual(box(0, 0, 630, 880));
    close(BC.measure(got.outer, got.inner ?? got.outer, got.axes).x?.share ?? 0, 50, 1.5);
  });

  it('finds nothing in a blank picture, and offers a place to start', () => {
    const data = new Uint8ClampedArray(900 * 1200 * 4).fill(128);
    const got = BC.detect(data, 900, 1200);
    expect(got.how).toBe('none');
    expect(BC.sound(got.outer)).toBe(true);
  });
});
