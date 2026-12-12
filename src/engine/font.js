// Text measurement with the game's font advances (data/font-metrics.json, built from the client's font files by
// tools/build-font-metrics.mjs).
// ASCII (default8.png): advance = last opaque column + 2; a space is 4.
// Other characters (glyph_XX.png, 16 px cells drawn at half size) follow the width table of NB-541.
// A line is 10 + line_padding px tall at scale 1; the line heights of the TTF and smooth fonts are measured (kit
// jui70-km-2, 1.26.70.3). A newline or a character MinecraftTen lacks moves the whole text to the bitmap fonts.
// A line's width is ceil(sum of advances x scale) (client 0x140e6ba60). Lines break at spaces; a word wider than the line breaks by character.
// Lines past maxHeight are dropped and the last kept line ends in "..." (client 0x146c06f90).
// One character outside the ASCII font makes the whole text take its advances from the glyph pages,
// its ASCII included (NB-527).

const inRanges = (ranges) => (cp) => ranges.some(([from, to]) => cp >= from && cp <= to);
const isHan = inRanges([[0x3400, 0x4dbf], [0x4e00, 0x9fff], [0xf900, 0xfaff]]);
const isWide = inRanges([[0x2e80, 0x303e], [0x3041, 0x4dbf], [0x4e00, 0x9fff], [0xf900, 0xfaff], [0xfe10, 0xfe19], [0xfe30, 0xfe6f], [0xff01, 0xff60], [0xffe0, 0xffe6]]);
const isHangulSyllable = inRanges([[0xac00, 0xd7af]]);
const isFixedWidth = inRanges([[0x1100, 0x11ff], [0x3000, 0x30ff], [0x3100, 0x318f], [0x31a0, 0x31bf], [0x3200, 0x9fff], [0xa960, 0xa97f], [0xd7b0, 0xd7ff], [0xf900, 0xfaff], [0xff01, 0xff5e]]);
const inkWidth = (span) => (span & 15) + 1 - (span >> 4);

function mostCommonInkWidth(page = []) {
  const counts = new Map();
  for (const span of page) if (span) counts.set(inkWidth(span), (counts.get(inkWidth(span)) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
}

export function createMeasure(metrics) {
  const pages = {};
  for (const [k, v] of Object.entries(metrics.pages || {})) pages[k] = decode(v);
  const hanWidth = (mostCommonInkWidth(pages['4E']) + 1) / 2;
  const advance = (ch, unicode) => {
    if (ch === ' ') return 4;
    const cp = ch.codePointAt(0) > 0xffff ? 0xfffd : ch.codePointAt(0);
    if (cp < 128 && !unicode) {
      const r = metrics.asciiRight[cp];
      return r < 0 ? 0 : r + 2;
    }
    const page = pages[(cp >> 8).toString(16).toUpperCase().padStart(2, '0')];
    if (!page) return 9;
    const span = page[cp & 255];
    if (!span && cp !== 0x3000) return 4;
    if (isWide(cp)) return Math.max(isHan(cp) ? hanWidth : 0, 6.5, span ? (inkWidth(span) + 1) / 2 : 0);
    if (isHangulSyllable(cp)) return 7;
    if (isFixedWidth(cp)) return 9;
    return inkWidth(span) / 2 + 1;
  };
  const smoothAdvance = (ch) => {
    const cp = ch.codePointAt(0);
    if (cp < 256) return metrics.smooth.latin[cp];
    if (isHangulSyllable(cp)) return metrics.smooth.hangul;
    return isWide(cp) ? metrics.smooth.wide : advance(ch, true);
  };
  return (text, scale = 1, maxWidth = Infinity, opts = {}) => {
    const t = String(text ?? '');
    const unicode = /[^\x00-\x7f\xa0-\xff-]/.test(t.replace(/§./g, ''));
    const font = FONTS[opts.font];
    const shown = t.replace(/§./g, '');
    const use = (advanceOf) => layoutText(t, scale, maxWidth, advanceOf, { ...opts, lineHeight: font.lineHeight });
    if (font?.kind === 'smooth') return use(smoothAdvance);
    if (font?.kind === 'ten' && /^[ -~]*$/.test(shown)) return use((ch) => metrics.ten[ch.codePointAt(0)]);
    if (font?.kind === 'rune' && /^[\n -~]*$/.test(shown)) return use((ch) => (ch === ' ' ? 4 : metrics.runeRight[ch.codePointAt(0)] + 2));
    return layoutText(t, scale, maxWidth, (ch) => advance(ch, unicode || font?.kind === 'pages'), opts);
  };
}

const FONTS = {
  rune: { kind: 'rune' },
  unicode: { kind: 'pages' },
  MinecraftTen: { kind: 'ten', lineHeight: 11.78 },
  MinecraftTenEmoticon: { kind: 'ten', lineHeight: 15 },
  smooth: { kind: 'smooth', lineHeight: 13.3 },
  OldSmoothFont: { kind: 'smooth', lineHeight: 13.3 },
  SmoothFontLatin: { kind: 'smooth', lineHeight: 13.3 },
  SmoothFontWithHangulFallback: { kind: 'smooth', lineHeight: 13.3 },
  SmoothWithEmoticons: { kind: 'smooth', lineHeight: 13.3 },
  SmoothSmall: { kind: 'smooth', lineHeight: 10 },
};

function decode(b64) {
  if (typeof Buffer !== 'undefined') return Buffer.from(b64, 'base64');
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

// Splits text into visible characters with their advance; § codes take no space, bold (from §l to §r)
// adds 1 to every glyph with an advance, spaces included. Colour codes and uppercase codes leave bold on.
function glyphs(text, scale, advance) {
  const out = [];
  let bold = false;
  const chars = [...text];
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (ch === '§' && i + 1 < chars.length) {
      const c = chars[++i];
      if (c === 'l') bold = true;
      else if (c === 'r') bold = false;
      out.push({ ch: `§${c}`, w: 0, code: true, bold });
      continue;
    }
    const a = advance(ch);
    out.push({ ch, w: (a + (bold && a > 0 ? 1 : 0)) * scale, bold });
  }
  return out;
}

const ceilWidth = (w) => Math.max(0, Math.ceil(w - 1e-6));
const sumWidth = (gs) => gs.reduce((a, g) => a + g.w, 0);

function ellipsize(line, scale, maxWidth, advance) {
  const bold = line.glyphs.length ? line.glyphs[line.glyphs.length - 1].bold : false;
  const dot = { ch: '.', w: (advance('.') + (bold ? 1 : 0)) * scale, bold };
  const dots = [dot, dot, dot];
  if (ceilWidth(sumWidth(dots)) > maxWidth) return { text: '', w: 0, glyphs: [] };
  const body = line.glyphs.slice(0, -1);
  while (body.length && ceilWidth(sumWidth(body) + sumWidth(dots)) > maxWidth) body.pop();
  const gs = [...body, ...dots];
  return { text: gs.map((g) => g.ch).join(''), w: ceilWidth(sumWidth(gs)), glyphs: gs };
}

export function layoutText(text, scale, maxWidth, advance, { linePadding = 0, maxHeight = Infinity, lineHeight = 10 } = {}) {
  const fits = (w) => ceilWidth(w) <= maxWidth + 1e-6;
  const lines = [];
  // a trailing newline adds no empty line (measured in game 2026-10-23: a body ending in "\n"
  // took two lines, not three)
  const paras = text.split('\n');
  if (paras.length > 1 && paras[paras.length - 1] === '') paras.pop();
  for (const para of paras) {
    const gs = glyphs(para, scale, advance);
    let line = [], lineW = 0, i = 0;
    const flush = () => { lines.push({ text: line.map((g) => g.ch).join(''), w: ceilWidth(lineW), glyphs: line }); line = []; lineW = 0; };
    while (i < gs.length) {
      // the next word, with the spaces before it
      let j = i;
      while (j < gs.length && gs[j].ch === ' ') j++;
      while (j < gs.length && gs[j].ch !== ' ') j++;
      const word = gs.slice(i, j);
      const wordW = sumWidth(word);
      if (fits(lineW + wordW) || line.length === 0) {
        if (!fits(lineW + wordW) && line.length === 0) {
          // a word wider than the line: break it by character
          for (const g of word) {
            if (!fits(lineW + g.w) && line.length) flush();
            if (line.length === 0 && g.ch === ' ') continue;
            line.push(g); lineW += g.w;
          }
        } else { line.push(...word); lineW += wordW; }
      } else {
        flush();
        let k = 0;
        while (k < word.length && word[k].ch === ' ') k++; // a wrapped line drops its leading spaces
        for (const g of word.slice(k)) { line.push(g); lineW += g.w; }
      }
      i = j;
    }
    flush();
  }
  const lineH = (10 + linePadding) * scale * lineHeight / 10;
  const room = Math.floor(maxHeight / lineH + 1e-6);
  const ellipsis = room >= 1 && lines.length > room;
  if (ellipsis) {
    lines.length = room;
    lines[room - 1] = ellipsize(lines[room - 1], scale, maxWidth, advance);
  }
  const w = Math.max(0, ...lines.map((l) => l.w));
  const unicode = /[^\x00-\x7f -]/u.test(text.replace(/§./gu, ''));
  return { w, h: lines.length * lineH, lines: lines.length, lineTexts: lines, ellipsis, unicode };
}
