import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, it } from 'node:test';
import { expect } from './support/expect.ts';

// public/autocapture.js is a plain browser script; load it the way the page does.
interface Box { x: number; y: number; w: number; h: number }
interface Detection { found: boolean; rect: Box; sides: Record<'top' | 'bottom' | 'left' | 'right', { pos: number; cover: number }> }
interface State { phase: 'armed' | 'waitclear'; hits: number; last: Box | null; clear: number }
interface Stepped { state: State; fire: boolean; seen: boolean; progress: number }
interface Opts { hold: number; clear: number; motion: number; shift: number }
interface AutoCapture {
  SAMPLE: { w: number; h: number };
  OPTS: Opts;
  outlineIn: (view: { w: number; h: number }, frame: Box, w: number, h: number) => Box;
  luma: (rgba: Uint8ClampedArray, w: number, h: number) => Uint8Array;
  findCard: (gray: Uint8Array, w: number, h: number, outline: Box) => Detection;
  motion: (prev: Uint8Array | null, cur: Uint8Array) => number;
  start: () => State;
  step: (state: State, det: { found: boolean; rect: Box }, moved: number) => Stepped;
  afterShot: (state: State) => State;
  pause: (state: State) => State;
}
const sandbox = { window: {} as { BinderAutoCapture: AutoCapture } };
vm.runInNewContext(fs.readFileSync(path.join(import.meta.dirname, '../../public/autocapture.js'), 'utf8'), sandbox);
const AC = sandbox.window.BinderAutoCapture;
const { w: W, h: H } = AC.SAMPLE;

// The outline as the page lays it out: 86% of the height, 63:88, centred.
const OUT: Box = { x: 0, y: 0, w: 0, h: 0 };
OUT.h = Math.round(H * 0.86); OUT.w = Math.round(OUT.h * 63 / 88); OUT.x = Math.round((W - OUT.w) / 2); OUT.y = Math.round((H - OUT.h) / 2);

function paint(bg: number, card: Box | null, fg: number): Uint8Array {
  const g = new Uint8Array(W * H).fill(bg);
  if (card) for (let y = card.y; y < card.y + card.h; y++) for (let x = card.x; x < card.x + card.w; x++) if (x >= 0 && y >= 0 && x < W && y < H) g[y * W + x] = fg;
  return g;
}
const find = (g: Uint8Array) => AC.findCard(g, W, H, OUT);

describe('outlineIn and luma', () => {
  it('scales the outline from the view to the sample', () => {
    expect(AC.outlineIn({ w: 300, h: 400 }, { x: 30, y: 20, w: 150, h: 200 }, 120, 160)).toEqual({ x: 12, y: 8, w: 60, h: 80 });
  });
  it('ignores alpha', () => {
    const g = AC.luma(new Uint8ClampedArray([255, 255, 255, 0, 0, 0, 0, 255]), 2, 1);
    expect([g[0], g[1]]).toEqual([255, 0]);
  });
});

describe('findCard', () => {
  it('finds a light card on a dark table exactly on the outline', () => {
    const d = find(paint(40, OUT, 220));
    expect(d.found).toBe(true);
    expect(Math.abs(d.rect.x - OUT.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(d.rect.y - OUT.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(d.rect.w - OUT.w)).toBeLessThanOrEqual(1);
    expect(Math.abs(d.rect.h - OUT.h)).toBeLessThanOrEqual(1);
  });
  it('finds a dark card on a light table', () => { expect(find(paint(220, OUT, 40)).found).toBe(true); });
  it('still finds a card shifted by 3 pixels', () => { expect(find(paint(40, { ...OUT, x: OUT.x + 3, y: OUT.y + 3 }, 220)).found).toBe(true); });
  it('still finds a card 5% smaller', () => {
    const w = Math.round(OUT.w * 0.95), h = Math.round(OUT.h * 0.95);
    expect(find(paint(40, { x: OUT.x + Math.round((OUT.w - w) / 2), y: OUT.y + Math.round((OUT.h - h) / 2), w, h }, 220)).found).toBe(true);
  });
  it('finds nothing in a uniform picture', () => { expect(find(paint(128, null, 0)).found).toBe(false); });
  it('does not find a card that fills 60% of the outline', () => {
    const w = Math.round(OUT.w * 0.6), h = Math.round(OUT.h * 0.6);
    expect(find(paint(40, { x: OUT.x + Math.round((OUT.w - w) / 2), y: OUT.y + Math.round((OUT.h - h) / 2), w, h }, 220)).found).toBe(false);
  });
  it('does not find a card cut off at the bottom', () => { expect(find(paint(40, { ...OUT, h: Math.round(OUT.h * 0.7) }, 220)).found).toBe(false); });
  it('does not find a landscape card', () => {
    const o: Box = { x: 4, y: 40, w: 112, h: 80 };
    expect(AC.findCard(paint(40, o, 220), W, H, o).found).toBe(false);
  });
  it('does not find a card with only three strong edges', () => {
    // The card runs off the left of the picture's lit area: its left edge is as light as the table beside it.
    const g = paint(40, OUT, 220);
    for (let y = 0; y < H; y++) for (let x = 0; x <= OUT.x; x++) g[y * W + x] = 220;
    expect(find(g).found).toBe(false);
  });
  it('does not find a card with too little contrast', () => { expect(find(paint(100, OUT, 120)).found).toBe(false); });
});

describe('motion', () => {
  it('is 0 for identical pictures, Infinity without an earlier one, and the mean difference otherwise', () => {
    const a = new Uint8Array([10, 20, 30, 40]);
    expect(AC.motion(a, a)).toBe(0);
    expect(AC.motion(null, a)).toBe(Infinity);
    expect(AC.motion(new Uint8Array([10, 20]), a)).toBe(Infinity);
    expect(AC.motion(a, new Uint8Array([12, 20, 30, 46]))).toBe(2);
  });
});

describe('step', () => {
  const R: Box = { x: 20, y: 10, w: 80, h: 140 };
  const seen = { found: true, rect: R };
  const none = { found: false, rect: R };
  const { hold, clear } = AC.OPTS;

  it('fires on exactly the hold-th steady frame', () => {
    let s = AC.start();
    for (let i = 1; i < hold; i++) {
      const r = AC.step(s, seen, 0);
      expect(r.fire).toBe(false); expect(r.seen).toBe(true); expect(r.progress).toBeCloseTo(i / hold);
      s = r.state;
    }
    const last = AC.step(s, seen, 0);
    expect(last.fire).toBe(true); expect(last.progress).toBe(1);
  });
  it('starts over at one when the picture moves', () => {
    let s = AC.step(AC.step(AC.start(), seen, 0).state, seen, 0).state;
    s = AC.step(s, seen, AC.OPTS.motion + 1).state;
    expect(s.hits).toBe(1);
  });
  it('starts over at one when the card drifts', () => {
    const s = AC.step(AC.step(AC.start(), seen, 0).state, seen, 0).state;
    expect(AC.step(s, { found: true, rect: { ...R, x: R.x + AC.OPTS.shift + 1 } }, 0).state.hits).toBe(1);
  });
  it('starts over at zero when the card is lost', () => {
    const s = AC.step(AC.step(AC.start(), seen, 0).state, seen, 0).state;
    const r = AC.step(s, none, 0);
    expect(r.state.hits).toBe(0); expect(r.seen).toBe(false); expect(r.progress).toBe(0);
  });
  it('does not fire again while the card stays, re-arms once it is gone, and can fire again', () => {
    let s = AC.start(), fired = 0;
    for (let i = 0; i < hold; i++) { const r = AC.step(s, seen, 0); s = r.state; if (r.fire) fired++; }
    expect(fired).toBe(1); expect(s.phase).toBe('waitclear');
    for (let i = 0; i < hold * 3; i++) { const r = AC.step(s, seen, 0); s = r.state; expect(r.fire).toBe(false); }
    for (let i = 0; i < clear; i++) s = AC.step(s, none, 0).state;
    expect(s.phase).toBe('armed');
    for (let i = 0; i < hold; i++) { const r = AC.step(s, seen, 0); s = r.state; if (r.fire) fired++; }
    expect(fired).toBe(2);
  });
  it('waits for the outline to clear after a shot taken by hand', () => {
    const s = AC.afterShot(AC.step(AC.start(), seen, 0).state);
    expect(s.phase).toBe('waitclear'); expect(s.clear).toBe(0);
  });
  it('does not change the state it is given', () => {
    const s = AC.start(), copy = JSON.stringify(s);
    AC.step(s, seen, 0); AC.afterShot(s);
    expect(JSON.stringify(s)).toBe(copy);
  });
  it('drops steadiness when paused, but a card just taken still has to leave the outline', () => {
    const building = AC.step(AC.start(), seen, 0).state;
    expect(AC.pause(building)).toEqual(AC.start());
    const taken = AC.afterShot(AC.start());
    expect(AC.pause(taken).phase).toBe('waitclear');
    let s = AC.pause(taken);
    for (let i = 0; i < hold * 2; i++) { const r = AC.step(s, seen, 0); s = r.state; expect(r.fire).toBe(false); }
  });
});
