// Shapes that repeat are said as one: "Petals × 8". Pure.
import { isRealName } from './artworkReading.js';

const MIN_REPEAT = 3;

const sizeOf = strip => {
  let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
  let around = 0;
  const pixels = strip.pixels || [];
  for (const p of pixels) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
  const middle = { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
  // The mean reach from the middle does not change when a shape is turned.
  for (const p of pixels) around += Math.hypot(p.x - middle.x, p.y - middle.y);
  return pixels.length ? around / pixels.length : 0;
};
const near = (a, b, share) => Math.abs(a - b) <= Math.max(a, b) * share;

/** How many times one shape repeats in these strips, or 0 when they are not all the same. */
export function repeatCount(strips) {
  const list = (strips || []).filter(strip => strip && !strip.twinOf);
  if (list.length < MIN_REPEAT) return 0;
  const [head] = list;
  const count = Number(head.pixelCount) || 0;
  const size = sizeOf(head);
  if (!size) return 0;
  return list.every(strip => near(Number(strip.pixelCount) || 0, count, 0.12) && near(sizeOf(strip), size, 0.15)) ? list.length : 0;
}

/** The name of one of them: "Petals" -> "Petal". Empty when the name is not a plural. */
export function oneOf(name) {
  const text = String(name || '').trim();
  if (!isRealName(text) || !/[a-z]s$/i.test(text) || /(ss|us|is)$/i.test(text)) return '';
  if (/ies$/i.test(text)) return `${text.slice(0, -3)}y`;
  if (/(leaves|halves|wolves|shelves)$/i.test(text)) return `${text.slice(0, -3)}f`;
  if (/(ch|sh|x|ss)es$/i.test(text)) return text.slice(0, -2);
  return text.slice(0, -1);
}

/** "Petals" and 8 -> "Petals × 8"; a name that already counts ("8 petals") stays. */
export const repeatMark = (name, count) => (count && !/^\d/.test(String(name || '')) ? `× ${count}` : '');
