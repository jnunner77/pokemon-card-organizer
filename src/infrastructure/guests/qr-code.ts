// A QR code (error correction level M, versions 1–40) as a square of modules. It makes exactly the
// codes the `qrcode` package made, quirks included, so a printed guest code stays the same.
//
// Ported from, and under the MIT licences of:
//   node-qrcode (qrcode), Copyright (c) 2012 Ryan Day
//   QRCode for JavaScript, Copyright (c) 2009 Kazuhiko Arase
//   dijkstrajs, Copyright (c) 2008 Wyatt Baldwin
//
// Permission is hereby granted, free of charge, to any person obtaining a copy of this software and
// associated documentation files (the "Software"), to deal in the Software without restriction,
// including without limitation the rights to use, copy, modify, merge, publish, distribute,
// sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions: the above copyright notice and this
// permission notice shall be included in all copies or substantial portions of the Software.
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED.
//
// "QR Code" is a registered trademark of DENSO WAVE INCORPORATED.

/** A square of modules, row by row; 1 is dark. */
export interface QrMatrix {
  readonly size: number;
  readonly modules: Uint8Array;
}

type Mode = 'numeric' | 'alphanumeric' | 'byte';

/** A run of text in one mode. */
interface Segment {
  readonly mode: Mode;
  readonly text: string;
}

const MODE_BITS: Readonly<Record<Mode, number>> = { numeric: 1, alphanumeric: 2, byte: 4 };
/** Bits of the character count, for versions below 10, below 27, and the rest. */
const COUNT_BITS: Readonly<Record<Mode, readonly [number, number, number]>> = { numeric: [10, 12, 14], alphanumeric: [9, 11, 13], byte: [8, 16, 16] };
const countBits = (mode: Mode, version: number): number => COUNT_BITS[mode][version < 10 ? 0 : version < 27 ? 1 : 2];

const ALPHANUMERIC_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';

const CODEWORDS = [
  0, 26, 44, 70, 100, 134, 172, 196, 242, 292, 346, 404, 466, 532, 581, 655, 733, 815, 901, 991, 1085,
  1156, 1258, 1364, 1474, 1588, 1706, 1828, 1921, 2051, 2185, 2323, 2465, 2611, 2761, 2876, 3034, 3196, 3362, 3532, 3706,
];
/** Error correction level M, versions 1–40. */
const BLOCKS = [1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49];
const EC_CODEWORDS = [
  10, 16, 26, 36, 48, 64, 72, 88, 110, 130, 150, 176, 198, 216, 240, 280, 308, 338, 364, 416,
  442, 476, 504, 560, 588, 644, 700, 728, 784, 812, 868, 924, 980, 1036, 1064, 1120, 1204, 1260, 1316, 1372,
];

/** An entry of a table above (they're indexed only within their length). */
const at = (table: ArrayLike<number>, i: number): number => table[i] ?? 0;

const utf8Length = (text: string): number => new TextEncoder().encode(text).length;
const dataLength = ({ mode, text }: Segment): number => (mode === 'byte' ? utf8Length(text) : text.length);
const dataBits = (mode: Mode, n: number): number =>
  mode === 'byte' ? n * 8 : mode === 'alphanumeric' ? 11 * Math.floor(n / 2) + 6 * (n % 2) : 10 * Math.floor(n / 3) + (n % 3 ? (n % 3) * 3 + 1 : 0);
const capacityBits = (version: number): number => (at(CODEWORDS, version) - at(EC_CODEWORDS, version - 1)) * 8;

// ---- splitting the text into modes ----------------------------------------------------------

const RUNS = /[0-9]+|[A-Z $%*+\-./:]+|[^A-Z0-9 $%*+\-./:]+/g;

const modesOf = (run: string): readonly Mode[] =>
  /^[0-9]/.test(run) ? ['numeric', 'alphanumeric', 'byte'] : /^[A-Z $%*+\-./:]/.test(run) ? ['alphanumeric', 'byte'] : ['byte'];

const rawSplit = (text: string): Segment[] => (text.match(RUNS) ?? []).map((run) => ({ mode: modesOf(run)[0] ?? 'byte', text: run }));

interface Node {
  readonly mode: Mode | null;
  readonly text: string;
  readonly length: number;
  /** How many characters the run of this mode ending here holds (as the library counts it). */
  run: number;
  readonly next: { readonly to: Node; readonly cost: number }[];
  cost: number;
  from: Node | null;
}

const node = (mode: Mode | null, text: string): Node => ({ mode, text, length: utf8Length(text), run: 0, next: [], cost: Infinity, from: null });

/** The cheapest way to encode the text's runs, as the library finds it (not always the true cheapest). */
function split(text: string, version: number): Segment[] {
  const start = node(null, '');
  let before: Node[] = [start];
  for (const run of text.match(RUNS) ?? []) {
    const group = modesOf(run).map((m) => node(m, run));
    for (const n of group) {
      const mode = n.mode ?? 'byte';
      for (const p of before) {
        if (p !== start && p.mode === mode) {
          p.next.push({ to: n, cost: dataBits(mode, p.run + n.length) - dataBits(mode, p.run) });
          p.run += n.length;
        } else {
          p.run = n.length; // as the library does: the previous node's count, not this one's
          p.next.push({ to: n, cost: dataBits(mode, n.length) + 4 + countBits(mode, version) });
        }
      }
    }
    before = group;
  }
  const end = node(null, '');
  for (const p of before) p.next.push({ to: end, cost: 0 });

  // Dijkstra, with the library's queue: stably sorted by cost, and only a strictly cheaper way replaces.
  start.cost = 0;
  const queue: { readonly node: Node; readonly cost: number }[] = [{ node: start, cost: 0 }];
  for (let head = queue.shift(); head; head = queue.shift()) {
    for (const { to, cost } of head.node.next) {
      const total = head.cost + cost;
      if (total < to.cost) {
        to.cost = total;
        to.from = head.node;
        queue.push({ node: to, cost: total });
        queue.sort((a, b) => a.cost - b.cost);
      }
    }
  }

  const segments: Segment[] = [];
  for (let n = end.from; n && n.mode; n = n.from) {
    const first = segments[0];
    if (first && first.mode === n.mode) segments[0] = { mode: n.mode, text: n.text + first.text };
    else segments.unshift({ mode: n.mode, text: n.text });
  }
  return segments;
}

// ---- choosing the version -------------------------------------------------------------------

/** How many characters of one mode a version holds (the library's rounding). */
function capacity(version: number, mode: Mode): number {
  const usable = capacityBits(version) - countBits(mode, version) - 4;
  if (mode === 'numeric') return Math.floor((usable / 10) * 3);
  if (mode === 'alphanumeric') return Math.floor((usable / 11) * 2);
  return Math.floor(usable / 8);
}

/** The smallest version that holds these segments, or undefined. */
function smallestVersion(segments: readonly Segment[]): number | undefined {
  const [only] = segments;
  if (!only) return 1;
  for (let v = 1; v <= 40; v++) {
    const fits =
      segments.length === 1
        ? dataLength(only) <= capacity(v, only.mode)
        : segments.reduce((bits, s) => bits + 4 + countBits(s.mode, v) + dataBits(s.mode, dataLength(s)), 0) <= capacityBits(v);
    if (fits) return v;
  }
  return undefined;
}

// ---- the data codewords ---------------------------------------------------------------------

function dataCodewords(segments: readonly Segment[], version: number): Uint8Array {
  const bytes = new Uint8Array(capacityBits(version) / 8);
  let length = 0;
  const put = (value: number, bits: number) => {
    for (let i = bits - 1; i >= 0; i--) {
      if ((value >>> i) & 1) bytes[length >> 3] = at(bytes, length >> 3) | (0x80 >> length % 8);
      length++;
    }
  };
  for (const s of segments) {
    put(MODE_BITS[s.mode], 4);
    put(dataLength(s), countBits(s.mode, version));
    if (s.mode === 'byte') for (const b of new TextEncoder().encode(s.text)) put(b, 8);
    else if (s.mode === 'numeric') {
      for (let i = 0; i < s.text.length; i += 3) {
        const group = s.text.slice(i, i + 3);
        put(Number(group), group.length * 3 + 1);
      }
    } else {
      for (let i = 0; i < s.text.length; i += 2) {
        const [a = '', b] = s.text.slice(i, i + 2);
        if (b === undefined) put(ALPHANUMERIC_CHARS.indexOf(a), 6);
        else put(ALPHANUMERIC_CHARS.indexOf(a) * 45 + ALPHANUMERIC_CHARS.indexOf(b), 11);
      }
    }
  }
  // The terminator (as room allows), then zeros to a whole byte, then the pad bytes in turn.
  if (length + 4 <= bytes.length * 8) length += 4;
  const used = Math.ceil(length / 8);
  for (let i = 0; used + i < bytes.length; i++) bytes[used + i] = i % 2 ? 0x11 : 0xec;
  return bytes;
}

// ---- Reed–Solomon over GF(256) ----------------------------------------------------------------

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = x;
  LOG[x] = i;
  x <<= 1;
  if (x & 0x100) x ^= 0x11d;
}
for (let i = 255; i < 512; i++) EXP[i] = at(EXP, i - 255);

const multiply = (a: number, b: number): number => (a === 0 || b === 0 ? 0 : at(EXP, at(LOG, a) + at(LOG, b)));

/** The error correction codewords of one block. */
function errorCorrection(data: Uint8Array, degree: number): Uint8Array {
  let generator = Uint8Array.of(1);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(generator.length + 1);
    for (const [j, c] of generator.entries()) {
      next[j] = at(next, j) ^ c;
      next[j + 1] = at(next, j + 1) ^ multiply(c, at(EXP, i));
    }
    generator = next;
  }
  const rest = new Uint8Array(data.length + degree);
  rest.set(data);
  for (let i = 0; i < data.length; i++) {
    const factor = at(rest, i);
    for (const [j, c] of generator.entries()) rest[i + j] = at(rest, i + j) ^ multiply(c, factor);
  }
  return rest.slice(data.length);
}

/** Split into blocks, add each block's error correction, and interleave them. */
function codewords(data: Uint8Array, version: number): Uint8Array {
  const total = at(CODEWORDS, version);
  const blocks = at(BLOCKS, version - 1);
  const short = blocks - (total % blocks);
  const shortData = Math.floor(data.length / blocks);
  const degree = Math.floor(total / blocks) - shortData;
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  for (let b = 0, offset = 0; b < blocks; b++) {
    const block = data.slice(offset, offset + shortData + (b < short ? 0 : 1));
    offset += block.length;
    dataBlocks.push(block);
    ecBlocks.push(errorCorrection(block, degree));
  }
  const out = new Uint8Array(total);
  let n = 0;
  for (let i = 0; i <= shortData; i++) for (const block of dataBlocks) if (i < block.length) out[n++] = at(block, i);
  for (let i = 0; i < degree; i++) for (const block of ecBlocks) out[n++] = at(block, i);
  return out;
}

// ---- drawing the symbol ---------------------------------------------------------------------

/** The number of bits `value` takes. */
const bitLength = (value: number): number => 32 - Math.clz32(value);

/** A BCH code: the data followed by the remainder of dividing it by `generator`. */
function bch(data: number, generator: number, shift: number): number {
  let d = data << shift;
  while (bitLength(d) - bitLength(generator) >= 0) d ^= generator << (bitLength(d) - bitLength(generator));
  return (data << shift) | d;
}

/** The centres of the alignment patterns' rows and columns. */
function alignmentPositions(version: number): number[] {
  if (version === 1) return [];
  const count = Math.floor(version / 7) + 2;
  const size = version * 4 + 17;
  const step = size === 145 ? 26 : Math.ceil((size - 13) / (2 * count - 2)) * 2;
  const positions = [size - 7];
  for (let i = 1; i < count - 1; i++) positions.push(at(positions, i - 1) - step);
  positions.push(6);
  return positions.reverse();
}

const MASKS: readonly ((row: number, col: number) => boolean)[] = [
  (i, j) => (i + j) % 2 === 0,
  (i) => i % 2 === 0,
  (_i, j) => j % 3 === 0,
  (i, j) => (i + j) % 3 === 0,
  (i, j) => (Math.floor(i / 2) + Math.floor(j / 3)) % 2 === 0,
  (i, j) => ((i * j) % 2) + ((i * j) % 3) === 0,
  (i, j) => (((i * j) % 2) + ((i * j) % 3)) % 2 === 0,
  (i, j) => (((i * j) % 3) + ((i + j) % 2)) % 2 === 0,
];

/** How hard the symbol would be to scan: the standard's four penalties. */
function penalty(modules: Uint8Array, size: number): number {
  const get = (row: number, col: number) => at(modules, row * size + col);
  let points = 0;
  // Runs of five or more the same, and the finder-like 1:1:3:1:1 pattern, along rows and columns.
  for (let a = 0; a < size; a++) {
    for (const line of [(b: number) => get(a, b), (b: number) => get(b, a)]) {
      let last = -1;
      let same = 0;
      let bits = 0;
      for (let b = 0; b < size; b++) {
        const module = line(b);
        if (module === last) same++;
        else {
          if (same >= 5) points += 3 + (same - 5);
          last = module;
          same = 1;
        }
        bits = ((bits << 1) & 0x7ff) | module;
        if (b >= 10 && (bits === 0x5d0 || bits === 0x05d)) points += 40;
      }
      if (same >= 5) points += 3 + (same - 5);
    }
  }
  // Blocks of two by two the same.
  for (let row = 0; row < size - 1; row++) {
    for (let col = 0; col < size - 1; col++) {
      const sum = get(row, col) + get(row, col + 1) + get(row + 1, col) + get(row + 1, col + 1);
      if (sum === 4 || sum === 0) points += 3;
    }
  }
  // How far the share of dark modules is from half, in steps of 5%.
  const dark = modules.reduce((n, m) => n + m, 0);
  return points + Math.abs(Math.ceil((dark * 100) / modules.length / 5) - 10) * 10;
}

function draw(data: Uint8Array, version: number): QrMatrix {
  const size = version * 4 + 17;
  const modules = new Uint8Array(size * size);
  const reserved = new Uint8Array(size * size);
  const set = (row: number, col: number, dark: boolean) => {
    modules[row * size + col] = dark ? 1 : 0;
    reserved[row * size + col] = 1;
  };

  // Finder patterns (with their light border) in three corners.
  for (const [row, col] of [[0, 0], [size - 7, 0], [0, size - 7]] as const) {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        if (row + r < 0 || row + r >= size || col + c < 0 || col + c >= size) continue;
        const ring = (r >= 0 && r <= 6 && (c === 0 || c === 6)) || (c >= 0 && c <= 6 && (r === 0 || r === 6));
        set(row + r, col + c, ring || (r >= 2 && r <= 4 && c >= 2 && c <= 4));
      }
    }
  }
  // Timing patterns.
  for (let i = 8; i < size - 8; i++) {
    set(i, 6, i % 2 === 0);
    set(6, i, i % 2 === 0);
  }
  // Alignment patterns, except where the finders are.
  const positions = alignmentPositions(version);
  const last = positions.length - 1;
  for (const [i, row] of positions.entries()) {
    for (const [j, col] of positions.entries()) {
      if ((i === 0 && (j === 0 || j === last)) || (i === last && j === 0)) continue;
      for (let r = -2; r <= 2; r++) for (let c = -2; c <= 2; c++) set(row + r, col + c, Math.max(Math.abs(r), Math.abs(c)) !== 1);
    }
  }
  // Format information: error correction level (M is 0) and the mask, in two places.
  const format = (mask: number) => {
    const bits = bch(mask, 0x537, 10) ^ 0x5412;
    for (let i = 0; i < 15; i++) {
      const dark = ((bits >> i) & 1) === 1;
      set(i < 6 ? i : i < 8 ? i + 1 : size - 15 + i, 8, dark);
      set(8, i < 8 ? size - i - 1 : i < 9 ? 15 - i : 15 - i - 1, dark);
    }
    set(size - 8, 8, true);
  };
  format(0);
  // Version information, from version 7.
  if (version >= 7) {
    const bits = bch(version, 0x1f25, 12);
    for (let i = 0; i < 18; i++) {
      const dark = ((bits >> i) & 1) === 1;
      set(Math.floor(i / 3), (i % 3) + size - 11, dark);
      set((i % 3) + size - 11, Math.floor(i / 3), dark);
    }
  }
  // The data, in two-module columns from the bottom right, zigzagging.
  let bit = 0;
  let step = -1;
  let row = size - 1;
  for (let right = size - 1; right > 0; right -= 2) {
    if (right === 6) right--;
    for (;;) {
      for (const col of [right, right - 1]) {
        if (reserved[row * size + col]) continue;
        modules[row * size + col] = (at(data, bit >> 3) >> (7 - (bit % 8))) & 1;
        bit++;
      }
      row += step;
      if (row < 0 || row >= size) {
        row -= step;
        step = -step;
        break;
      }
    }
  }

  const mask = (pattern: number) => {
    const dark = MASKS[pattern];
    if (!dark) return;
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        const i = r * size + c;
        if (!reserved[i] && dark(r, c)) modules[i] = at(modules, i) ^ 1;
      }
    }
  };
  let best = 0;
  let lowest = Infinity;
  for (let p = 0; p < MASKS.length; p++) {
    format(p);
    mask(p);
    const score = penalty(modules, size);
    mask(p); // undo
    if (score < lowest) {
      lowest = score;
      best = p;
    }
  }
  mask(best);
  format(best);
  return { size, modules };
}

/** The text as a QR code. Text too long for one throws. */
export function qrMatrix(text: string): QrMatrix {
  if (!text) throw new Error('No input text');
  const estimate = smallestVersion(rawSplit(text)) ?? 40;
  const segments = split(text, estimate);
  const version = smallestVersion(segments);
  if (!version) throw new Error('The amount of data is too big to be stored in a QR Code');
  return draw(codewords(dataCodewords(segments, version), version), version);
}
