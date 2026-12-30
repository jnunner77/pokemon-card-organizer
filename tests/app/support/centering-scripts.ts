// public/centering.js, gradescale.js and cardwear.js are plain browser scripts; this loads them the way the page does.
// Their values come from the sandbox's realm, so the pixel arrays passed in and out are plain typed arrays.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import type { Point, Quad } from './cardphoto.ts';

export type Side = 'top' | 'right' | 'bottom' | 'left';
export interface Flat { data: Uint8ClampedArray; w: number; h: number }
export interface Axis { a: number; b: number; share: number; bigger: Side; tol: number }
export interface Measured { x: Axis | null; y: Axis | null }
export interface Handle { kind: 'corner' | 'edge'; i: number }
export interface Detected {
  how: 'background' | 'guess' | 'cropped' | 'none';
  outer: Quad;
  inner: Quad | null;
  turned: boolean;
  sure: boolean;
  weak: Side[];
  missing: Side[];
  doubt: Side[];
  axes: { x: boolean; y: boolean };
  rise: number | null;
  flat: Flat | null;
}
type Axes = { x: boolean; y: boolean };
export interface Lines { axes: Axes; missing: Side[]; doubt: Side[] }
export interface Photo extends Lines { outer: Quad; inner: Quad; sure: boolean; moved: boolean }
export type FrameFound = Lines;
type H = number[];
interface Centering {
  homography: (from: ReadonlyArray<readonly number[]>, to: ReadonlyArray<readonly number[]>) => H | null;
  project: (h: H, p: readonly number[]) => Point;
  toCard: (outer: Quad) => H;
  toPhoto: (outer: Quad) => H;
  sound: (quad: Quad) => boolean;
  moveCorner: (quad: Quad, i: number, dx: number, dy: number) => Quad;
  moveEdge: (quad: Quad, i: number, dx: number, dy: number) => Quad;
  nudge: (quad: Quad, handle: Handle, dir: Point, mm: number, outer: Quad) => Quad;
  pxPerMm: (outer: Quad) => number;
  warp: (rgba: Uint8ClampedArray, w: number, h: number, outer: Quad) => Flat;
  measure: (outer: Quad, inner: Quad, axes?: { x: boolean; y: boolean }) => Measured;
  edgeKnown: (photo: { sure?: boolean; moved?: boolean } | null) => boolean;
  edgeSet: (photo: { weak: Side[] }, sides?: Side[]) => { moved: boolean; weak: Side[] };
  lineOk: (lines: Lines, side: Side) => boolean;
  usableAxes: (lines: Lines) => Axes;
  settled: (lines: Lines, sides: Side[]) => Pick<Lines, 'missing' | 'doubt'>;
  sidesOf: (handle: Handle) => Side[];
  ratios: (photo: Photo) => Measured;
  withChoices: (found: FrameFound, chosen?: { x?: boolean; y?: boolean }) => FrameFound;
  openSides: (axes: { x: boolean; y: boolean }, sides: Side[]) => Side[];
  detect: (rgba: Uint8ClampedArray, w: number, h: number) => Detected;
}

interface SideShares { x: number | null; y: number | null; bigger?: { x?: Side; y?: Side } }
export type Shares = { front: SideShares | null; back: SideShares | null };
export interface Row { label: string; n: number; f: number | null; b: number | null; sports?: boolean; none?: boolean }
export interface Unmeasured { side: 'front' | 'back'; axis: 'x' | 'y' }
export interface Grade { row: Row; heldBy: { side: string; axis: string; share: number; limit: number; bigger?: Side }[]; unmeasured: Unmeasured[] }
export interface Estimate { lo: number | null; hi: number; noCentering?: boolean }
export interface Tally {
  findings: { front: (Finding & { key: string })[]; back: (Finding & { key: string })[] };
  levels: number[];
  checked: boolean;
  unsure: boolean;
  clean: boolean;
}
interface GradeScale {
  AS_OF: string;
  GRADERS: { id: string; source: string; rows: Row[]; notes: string[] }[];
  centeringGrade: (id: string, shares: Shares) => Grade | null;
  centeringRange: (id: string, shares: Shares, tols: Shares) => { best: Row; worst: Row } | null;
  leeway: (shares: Shares) => Row | null;
  wearBand: (levels: number[]) => { lo: number; hi: number };
  tally: (sides: { front: { wear: Wear | null } | null; back: { wear: Wear | null } | null }, choices?: Record<string, number>, added?: (Finding & { side: 'front' | 'back' })[]) => Tally;
  estimate: (id: string, input: { centering: Grade | null; levels?: number[]; checked?: boolean; unsure?: boolean }) => Estimate;
  grades: (sides: { front: Measured | null; back: Measured | null }, tallied: Pick<Tally, 'levels' | 'checked' | 'unsure'>) => { id: string; centering: Grade | null; row: Row | null; within: { best: Row; worst: Row } | null; leeway: Row | null; range: Estimate | null }[];
  AXIS_NAME: { x: string; y: string };
  unmeasuredText: (list: Unmeasured[]) => string;
  NOTES_MAX: number;
  addToNotes: (old: string, line: string) => string | null;
  summary: (result: unknown, date: string) => string;
  rowLabel: (row: Row) => string;
  rangeText: (estimate: Estimate) => string;
}

export interface Finding {
  id: string;
  place: string;
  kind: 'whitening' | 'blunt' | 'mark';
  level: number;
  mm: number | null;
  marks: { x: number; y: number; w: number; h: number }[];
  counts: boolean;
}
export interface Wear { findings: Finding[]; unsure: { place: string; why: string }[]; quality: string[]; checked: boolean }
interface CardWear {
  check: (input: { flat: Flat; innerMm: Quad; axes?: { x: boolean; y: boolean }; pxPerMm: number; rise?: number | null; outer?: Quad | null }) => Wear;
}

export interface Scripts { BinderCentering: Centering; BinderGradeScale: GradeScale; BinderCardWear: CardWear }

export function load(): Scripts {
  const sandbox = { window: {} as Scripts, Uint8Array, Uint8ClampedArray, Uint32Array, Int32Array, Float32Array, Float64Array };
  vm.createContext(sandbox);
  for (const name of ['centering.js', 'gradescale.js', 'cardwear.js']) {
    vm.runInContext(fs.readFileSync(path.join(import.meta.dirname, '../../../public', name), 'utf8'), sandbox);
  }
  return sandbox.window;
}
