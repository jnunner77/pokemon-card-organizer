// A drawn photo of a card on a table, for the Check centering tests: a 900×1200 RGBA picture with the card
// about 1000 px tall, its corners rounded 3 mm, seeded noise, and whatever wear a test asks for.

export type Point = [number, number];
export type Quad = [Point, Point, Point, Point];
export type Colour = [number, number, number];

export const YELLOW: Colour = [240, 205, 60];
export const BLUE: Colour = [30, 70, 160];
export const WHITE_BORDER: Colour = [232, 232, 228];
export const DARK_TABLE: Colour = [40, 42, 46];
export const WEAR: Colour = [238, 238, 234];
export const SILVER_BORDER: Colour = [150, 152, 156];
export const PALE: Colour = [200, 202, 205];
/** The colour of the plain patch of art that a test draws streaks on. */
export const PLAIN: Colour = [70, 130, 90];

export const PHOTO = { w: 900, h: 1200 };

interface Rect { x: number; y: number; w: number; h: number }
export interface CardPhoto {
  quad?: Quad;
  border?: Colour;
  table?: Colour;
  /** Border widths in mm; 0 on a side means the art runs to the card's edge there. */
  frame?: { left: number; right: number; top: number; bottom: number };
  /** A flat patch of the art, in card mm. */
  plain?: Rect;
  /** Whitened patches, in card mm. */
  wear?: Rect[];
  /** A light patch of the border, too near white to judge, in card mm; wear painted over it stays. */
  pale?: Rect;
  /** Thin light lines from one card point to another, in mm. */
  streaks?: { from: Point; to: Point; width?: number }[];
  /** A corner (0 top left, clockwise) rounded more than the others. */
  blunt?: { corner: number; radius: number };
  width?: number;
  height?: number;
}

export function box(x: number, y: number, w: number, h: number): Quad {
  return [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
}

export const UPRIGHT: Quad = box(92, 100, 716, 1000);

export function turned(quad: Quad, degrees: number): Quad {
  const cx = quad.reduce((s, p) => s + p[0], 0) / 4, cy = quad.reduce((s, p) => s + p[1], 0) / 4;
  const a = (degrees * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a);
  const spin = ([x, y]: Point): Point => [cx + (x - cx) * cos - (y - cy) * sin, cy + (x - cx) * sin + (y - cy) * cos];
  return [spin(quad[0]), spin(quad[1]), spin(quad[2]), spin(quad[3])];
}

// The perspective map from the four points `from` to `to`.
function solve(from: Quad, to: Point[]): number[] {
  const rows: number[][] = [];
  from.forEach(([x, y], i) => {
    const [u, v] = to[i] ?? [0, 0];
    rows.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u], [0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  });
  const at = (r: number, c: number) => rows[r]?.[c] ?? 0;
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(at(r, c)) > Math.abs(at(p, c))) p = r;
    [rows[c], rows[p]] = [rows[p] ?? [], rows[c] ?? []];
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const f = at(r, c) / at(c, c);
      rows[r] = (rows[r] ?? []).map((v, k) => v - f * at(c, k));
    }
  }
  return [...rows.map((_, i) => at(i, 8) / at(i, i)), 1];
}

function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// The art: many small blocks painted over each other, so no long straight line runs through it.
const ART: { rect: Rect; colour: Colour }[] = (() => {
  const rnd = seeded(7), palette: Colour[] = [[200, 80, 60], [60, 130, 190], [90, 170, 110], [150, 90, 170], [40, 40, 90], [190, 140, 60]];
  return Array.from({ length: 420 }, (_, i) => ({
    rect: { x: rnd() * 66 - 6, y: rnd() * 91 - 6, w: 4 + rnd() * 9, h: 4 + rnd() * 9 },
    colour: palette[i % palette.length] ?? [0, 0, 0],
  }));
})();

const inside = (r: Rect, x: number, y: number) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;

// The art rasterised once, 10 cells per mm.
const GRID = { w: 630, h: 880 };
const GRID_COLOURS: Colour[] = (() => {
  const cells = new Array<Colour>(GRID.w * GRID.h).fill([120, 60, 50]);
  for (const { rect, colour } of ART) {
    for (let y = Math.max(0, Math.ceil(rect.y * 10 - 0.5)); y < Math.min(GRID.h, (rect.y + rect.h) * 10 - 0.5); y++) {
      for (let x = Math.max(0, Math.ceil(rect.x * 10 - 0.5)); x < Math.min(GRID.w, (rect.x + rect.w) * 10 - 0.5); x++) cells[y * GRID.w + x] = colour;
    }
  }
  return cells;
})();
const artAt = (x: number, y: number): Colour => GRID_COLOURS[Math.min(GRID.h - 1, Math.floor(y * 10)) * GRID.w + Math.min(GRID.w - 1, Math.floor(x * 10))] ?? [0, 0, 0];

function onStreak(x: number, y: number, s: { from: Point; to: Point; width?: number }): boolean {
  const dx = s.to[0] - s.from[0], dy = s.to[1] - s.from[1];
  const t = Math.max(0, Math.min(1, ((x - s.from[0]) * dx + (y - s.from[1]) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(x - s.from[0] - t * dx, y - s.from[1] - t * dy) <= (s.width ?? 0.2) / 2;
}

/** Whether the card point is on the card, its corners rounded. */
function onCard(x: number, y: number, blunt: CardPhoto['blunt']): boolean {
  if (x < 0 || y < 0 || x > 63 || y > 88) return false;
  const corner = y < 44 ? (x < 31.5 ? 0 : 1) : x < 31.5 ? 3 : 2;
  const radius = blunt && blunt.corner === corner ? blunt.radius : 3;
  const fromX = Math.min(x, 63 - x), fromY = Math.min(y, 88 - y);
  return fromX >= radius || fromY >= radius || Math.hypot(radius - fromX, radius - fromY) <= radius;
}

export function paint(options: CardPhoto = {}): { data: Uint8ClampedArray; w: number; h: number } {
  const w = options.width ?? PHOTO.w, h = options.height ?? PHOTO.h;
  const quad = options.quad ?? UPRIGHT, border = options.border ?? YELLOW, table = options.table ?? DARK_TABLE;
  const frame = options.frame ?? { left: 3, right: 3, top: 3, bottom: 3 };
  const H = solve(quad, [[0, 0], [63, 0], [63, 88], [0, 88]]);
  const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0, k = 0] = H;
  const art = { x: frame.left, y: frame.top, w: 63 - frame.left - frame.right, h: 88 - frame.top - frame.bottom };

  const colourAt = (x: number, y: number): Colour => {
    if (!onCard(x, y, options.blunt)) return table;
    if (options.wear?.some((r) => inside(r, x, y))) return WEAR;
    if (options.streaks?.some((s) => onStreak(x, y, s))) return WEAR;
    if (options.pale && inside(options.pale, x, y)) return PALE;
    if (!inside(art, x, y)) return border;
    if (options.plain && inside(options.plain, x, y)) return PLAIN;
    return artAt(x, y);
  };

  const rnd = seeded(11), data = new Uint8ClampedArray(w * h * 4);
  for (let py = 0, o = 0; py < h; py++) {
    for (let px = 0; px < w; px++, o += 4) {
      let red = 0, green = 0, blue = 0;
      for (const sy of [0.25, 0.75]) {
        for (const sx of [0.25, 0.75]) {
          const x = px + sx, y = py + sy, z = g * x + k * y + 1;
          const colour = colourAt((a * x + b * y + c) / z, (d * x + e * y + f) / z);
          red += colour[0] / 4;
          green += colour[1] / 4;
          blue += colour[2] / 4;
        }
      }
      const noise = rnd() * 6 - 3;
      data[o] = red + noise;
      data[o + 1] = green + noise;
      data[o + 2] = blue + noise;
      data[o + 3] = 255;
    }
  }
  return { data, w, h };
}
