import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

// public/scan.js is a plain browser script; load it the way the page does.
interface Read { number: string | null; code: string | null; lang: 'en' | 'ja' | null; partial: boolean; box: string; queries: string[] }
interface Rect { sx: number; sy: number; sw: number; sh: number }
interface Scanned { read?: string; partial?: boolean; photo?: unknown; claude?: string; by?: string; asking?: boolean; claudeError?: string }
const sandbox = {
  window: {} as {
    BinderScan: {
      read: (text: string) => Read;
      fromReading: (r: { name?: string | null; setCode?: string | null; number?: string | null; language?: 'en' | 'ja' | null }) => Read & { name: string | null };
      shouldAskClaude: (sc: Scanned | null) => boolean;
      claudeTail: (sc: Scanned | null) => string;
      readLead: (sc: Scanned | null) => string;
      scanNote: (sc: Scanned | null) => string | null;
      ASKING: string;
      fitWithin: (w: number, h: number, max: number) => { w: number; h: number };
      cropRect: (v: { w: number; h: number }, view: { w: number; h: number }, f: { x: number; y: number; w: number; h: number }, b: { top: number; bottom: number }) => Rect;
      toGray: (p: Uint8ClampedArray, invert: boolean) => Uint8ClampedArray;
      firstAnswer: (q: string[], s: (q: string) => Promise<{ hits?: { id: string }[]; more?: boolean }>) => Promise<{ query: string; hits: { id: string }[]; more: boolean; error: string }>;
      STRIP: { top: number; bottom: number };
    };
  },
};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../../public/scan.js'), 'utf8'), sandbox);
const { read, fromReading, fitWithin, shouldAskClaude, claudeTail, readLead, scanNote, ASKING, cropRect, toGray, firstAnswer, STRIP } = sandbox.window.BinderScan;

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

describe('when Claude is asked, and what the note says', () => {
  const photo = {};
  it('asks only for a scan that holds its photo, with Claude on, and not while a request is on its way', () => {
    expect(shouldAskClaude({ photo, claude: 'ready' })).toBe(true);
    expect(shouldAskClaude({ photo, claude: 'off' })).toBe(false);
    expect(shouldAskClaude({ photo, claude: 'spent' })).toBe(false);
    expect(shouldAskClaude({ photo: null, claude: 'ready' })).toBe(false);
    expect(shouldAskClaude({ photo, claude: 'ready', asking: true })).toBe(false);
    expect(shouldAskClaude(null)).toBe(false);
  });

  it('does not ask a second time: the photo is let go when asked, and Claude\'s own reading has none', () => {
    const sc: Scanned = { photo, claude: 'ready' };
    expect(shouldAskClaude(sc)).toBe(true);
    sc.photo = null; // scanClaude lets the photo go as it sends it
    expect(shouldAskClaude(sc)).toBe(false);
    expect(shouldAskClaude({ photo, claude: 'ready', by: 'claude' })).toBe(false);
  });

  it('says it is asking Claude', () => {
    expect(scanNote({ asking: true, partial: true })).toBe(ASKING);
    expect(ASKING).toBe("The phone couldn't read it; asking Claude…");
  });

  it('tells a partial read as before, with Claude off, adding why Claude was not asked after it', () => {
    const usual = "Couldn't read the card's number. Type it in the box (like 199/165), or Scan again.";
    expect(scanNote({ partial: true, claude: 'off' })).toBe(usual);
    expect(scanNote({ partial: true, claude: 'spent' })).toBe(usual + " Today's Claude readings are used up.");
    expect(scanNote({ partial: true, claude: 'ready', claudeError: "Couldn't reach Claude: timed out" })).toBe(usual + " Couldn't reach Claude: timed out");
  });

  it('says Claude read it, even when there was no number', () => {
    expect(scanNote({ partial: true, by: 'claude', read: 'Mew SVI' })).toMatch(/^Read by Claude: Mew SVI\. Couldn't read a number\. Type it/);
    expect(scanNote({ partial: false, by: 'claude', read: 'Mew' })).toBeNull();
    expect(readLead({ by: 'claude' })).toBe('Read by Claude');
    expect(readLead({})).toBe('Read from the card');
  });

  it('adds nothing after a no-match note when Claude is off or ready, and says why otherwise', () => {
    expect(claudeTail({ claude: 'off' })).toBe('');
    expect(claudeTail({ claude: 'ready' })).toBe('');
    expect(claudeTail({ claude: 'spent' })).toBe(" Today's Claude readings are used up.");
    expect(claudeTail({ claude: 'ready', claudeError: 'Claude could not read it' })).toBe(' Claude could not read it');
    expect(claudeTail(null)).toBe('');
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
