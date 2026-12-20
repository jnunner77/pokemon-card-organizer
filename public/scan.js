/* Find a card → Scan: what the phone's camera sees, as the page needs it. The text the card reader (Tesseract.js, which
   the binder serves itself, in app.js) finds along the card's bottom edge becomes the number printed there ("199/165",
   "TG10/TG30", "SWSH050"), the set code beside it ("MEW", "SV2a") and the searches to try, in order. Also which part of
   the camera picture to read, and how to turn it to grey for the reader. When Claude is on it reads the whole card first and
   what it read (fromReading) is searched the same way; the phone reads the strip as the backup.
   A plain script: the page uses window.BinderScan, and the tests load it the same way. */
(function (root) {
  "use strict";

  /* The strip along the bottom of the card's outline where the number, set code and language are printed (fractions of the outline's height). */
  const STRIP = { top: 0.86, bottom: 1 };

  /* Language marks printed beside the set code; EN and JP/JPN say which language the card is. */
  const MARKERS = { EN: "en", JP: "ja", JPN: "ja", DE: null, FR: null, IT: null, ES: null, PT: null, NL: null, KO: null, KR: null, ZH: null, CN: null, TW: null };
  const DIGITS = { O: "0", o: "0", I: "1", l: "1", S: "5", B: "8", Z: "2" };
  const SLASH = /(?<![0-9])((?:[A-Z]{2,4})?)([0-9OoIlSB]{1,3})\s*\/\s*((?:[A-Z]{2,4})?)([0-9OoIlSBZ]{2,3})(?![0-9])/gi;
  const PROMO = /\b(SWSH|SM|XY|BW|DP|HGSS)\s?([0-9OoIlSB]{2,3})\b/gi;

  const real = s => /[0-9]/.test(s);
  const digits = s => String(s).replace(/[OoIlSBZ]/g, c => DIGITS[c]);

  function normalise(text) {
    return String(text || "").normalize("NFKC").replace(/\|/g, "I").replace(/\s+/g, " ").replace(/ ?\/ ?/g, "/");
  }

  /* After a ©, whatever follows is a copyright line, not a number. */
  const afterCopyright = (text, at) => /©\s*[0-9A-Za-z]*$/.test(text.slice(0, at));

  function slashNumber(text) {
    SLASH.lastIndex = 0;
    for (let m; (m = SLASH.exec(text)); ) {
      const [, pl, a, pr, b] = m;
      if (!real(a) || !real(b) || afterCopyright(text, m.index)) continue;
      const prefix = pr.toUpperCase();
      if (prefix && pl && pl.toUpperCase() !== prefix) continue;
      return { number: `${prefix}${digits(a)}/${prefix}${digits(b)}`, at: prefix ? m.index : m.index + pl.length };
    }
    return null;
  }

  function promoNumber(text) {
    PROMO.lastIndex = 0;
    for (let m; (m = PROMO.exec(text)); ) {
      if (!real(m[2]) || afterCopyright(text, m.index)) continue;
      return { number: `${m[1].toUpperCase()}${digits(m[2])}`, at: m.index };
    }
    return null;
  }

  /* The set code among the words before position `at` (the number's), nearest first: language marks and single letters
     (regulation marks) are skipped; the first word shaped like a set code is it; any other word ends the search. */
  function setCode(text, at) {
    const words = text.slice(0, at).match(/[A-Za-z0-9]+/g) || [];
    let lang = null;
    for (let i = words.length - 1; i >= 0; i--) {
      const w = words[i], up = w.toUpperCase();
      if (Object.prototype.hasOwnProperty.call(MARKERS, up) && w === up) { if (!lang) lang = MARKERS[up]; continue; }
      if (w.length === 1) continue;
      if (/^[A-Z]{2,3}$/.test(w)) return { code: w, lang };
      if (/^[A-Z]{1,3}\d{1,2}[a-zA-Z]?$/.test(w)) return { code: w, lang: lang || "ja" };
      break;
    }
    return { code: null, lang };
  }

  /* A promo's number printed with no slash ("SVP EN 085"): only right after a set code, and only a plain 1-3 digit one. */
  function plainNumber(text) {
    const re = /(?<![0-9])([0-9]{1,3})(?![0-9])/g;
    for (let m; (m = re.exec(text)); ) {
      if (afterCopyright(text, m.index)) continue;
      const c = setCode(text, m.index);
      if (c.code && c.code !== "HP" && (/^[A-Z]{2,3}$/.test(c.code) ? c.code.endsWith("P") : true)) return { number: m[1], at: m.index };
    }
    return null;
  }

  /* The text found on the card → { number, code, lang, partial, box, queries }.
     number "199/165" | "TG10/TG30" | "SWSH050" | null; code "MEW" | "SV2a" | null; lang "en" | "ja" | null;
     partial: no number was read; box: what goes in the search box; queries: the searches to try, in order. */
  function read(text) {
    const t = normalise(text);
    const slash = slashNumber(t), promo = slash ? null : promoNumber(t), plain = slash || promo ? null : plainNumber(t);
    const found = slash || promo || plain;
    const c = promo ? { code: null, lang: null } : setCode(t, found ? found.at : t.length);
    const number = found ? found.number : null;
    const code = c.code && /^[A-Z]{2,3}$/.test(c.code) ? c.code.toUpperCase() : c.code;
    const queries = [];
    if (number) for (const q of code ? [`${code} ${number}`, number] : [number]) if (!queries.includes(q)) queries.push(q);
    return { number, code, lang: c.lang, partial: !number, box: queries[0] || (code ? `${code} ` : ""), queries };
  }

  /* What Claude read off the whole card ({name, setCode, number, language}, each null when unread) → the same shape as read(),
     so it's searched the same way: the set code and number first, then the name with the number, then the name alone. */
  function fromReading(r) {
    const reading = r || {};
    const base = read([reading.setCode, reading.number].filter(Boolean).join(" "));
    const queries = base.queries.slice();
    const name = reading.name ? String(reading.name).trim() : "";
    if (name && base.number) queries.push(`${name} ${base.number}`);
    if (name) queries.push(name);
    const unique = queries.filter((q, i) => queries.indexOf(q) === i);
    return { number: base.number, code: base.code, lang: reading.language || base.lang, name: name || null, partial: !unique.length, box: unique[0] || "", queries: unique };
  }

  /* Claude reads the whole card first when it's on for the person; the phone reads the strip as the backup. What the scan
     keeps for the note (FIND.scanned in app.js) is {read, lang, partial, by: "claude"|"phone", why}. */

  /* Whether Claude reads this person's scans: "ready" (an editor, the binder has a key and readings are left today), "spent" (no readings left today) or "off". */
  function claudeState(info, editor) {
    if (!(editor && info && info.available)) return "off";
    return info.readsLeft > 0 ? "ready" : "spent";
  }
  /* What the scan panel says about it; null when there is nothing to say. */
  function claudeNotice(state) {
    if (state === "ready") return "Cards you scan are read by Anthropic's Claude: the photo of the card in the outline is sent to it, and the binder doesn't keep it. If Claude can't read it, the phone does.";
    if (state === "spent") return "Today's Claude readings are used up, so the phone reads the card.";
    return null;
  }
  /* Why the phone reads when Claude never was asked: its readings are used up today ("spent"); nothing to say when it is off for the person. */
  function phoneWhy(state) {
    return state === "spent" ? claudeWhy({ code: "rate_limited" }) : "";
  }
  /* Why Claude didn't help, as a fragment (no capital, no full stop) for the note. */
  function claudeWhy(err) {
    const code = err && err.code;
    if (code === "rate_limited") return "today's Claude readings are used up";
    if (code === "unreadable") return "Claude couldn't read it";
    const msg = err && err.message ? String(err.message).replace(/\.\s*$/, "") : "it didn't answer";
    return `Claude unavailable: ${msg}`;
  }
  /* The server's answer ({reading}) as a scan reading, or r null with the reason when it holds nothing to search by number. */
  function fromClaude(res) {
    const r = fromReading(res && res.reading);
    if (r.partial) return { r: null, why: "Claude couldn't read a number" };
    return { r: { ...r, read: [r.name, r.code, r.number].filter(Boolean).join(" ") }, why: "" };
  }
  /* The panel's status while the phone reads. */
  function phoneStatus(why) {
    return why ? why.charAt(0).toUpperCase() + why.slice(1) + "; reading it on the phone…" : "Reading…";
  }
  /* The promise's answer, or a rejection with code "timeout" after ms. */
  function inTime(promise, ms) {
    let timer;
    const late = new Promise((_, reject) => { timer = setTimeout(() => reject({ code: "timeout", message: "it took too long" }), ms); });
    return Promise.race([promise, late]).finally(() => clearTimeout(timer));
  }
  /* Who read the card, as the note begins. */
  function readLead(sc) {
    if (sc && sc.by === "claude") return "Read by Claude";
    if (sc && sc.why) return `Read on the phone (${sc.why})`;
    return "Read from the card";
  }
  /* The note for a scan with no number to search: null when there is nothing special to say. */
  function scanNote(sc) {
    if (!sc || !sc.partial) return null;
    return (sc.why ? `Read on the phone (${sc.why}). ` : "") + "Couldn't read the card's number. Type it in the box (like 199/165), or Scan again.";
  }

  /* A picture of w × h pixels made to fit with its longest side at most `max`: smaller pictures stay as they are. */
  function fitWithin(w, h, max) {
    const k = Math.min(1, max / Math.max(w, h, 1));
    return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
  }

  /* The part of the camera picture to read, in the picture's own pixels. The video (intrinsic size) fills its box with
     object-fit: cover; `frame` is the card's outline in the box and `band` the part of it to read (fractions of its height). */
  function cropRect(video, view, frame, band) {
    const s = Math.max(view.w / video.w, view.h / video.h);
    const ox = (video.w * s - view.w) / 2, oy = (video.h * s - view.h) / 2;
    const x0 = Math.max(0, (frame.x + ox) / s), x1 = Math.min(video.w, (frame.x + frame.w + ox) / s);
    const y0 = Math.max(0, (frame.y + frame.h * band.top + oy) / s), y1 = Math.min(video.h, (frame.y + frame.h * band.bottom + oy) / s);
    const sx = Math.round(x0), sy = Math.round(y0);
    return { sx, sy, sw: Math.max(1, Math.round(x1) - sx), sh: Math.max(1, Math.round(y1) - sy) };
  }

  /* Grey, stretched to the full range (and flipped for light text on dark), in place on canvas pixels (RGBA). */
  function toGray(pixels, invert) {
    let lo = 255, hi = 0;
    const n = pixels.length, lum = i => 0.299 * pixels[i] + 0.587 * pixels[i + 1] + 0.114 * pixels[i + 2];
    for (let i = 0; i < n; i += 4) { const g = lum(i); if (g < lo) lo = g; if (g > hi) hi = g; }
    const span = hi - lo;
    for (let i = 0; i < n; i += 4) {
      let g = span > 0 ? ((lum(i) - lo) * 255) / span : lum(i);
      if (invert) g = 255 - g;
      pixels[i] = pixels[i + 1] = pixels[i + 2] = g; pixels[i + 3] = 255;
    }
    return pixels;
  }

  /* Tries the queries in order with `search` (query → {hits, more}) until one has hits; which one answered comes back with its hits.
     If none has, it's the last one tried; if a search fails, that error ends it. */
  async function firstAnswer(queries, search) {
    let out = { query: queries[queries.length - 1] || "", hits: [], more: false, error: "" };
    for (const q of queries) {
      try {
        const r = await search(q);
        out = { query: q, hits: (r && r.hits) || [], more: !!(r && r.more), error: "" };
        if (out.hits.length) break;
      } catch (err) {
        return { query: q, hits: [], more: false, error: (err && err.message) || "The card database didn't answer." };
      }
    }
    return out;
  }

  /* How far the scanner zooms in when the camera can, so a card fills the outline from a distance the lens can focus at. */
  const SCAN_ZOOM = 2;

  /* What to ask the back camera for: a high-resolution 4:3 picture, so the 3:4 view isn't cropped. zoom:true (a pan/tilt/zoom constraint, boolean or ConstrainDouble) asks Chrome for zoom permission too; without it Chrome doesn't offer zoom to change. Other browsers ignore it. */
  function cameraAsk(withZoom) {
    const video = { facingMode: { ideal: "environment" }, width: { ideal: 3264 }, height: { ideal: 2448 }, aspectRatio: { ideal: 4 / 3 } };
    if (withZoom !== false) video.zoom = true;
    return { audio: false, video };
  }

  /* The plain request, for browsers that reject the one above. */
  function cameraBasic() {
    return { audio: false, video: { facingMode: { ideal: "environment" } } };
  }

  /* The settings to apply once the camera is open, from its capabilities and current settings: continuous focus and the scan zoom, each only where supported and not already set; null when there is nothing to change. */
  function cameraTune(caps, settings) {
    const c = caps || {}, s = settings || {}, advanced = [];
    if (Array.isArray(c.focusMode) && c.focusMode.includes("continuous") && s.focusMode !== "continuous") advanced.push({ focusMode: "continuous" });
    const zr = c.zoom;
    if (zr && typeof zr.min === "number" && typeof zr.max === "number" && zr.max > 1) {
      const z = Math.min(zr.max, Math.max(zr.min, SCAN_ZOOM));
      if (Math.abs(z - (typeof s.zoom === "number" ? s.zoom : 1)) > 0.01) advanced.push({ zoom: z });
    }
    return advanced.length ? { advanced } : null;
  }

  /* The small line under the camera: the picture's real size, and the zoom when there is one. */
  function cameraNote(w, h, zoom) {
    if (!w || !h) return "";
    return `Camera ${w} × ${h}` + (typeof zoom === "number" && zoom > 1.01 ? ` · ${+zoom.toFixed(1)}× zoom` : "");
  }

  root.BinderScan = { read, fromReading, fitWithin, claudeState, claudeNotice, claudeWhy, phoneWhy, fromClaude, phoneStatus, inTime, readLead, scanNote, cropRect, toGray, firstAnswer, STRIP, ZOOM: SCAN_ZOOM, cameraAsk, cameraBasic, cameraTune, cameraNote };
})(window);
