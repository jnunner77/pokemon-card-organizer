import { describe, it } from 'node:test';
import { expect } from './support/expect.ts';
import { BLUE, box, paint, turned, UPRIGHT, WHITE_BORDER, YELLOW, type CardPhoto, type Colour, type Quad } from './support/cardphoto.ts';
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

describe('the person’s “No printed border” answers', () => {
  const found = { axes: { x: true, y: false }, missing: ['left' as const], doubt: ['right' as const] };

  it('are followed over what a new search finds, both ways', () => {
    expect(BC.withChoices(found).axes).toEqual({ x: true, y: false });
    expect(BC.withChoices(found, { x: false }).axes).toEqual({ x: false, y: false });
    expect(BC.withChoices(found, { y: true }).axes).toEqual({ x: true, y: true });
  });

  it('leave a border that wasn’t found needing its lines put in place', () => {
    const r = BC.withChoices(found, { y: true });
    expect([...r.missing].sort()).toEqual(['bottom', 'left', 'top']);
    expect([...r.doubt]).toEqual(['right']);
  });

  it('say nothing about a border that is switched off, and forget nothing about it', () => {
    const r = BC.withChoices(found, { x: false });
    expect([...BC.openSides(r.axes, r.missing)]).toEqual([]);
    expect([...BC.openSides(r.axes, r.doubt)]).toEqual([]);
    expect([...BC.openSides({ x: true, y: false }, r.doubt)]).toEqual(['right']);
  });
});

describe('what a photo’s lines are good for', () => {
  const lines = { axes: { x: true, y: true }, missing: ['left' as const], doubt: ['top' as const] };

  it('knows the card’s edge when sure of it or the person has set it', () => {
    expect(BC.edgeKnown(null)).toBe(false);
    expect(BC.edgeKnown({ sure: false, moved: false })).toBe(false);
    expect(BC.edgeKnown({ sure: true })).toBe(true);
    expect(BC.edgeKnown({ moved: true })).toBe(true);
  });

  it('gives no ratio on an axis with a line missing, in doubt or switched off', () => {
    expect([BC.lineOk(lines, 'left'), BC.lineOk(lines, 'top'), BC.lineOk(lines, 'right')]).toEqual([false, false, true]);
    expect(BC.usableAxes(lines)).toEqual({ x: false, y: false });
    expect(BC.usableAxes({ ...lines, doubt: [] })).toEqual({ x: false, y: true });
    expect(BC.usableAxes({ axes: { x: false, y: true }, missing: [], doubt: [] })).toEqual({ x: false, y: true });
  });

  it('settles only the sides named, changing nothing it was given', () => {
    const r = BC.settled(lines, ['left']);
    expect([[...r.missing], [...r.doubt]]).toEqual([[], ['top']]);
    expect(lines.missing).toEqual(['left']);
    expect([...BC.settled(lines, ['top', 'right']).doubt]).toEqual([]);
  });

  it('knows the edges once they are set, and stops pointing out the sides that were', () => {
    const photo = { weak: ['top' as const, 'left' as const], sure: false, moved: false };
    const all = BC.edgeSet(photo), one = BC.edgeSet(photo, ['left']);
    expect([[...all.weak], all.moved]).toEqual([[], true]);
    expect([[...one.weak], one.moved]).toEqual([['top'], true]);
    expect(BC.edgeKnown({ ...photo, ...all })).toBe(true);
    expect(photo).toEqual({ weak: ['top', 'left'], sure: false, moved: false });
  });

  it('takes two sides with a corner and one with an edge', () => {
    expect([...BC.sidesOf({ kind: 'corner', i: 0 })]).toEqual(['top', 'left']);
    expect([...BC.sidesOf({ kind: 'corner', i: 2 })]).toEqual(['bottom', 'right']);
    expect([...BC.sidesOf({ kind: 'edge', i: 1 })]).toEqual(['right']);
  });

  it('measures once the edge is known, and only the axes it can', () => {
    const photo = { outer: box(0, 0, 630, 880), inner: box(36, 20, 570, 830), axes: { x: true, y: true }, missing: [], doubt: [], sure: false, moved: false };
    expect(BC.ratios(photo)).toEqual({ x: null, y: null });
    expect(BC.ratios({ ...photo, moved: true })).toEqual(BC.measure(photo.outer, photo.inner));
    const half = BC.ratios({ ...photo, sure: true, doubt: ['left' as const] });
    expect(half.x).toBeNull();
    expect(half.y).toEqual(BC.measure(photo.outer, photo.inner).y);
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
    expect(got.sure).toBe(false);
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

// Pictures like the ones real cards were photographed or scanned in, which were once measured with confidence and wrong.
describe('detect on harder pictures', () => {
  const SMALL = { width: 728, height: 1000 };
  const CARD = box(40, 45, 644, 900);
  type Photo = ReturnType<typeof paint>;

  /** Paints over the photo wherever `at` gives a colour. */
  function redraw(photo: Photo, at: (x: number, y: number) => Colour | null): Photo {
    for (let y = 0, o = 0; y < photo.h; y++) {
      for (let x = 0; x < photo.w; x++, o += 4) {
        const colour = at(x, y);
        if (colour) photo.data.set(colour, o);
      }
    }
    return photo;
  }
  const see = (photo: Photo) => BC.detect(photo.data, photo.w, photo.h);
  function found(photo: Photo, quad: Quad): void {
    const got = see(photo);
    expect(got.how).toBe('background');
    expect(got.sure).toBe(true);
    got.outer.forEach((p, i) => close(Math.hypot(p[0] - (quad[i]?.[0] ?? 0), p[1] - (quad[i]?.[1] ?? 0)), 0, 3));
  }

  for (const [name, table] of [['a brown', [95, 60, 38]], ['a black', [8, 8, 8]]] as const) {
    it(`finds a card with a narrow margin of ${name} table round it, in a picture of the card's shape`, () => {
      found(paint({ ...SMALL, quad: CARD, table: [...table] }), CARD);
    });
  }

  it('finds a card on a light table with a dark strip along one side of the photo', () => {
    const photo = paint({ ...SMALL, quad: CARD, table: [215, 214, 212] });
    found(redraw(photo, (_, y) => (y >= 960 ? [20, 20, 22] : null)), CARD);
  });

  it('finds a card inside the thin lines of a sleeve or top loader', () => {
    const quad = box(75, 95, 616, 860);
    const photo = paint({ width: 764, height: 1000, quad, table: [10, 10, 14] });
    const outside = (x: number, y: number) => x < 75 || y < 95 || x >= 691 || y >= 955;
    const line = (x: number, y: number) => [6, 40, 757].some((v) => Math.abs(x - v) < 2) || [5, 60, 993].some((v) => Math.abs(y - v) < 2);
    found(redraw(photo, (x, y) => (outside(x, y) && line(x, y) ? [120, 120, 130] : null)), quad);
  });

  it('doubts a frame that may be the light line of a silver border’s bevel', () => {
    const photo = paint({ border: [170, 172, 176] }), scale = 716 / 63;
    const got = see(redraw(photo, (x, y) => {
      const dx = Math.min(x - 92, 807 - x) / scale, dy = Math.min(y - 100, 1099 - y) / scale, depth = Math.min(dx, dy);
      return depth > 0.6 && depth < 0.8 && !(dx < 3 && dy < 3) ? [225, 227, 230] : null;
    }));
    expect(got.doubt).toEqual(['top', 'right', 'bottom', 'left']);
  });

  for (const [name, wide, thin] of [['70/30', 4.2, 1.8], ['80/20', 4.8, 1.2]] as const) {
    it(`is sure of a card ${name} off centre, with nothing in doubt`, () => {
      const got = see(paint({ frame: frame(wide, thin, thin, wide) }));
      expect(got.sure).toBe(true);
      expect(got.doubt).toEqual([]);
      const m = BC.measure(got.outer, got.inner ?? got.outer, got.axes);
      close(m.x?.share ?? 0, share(wide, thin), 1.5);
      close(m.y?.share ?? 0, share(thin, wide), 1.5);
    });
  }

  it('doubts a border far thinner than the one across from it', () => {
    expect(see(paint({ frame: frame(5.5, 0.7, 3, 3) })).doubt).toContain('right');
  });

  it('is not sure of a card running to the edge of the photo', () => {
    expect(see(paint({ quad: box(92, 200, 716, 1000) })).sure).toBe(false);
  });

  it('is not sure of a white border on a light table', () => {
    expect(see(paint({ border: WHITE_BORDER, table: [225, 225, 222] })).sure).toBe(false);
  });
});
