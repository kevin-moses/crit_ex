import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PANEL } from '../domain.ts';

// Creep is a bitmap font, so the frame copies its glyph pixels at 1× or 2× and never antialiases.
export type Scale = 1 | 2;
type Glyph = { readonly advance: number; readonly width: number; readonly x: number; readonly top: number; readonly rows: readonly number[] };
export type BitmapFont = { readonly ascent: number; readonly descent: number; readonly glyphs: ReadonlyMap<number, Glyph> };
export type Box = { readonly x: number; readonly y: number; readonly w: number; readonly h: number };

export function parseBdf(source: string): BitmapFont {
  const property = (name: string) => {
    const match = source.match(new RegExp(`^${name} (-?\\d+)`, 'm'));
    if (!match) throw new Error(`BDF has no ${name}`);
    return Number(match[1]);
  };
  const glyphs = new Map<number, Glyph>();
  for (const block of source.split(/^STARTCHAR\b.*$/m).slice(1)) {
    const code = Number(block.match(/^ENCODING (-?\d+)/m)?.[1] ?? -1);
    const advance = block.match(/^DWIDTH (-?\d+)/m);
    const bbx = block.match(/^BBX (-?\d+) (-?\d+) (-?\d+) (-?\d+)/m);
    const bitmap = block.match(/^BITMAP\s*$([\s\S]*?)^ENDCHAR/m);
    if (code < 0 || !advance || !bbx || !bitmap) continue;
    const [width, height, x, y] = bbx.slice(1).map(Number);
    // Each row is hex padded to whole bytes, glyph pixels from the high bit.
    const rows = bitmap[1].trim().split(/\s+/).filter(Boolean).map(hex => parseInt(hex, 16) >> (hex.length * 4 - width));
    glyphs.set(code, { advance: Number(advance[1]), width, x, top: y + height, rows });
  }
  return { ascent: property('FONT_ASCENT'), descent: property('FONT_DESCENT'), glyphs };
}

export const CREEP = parseBdf(readFileSync(resolve(import.meta.dirname, '../../assets/fonts/creep.bdf'), 'utf8'));
export const CELL = CREEP.ascent + CREEP.descent;
const MISSING = CREEP.glyphs.get('?'.codePointAt(0)!)!;
const STRIDE = Math.ceil(PANEL.width / 8);

function glyph(char: string): Glyph {
  return CREEP.glyphs.get(char.codePointAt(0)!) ?? MISSING;
}

export function textWidth(text: string, scale: Scale): number {
  let width = 0;
  for (const char of text) width += glyph(char).advance * scale;
  return width;
}

// Draws one line with its cell's top edge at y. Pixels outside the clip box stay white.
export function drawText(bits: Uint8Array, text: string, x: number, y: number, scale: Scale, clip: Box): void {
  const baseline = y + CREEP.ascent * scale;
  let pen = x;
  for (const char of text) {
    const g = glyph(char);
    g.rows.forEach((row, r) => {
      for (let col = 0; col < g.width; col++) {
        if (!((row >> (g.width - 1 - col)) & 1)) continue;
        const px = pen + (g.x + col) * scale, py = baseline - (g.top - r) * scale;
        for (let dy = 0; dy < scale; dy++) {
          for (let dx = 0; dx < scale; dx++) {
            const ix = px + dx, iy = py + dy;
            if (ix >= clip.x && ix < clip.x + clip.w && iy >= clip.y && iy < clip.y + clip.h) {
              bits[iy * STRIDE + (ix >> 3)] |= 0x80 >> (ix & 7);
            }
          }
        }
      }
    });
    pen += g.advance * scale;
  }
}

export function layoutText(text: string, scale: Scale, width: number): string[] {
  const lines: string[] = [];
  let line = '';
  function finishLine() {
    lines.push(line);
    line = '';
  }
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? line + ' ' + word : word;
    if (textWidth(next, scale) <= width) {
      line = next;
      continue;
    }
    if (line) finishLine();
    if (textWidth(word, scale) <= width) {
      line = word;
      continue;
    }
    for (const char of word) {
      if (line && textWidth(line + char, scale) > width) finishLine();
      line += char;
    }
  }
  if (line) finishLine();
  return lines;
}

export function ellipsize(lines: readonly string[], scale: Scale, maxLines: number, width: number): string[] {
  const kept = lines.slice(0, maxLines);
  const last = Array.from(kept.pop() ?? '');
  while (last.length && textWidth(last.join('') + '…', scale) > width) last.pop();
  kept.push(last.join('') + '…');
  return kept;
}
