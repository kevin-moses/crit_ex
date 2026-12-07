import { createCanvas } from '@napi-rs/canvas';
import { FRAME_BYTES, PANEL, type Card } from '../domain.ts';
import { FULL } from '../growth.ts';
import { drawVines, growVines, type Rect } from './vines.ts';
import { CELL, drawText, ellipsize, layoutText, textWidth, type Scale } from './text.ts';

const PAD = 6;
const WIDTH = PANEL.width - 2 * PAD;
const HEIGHT = PANEL.height - 2 * PAD;
const BOX = { x: PAD, y: PAD, w: WIDTH, h: HEIGHT };
// Creep's 11 px cell, doubled first. Each line adds a little leading below its cell.
const TEXT_SCALES = [2, 1] as const satisfies readonly Scale[];
const LINE_HEIGHT = { 2: 24, 1: 12 } satisfies Record<Scale, number>;
const FOOTER = { scale: 1, height: CELL + 4 } as const;
export type CardLayout = { fit: 'text' | 'cut'; scale: Scale; lines: readonly string[] };

export function layoutCard(text: string, height: number = HEIGHT): CardLayout {
  for (const scale of TEXT_SCALES) {
    const lines = layoutText(text, scale, WIDTH);
    const maxLines = Math.floor(height / LINE_HEIGHT[scale]);
    if (lines.length <= maxLines) return { fit: 'text', scale, lines };
    if (scale === 1) return { fit: 'cut', scale, lines: ellipsize(lines, scale, maxLines, WIDTH) };
  }
  throw new Error('No text scales configured');
}

// The note's own pixels, and the boxes the vines keep clear of.
export function drawNote(card: Card): { bits: Uint8Array; keepOut: Rect[] } {
  const bits = new Uint8Array(FRAME_BYTES);
  const bodyHeight = card.footer ? HEIGHT - FOOTER.height : HEIGHT;
  const layout = layoutCard(card.text, bodyHeight);
  const lineHeight = LINE_HEIGHT[layout.scale];
  const lead = Math.floor((lineHeight - CELL * layout.scale) / 2);
  const top = PAD + Math.floor((bodyHeight - layout.lines.length * lineHeight) / 2);
  const keepOut = layout.lines.map((line, i) => {
    const y = top + i * lineHeight;
    drawText(bits, line, PAD, y + lead, layout.scale, BOX);
    return { x: PAD, y, w: textWidth(line, layout.scale), h: lineHeight };
  });
  if (card.footer) {
    // The font is monospaced, so a footer that fits keeps its spaces as columns.
    const line = textWidth(card.footer, FOOTER.scale) <= WIDTH ? card.footer
      : ellipsize(layoutText(card.footer, FOOTER.scale, WIDTH), FOOTER.scale, 1, WIDTH)[0];
    const w = textWidth(line, FOOTER.scale);
    const x = PAD + Math.floor((WIDTH - w) / 2);
    const band = PAD + HEIGHT - FOOTER.height;
    drawText(bits, line, x, band + 2, FOOTER.scale, BOX);
    keepOut.push({ x, y: band, w, h: FOOTER.height });
  }
  return { bits, keepOut };
}

export function renderFrame(card: Card): Uint8Array {
  const { bits, keepOut } = drawNote(card);
  drawVines(bits, growVines(card.growth.seed), card.growth.iteration / FULL, keepOut);
  return bits;
}

export function bitsToPng(bits: Uint8Array, width: number = PANEL.width, height: number = PANEL.height): Buffer {
  const stride = Math.ceil(width / 8);
  if (bits.length !== stride * height) throw new Error('Frame length does not match the panel');
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(width, height);
  image.data.fill(255);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (bits[y * stride + (x >> 3)] & (0x80 >> (x % 8))) {
        const i = 4 * (y * width + x);
        image.data.fill(0, i, i + 3);
      }
    }
  }
  ctx.putImageData(image, 0, 0);
  return canvas.toBuffer('image/png');
}
