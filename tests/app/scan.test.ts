import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, it } from 'node:test';
import { expect } from './support/expect.ts';

// public/scan.js is a plain browser script; load it the way the page does.
interface Read { number: string | null; code: string | null; lang: 'en' | 'ja' | null; partial: boolean; box: string; queries: string[] }
interface Rect { sx: number; sy: number; sw: number; sh: number }
interface Scanned { read?: string; partial?: boolean; by?: string; why?: string }
interface Info { available: boolean; readsLeft: number }
const sandbox = {
  setTimeout,
  clearTimeout,
  window: {} as {
    BinderScan: {
      read: (text: string) => Read;
      fromReading: (r: { name?: string | null; setCode?: string | null; number?: string | null; language?: 'en' | 'ja' | null }) => Read & { name: string | null };
      claudeState: (info: Info | null, editor: boolean) => string;
      claudeNotice: (state: string) => string | null;
      phoneWhy: (state: string) => string;
      claudeWhy: (err: { code?: string; message?: string } | null) => string;
      fromClaude: (res: unknown) => { r: (Read & { read: string }) | null; why: string };
      phoneStatus: (why: string) => string;
      inTime: <T>(p: Promise<T>, ms: number) => Promise<T>;
      readLead: (sc: Scanned | null) => string;
      scanNote: (sc: Scanned | null) => string | null;
      fitWithin: (w: number, h: number, max: number) => { w: number; h: number };
      cropRect: (v: { w: number; h: number }, view: { w: number; h: number }, f: { x: number; y: number; w: number; h: number }, b: { top: number; bottom: number }) => Rect;
      toGray: (p: Uint8ClampedArray, invert: boolean) => Uint8ClampedArray;
      firstAnswer: (q: string[], s: (q: string) => Promise<{ hits?: { id: string }[]; more?: boolean }>) => Promise<{ query: string; hits: { id: string }[]; more: boolean; error: string }>;
      STRIP: { top: number; bottom: number };
      ZOOM: number;
      cameraAsk: (withZoom?: boolean) => unknown;
      cameraBasic: () => unknown;
      cameraTune: (caps: unknown, settings: unknown) => { advanced: unknown[] } | null;
      cameraNote: (w: number, h: number, zoom?: number) => string;
    };
  },
};
vm.runInNewContext(fs.readFileSync(path.join(import.meta.dirname, '../../public/scan.js'), 'utf8'), sandbox);
const { read, fromReading, fitWithin, claudeState, claudeNotice, claudeWhy, phoneWhy, fromClaude, phoneStatus, inTime, readLead, scanNote, cropRect, toGray, firstAnswer, STRIP, cameraAsk, cameraBasic, cameraTune, cameraNote } = sandbox.window.BinderScan;

describe('reading a card from its text', () => {
  it('takes the set code, number and language, and ignores the artist, regulation mark and rarity', () => {
    const r = read('Illus. 5ban Graphics G MEW EN 199/165 ★');
    expect(r).toMatchObject({ code: 'MEW', number: '199/165', lang: 'en', partial: false, box: 'MEW 199/165' });
    expect(r.queries).toEqual(['MEW 199/165', '199/165']);
  });

  it('repairs digits the reader mistook for letters, and stray spaces', () => {
    for (const t of ['MEW EN l99/I65', '199 / 165', '199/16S', '|99/165']) expect(read(t).number).toBe('199/165');
  });

  it('reads numbers with letters: trainer gallery, galarian gallery, shiny vault', () => {
    expect(read('TG10/TG30').number).toBe('TG10/TG30');
    expect(read('TG1O/TG30').number).toBe('TG10/TG30');
    expect(read('GG01/GG70').number).toBe('GG01/GG70');
    expect(read('SV107/SV122').number).toBe('SV107/SV122');
  });

  it('reads a promo number printed without a slash', () => {
    for (const t of ['SWSH050', 'SWSHO5O']) {
      const r = read(t);
      expect(r).toMatchObject({ number: 'SWSH050', code: null, queries: ['SWSH050'] });
    }
    expect(read('SVP EN 085')).toMatchObject({ code: 'SVP', number: '085', lang: 'en', queries: ['SVP 085', '085'] });
  });

  it('ignores copyright lines and years', () => {
    expect(read('©1999 Wizards 4/102')).toMatchObject({ number: '4/102', code: null, queries: ['4/102'] });
    expect(read('©2023 Pokémon/Nintendo/Creatures/GAME FREAK').number).toBeNull();
    expect(read('©2023/2024 Pokémon 123 HP 120').number).toBeNull();
  });

  it('reads a Japanese set code and leaves the rarity letters', () => {
    const r = read('SV2a 199/165 SAR');
    expect(r).toMatchObject({ code: 'SV2a', number: '199/165', lang: 'ja' });
    expect(r.queries).toEqual(['SV2a 199/165', '199/165']);
    expect(read('JPN S12a 098/172').lang).toBe('ja');
  });

  it('with no number, offers the set code for the box and nothing to search', () => {
    expect(read('MEW EN')).toMatchObject({ number: null, code: 'MEW', partial: true, box: 'MEW ', queries: [] });
    for (const t of ['', 'x ~ . ;; 1']) expect(read(t)).toMatchObject({ number: null, code: null, partial: true, box: '', queries: [] });
  });
});

describe('searching what Claude read from the whole card', () => {
  it('searches the set code and number, then the name with the number, then the name', () => {
    const r = fromReading({ name: 'Pikachu', setCode: 'SVI', number: '063/198', language: 'en' });
    expect(r).toMatchObject({ code: 'SVI', number: '063/198', lang: 'en', partial: false, box: 'SVI 063/198' });
    expect(r.queries).toEqual(['SVI 063/198', '063/198', 'Pikachu 063/198', 'Pikachu']);
  });

  it('searches the number alone when there is no set code', () => {
    const r = fromReading({ name: null, setCode: null, number: 'TG10/TG30', language: null });
    expect(r).toMatchObject({ number: 'TG10/TG30', partial: false, box: 'TG10/TG30', lang: null });
    expect(r.queries).toEqual(['TG10/TG30']);
  });

  it('searches the name when that is all there is', () => {
    const r = fromReading({ name: ' Mew ', setCode: null, number: null, language: 'ja' });
    expect(r).toMatchObject({ number: null, partial: false, box: 'Mew', lang: 'ja' });
    expect(r.queries).toEqual(['Mew']);
  });

  it('is partial with nothing to search, and keeps a set code Claude read for the box to show', () => {
    expect(fromReading({ name: null, setCode: null, number: null, language: null })).toMatchObject({ partial: true, box: '', queries: [] });
    expect(fromReading({ name: null, setCode: 'SVI', number: null, language: 'en' })).toMatchObject({ partial: true, queries: [], lang: 'en' });
    expect(fromReading(null as never)).toMatchObject({ partial: true });
  });

  it("lets Claude's language win over the one the set code suggests", () => {
    expect(fromReading({ name: null, setCode: 'SV2a', number: '025/165', language: 'en' }).lang).toBe('en');
    expect(fromReading({ name: null, setCode: 'SV2a', number: '025/165', language: null }).lang).toBe('ja');
  });
});

describe('Claude first, the phone as the backup', () => {
  it('says whether Claude reads for the person', () => {
    expect(claudeState({ available: true, readsLeft: 5 }, true)).toBe('ready');
    expect(claudeState({ available: true, readsLeft: 0 }, true)).toBe('spent');
    expect(claudeState({ available: true, readsLeft: 5 }, false)).toBe('off');
    expect(claudeState({ available: false, readsLeft: 5 }, true)).toBe('off');
    expect(claudeState(null, true)).toBe('off');
  });

  it('says what the panel tells', () => {
    expect(claudeNotice('ready')).toBe("Cards you scan are read by Anthropic's Claude: the photo of the card in the outline is sent to it, and the binder doesn't keep it. If Claude can't read it, the phone does.");
    expect(claudeNotice('spent')).toBe("Today's Claude readings are used up, so the phone reads the card.");
    expect(claudeNotice('off')).toBeNull();
  });

  it('gives the reason Claude did not help as a fragment', () => {
    expect(claudeWhy({ code: 'rate_limited', message: 'x' })).toBe("today's Claude readings are used up");
    expect(claudeWhy({ code: 'unreadable' })).toBe("Claude couldn't read it");
    expect(claudeWhy({ code: 'upstream_error', message: "Anthropic refused the binder's API key; an administrator can replace it under Administration → Scan." })).toBe("Claude unavailable: Anthropic refused the binder's API key; an administrator can replace it under Administration → Scan");
    expect(claudeWhy({ code: 'unavailable', message: "Couldn't reach the server" })).toBe("Claude unavailable: Couldn't reach the server");
    expect(claudeWhy({ code: 'timeout', message: 'it took too long' })).toBe('Claude unavailable: it took too long');
    expect(claudeWhy({ code: 'x' })).toBe("Claude unavailable: it didn't answer");
    expect(claudeWhy(null)).toBe("Claude unavailable: it didn't answer");
  });

  it('says why the phone reads when Claude was not asked', () => {
    expect(phoneWhy('spent')).toBe("today's Claude readings are used up");
    expect(phoneWhy('off')).toBe('');
    expect(phoneWhy('ready')).toBe('');
  });

  it("turns Claude's answer into a reading to search, or says it has nothing", () => {
    const full = fromClaude({ reading: { name: 'Mew', setCode: 'MEW', number: '151/165', language: 'en' } });
    expect(full.why).toBe('');
    expect(full.r).toMatchObject({ read: 'Mew MEW 151/165', queries: ['MEW 151/165', '151/165', 'Mew 151/165', 'Mew'] });
    expect(fromClaude({ reading: { name: 'Mew', setCode: null, number: null, language: null } }).r).toMatchObject({ queries: ['Mew'], read: 'Mew' });
    const none = { r: null, why: "Claude couldn't read a number" };
    expect(fromClaude({ reading: { name: null, setCode: 'SVI', number: null, language: 'en' } })).toEqual(none);
    expect(fromClaude({ reading: null })).toEqual(none);
  });

  it('says what the phone is doing', () => {
    expect(phoneStatus('')).toBe('Reading…');
    expect(phoneStatus("today's Claude readings are used up")).toBe("Today's Claude readings are used up; reading it on the phone…");
  });

  it('gives up waiting after the time', async () => {
    await expect(inTime(Promise.resolve(7), 1000)).resolves.toBe(7);
    await expect(inTime(new Promise(() => {}), 10)).rejects.toMatchObject({ code: 'timeout' });
  });

  it('begins the note with who read the card', () => {
    expect(readLead({ by: 'claude' })).toBe('Read by Claude');
    expect(readLead({ by: 'phone', why: "Claude couldn't read it" })).toBe("Read on the phone (Claude couldn't read it)");
    expect(readLead({ by: 'phone' })).toBe('Read from the card');
    expect(readLead({})).toBe('Read from the card');
  });

  it('tells a partial read, adding why the phone read it', () => {
    const usual = "Couldn't read the card's number. Type it in the box (like 199/165), or Scan again.";
    expect(scanNote({ partial: false })).toBeNull();
    expect(scanNote(null)).toBeNull();
    expect(scanNote({ partial: true })).toBe(usual);
    expect(scanNote({ partial: true, why: "Claude couldn't read it" })).toBe("Read on the phone (Claude couldn't read it). " + usual);
  });
});

describe('fitting a photo for Claude', () => {
  it('scales the longest side down to the limit, keeping the shape', () => {
    expect(fitWithin(4000, 3000, 1568)).toEqual({ w: 1568, h: 1176 });
    expect(fitWithin(3000, 4000, 1568)).toEqual({ w: 1176, h: 1568 });
  });

  it('never scales up', () => {
    expect(fitWithin(800, 600, 1568)).toEqual({ w: 800, h: 600 });
  });
});

describe('cropping the camera picture', () => {
  it('maps the outline of a card, in a box the video covers, back to video pixels', () => {
    // 1920x1080 video in a 360x480 box: scaled by 480/1080, 480 px of video width cropped away from each side...
    const s = 480 / 1080, ox = (1920 * s - 360) / 2;
    const frame = { x: 40, y: 40, w: 280, h: 400 };
    const r = cropRect({ w: 1920, h: 1080 }, { w: 360, h: 480 }, frame, STRIP);
    expect(r.sx).toBe(Math.round((40 + ox) / s));
    expect(r.sw).toBe(Math.round((40 + 280 + ox) / s) - r.sx);
    expect(r.sy).toBe(Math.round((40 + 400 * 0.86) / s));
    expect(r.sh).toBeGreaterThan(0);
    expect(r.sy + r.sh).toBeLessThanOrEqual(1080);
  });

  it('is a direct scale when the video fits the box exactly', () => {
    expect(cropRect({ w: 800, h: 600 }, { w: 400, h: 300 }, { x: 100, y: 50, w: 200, h: 200 }, { top: 0.5, bottom: 1 })).toEqual({ sx: 200, sy: 300, sw: 400, sh: 200 });
  });

  it('stays inside the picture when the outline reaches past it', () => {
    const r = cropRect({ w: 800, h: 600 }, { w: 400, h: 300 }, { x: -50, y: 200, w: 600, h: 300 }, { top: 0, bottom: 1 });
    expect(r).toEqual({ sx: 0, sy: 400, sw: 800, sh: 200 });
  });
});

describe('turning the picture to grey', () => {
  const px = (...v: number[]) => new Uint8ClampedArray(v);
  it('uses luminance and stretches it to the full range', () => {
    const p = toGray(px(100, 100, 100, 255, 150, 150, 150, 255), false);
    expect([...p]).toEqual([0, 0, 0, 255, 255, 255, 255, 255]);
    const q = toGray(px(255, 0, 0, 255, 0, 0, 0, 255), false);
    expect(q[0]).toBe(255);
    expect(q[4]).toBe(0);
  });
  it('can swap light and dark', () => {
    expect([...toGray(px(100, 100, 100, 255, 150, 150, 150, 255), true)]).toEqual([255, 255, 255, 255, 0, 0, 0, 255]);
  });
  it('leaves a flat picture flat', () => {
    expect([...toGray(px(80, 80, 80, 255, 80, 80, 80, 255), false)]).toEqual([80, 80, 80, 255, 80, 80, 80, 255]);
  });
});

describe('trying the searches in order', () => {
  const answers = (m: Record<string, { id: string }[]>) => async (q: string) => ({ hits: m[q] ?? [], more: false });
  it('stops at the first search with hits and says which one answered', async () => {
    const asked: string[] = [];
    const r = await firstAnswer(['MEW 199/165', '199/165'], async (q) => { asked.push(q); return { hits: [{ id: 'a' }] }; });
    expect(r).toEqual({ query: 'MEW 199/165', hits: [{ id: 'a' }], more: false, error: '' });
    expect(asked).toEqual(['MEW 199/165']);
  });
  it('falls back to the number alone', async () => {
    const r = await firstAnswer(['MEW 199/999', '199/999'], answers({ '199/999': [{ id: 'x' }] }));
    expect(r.query).toBe('199/999');
    expect(r.hits).toHaveLength(1);
  });
  it('ends with the last query and no hits when nothing matches', async () => {
    expect(await firstAnswer(['a b', 'b'], answers({}))).toEqual({ query: 'b', hits: [], more: false, error: '' });
  });
  it('stops on a failed search and reports it', async () => {
    const r = await firstAnswer(['a b', 'b'], async () => { throw new Error('down'); });
    expect(r).toEqual({ query: 'a b', hits: [], more: false, error: 'down' });
  });
});

describe('camera settings', () => {
  it('asks the back camera for a high-resolution 4:3 picture', () => {
    expect(cameraAsk()).toEqual({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 3264 }, height: { ideal: 2448 }, aspectRatio: { ideal: 4 / 3 }, zoom: true } });
    expect(cameraAsk(false)).toEqual({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 3264 }, height: { ideal: 2448 }, aspectRatio: { ideal: 4 / 3 } } });
    expect(cameraBasic()).toEqual({ audio: false, video: { facingMode: { ideal: 'environment' } } });
  });
  it('turns on continuous focus and 2x zoom where supported', () => {
    expect(cameraTune({ focusMode: ['manual', 'continuous'], zoom: { min: 1, max: 7 } }, { zoom: 1, focusMode: 'single-shot' })).toEqual({ advanced: [{ focusMode: 'continuous' }, { zoom: 2 }] });
  });
  it('keeps the zoom within what the camera allows', () => {
    expect(cameraTune({ zoom: { min: 1, max: 1.5 } }, {})).toEqual({ advanced: [{ zoom: 1.5 }] });
    expect(cameraTune({ zoom: { min: 2.5, max: 5 } }, {})).toEqual({ advanced: [{ zoom: 2.5 }] });
    expect(cameraTune({ zoom: { min: 1, max: 1 } }, {})).toBeNull();
  });
  it('changes nothing that is already set, or not supported', () => {
    expect(cameraTune({ focusMode: ['continuous'], zoom: { min: 1, max: 7 } }, { zoom: 2, focusMode: 'continuous' })).toBeNull();
    expect(cameraTune({}, {})).toBeNull();
    expect(cameraTune(null, null)).toBeNull();
    expect(cameraTune({ focusMode: 'continuous', zoom: { min: 'a', max: 'b' } }, {})).toBeNull();
  });
  it('describes the picture and zoom', () => {
    expect(cameraNote(3024, 4032, 2)).toBe('Camera 3024 × 4032 · 2× zoom');
    expect(cameraNote(1080, 1920, 1)).toBe('Camera 1080 × 1920');
    expect(cameraNote(1080, 1920, undefined)).toBe('Camera 1080 × 1920');
    expect(cameraNote(0, 0, 2)).toBe('');
    expect(cameraNote(3024, 4032, 2.25)).toMatch(/· 2\.3× zoom$/);
  });
});
