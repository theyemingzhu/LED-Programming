// The piece as a film sees it: real sizes, in millimetres, with the wall at z = 0 and
// the person looking from +z. Built from the Build tab's order (lib/woodStack.js).
// Pure: the wood arrives as boxes, so this can be read without a browser.
import { stripFacingAngle } from '../stripFacing.js';

export const WOOD_MM = 6;        // the sheets Adrian cuts
export const MAX_SHEETS = 8;     // what the renderer can hold; nearer sheets win
const LIT_GAP_MM = 16;           // room for a strip between two sheets
const TIGHT_GAP_MM = 0.8;        // two sheets with nothing between them
const REST_MM = 8;               // off the wall when no light shines on it
const SMALLEST_MM = 260;         // a file drawn without a real size still gets a believable one
const LARGEST_MM = 2600;

const AIM_CODE = { back: 0, side: 1, front: 2 };

function union(boxes) {
  if (!boxes.length) return null;
  const x = Math.min(...boxes.map(box => box.x));
  const y = Math.min(...boxes.map(box => box.y));
  return { x, y, w: Math.max(...boxes.map(box => box.x + box.w)) - x, h: Math.max(...boxes.map(box => box.y + box.h)) - y };
}

function ledBox(strips) {
  const box = { x1: Infinity, y1: Infinity, x2: -Infinity, y2: -Infinity };
  for (const strip of strips) for (const { x, y } of strip.pixels || []) {
    box.x1 = Math.min(box.x1, x); box.x2 = Math.max(box.x2, x);
    box.y1 = Math.min(box.y1, y); box.y2 = Math.max(box.y2, y);
  }
  return box.x1 <= box.x2 ? { x: box.x1, y: box.y1, w: box.x2 - box.x1, h: box.y2 - box.y1 } : null;
}

// Where each sheet sits, wall first: [{ back, front }] in mm.
function sheetDepths(count, depthsWithLight, wallGap) {
  const out = [];
  let at = depthsWithLight.has(0) ? wallGap : REST_MM;
  for (let i = 0; i < count; i += 1) {
    out.push({ back: at, front: at + WOOD_MM });
    at += WOOD_MM + (depthsWithLight.has(i + 1) ? LIT_GAP_MM : TIGHT_GAP_MM);
  }
  return out;
}

/**
 * `picture`   stackPicture(): the sheets and lights, back to front
 * `boxes`     one artwork box { x, y, w, h } per sheet
 * `strips`    the strips that show (reflected copies included)
 * `stacked`   the owner has arranged the stack, so the way each light faces is a choice
 * Returns null when there is nothing to film.
 */
export function buildFilmScene({ picture, boxes = [], strips = [], pxPerMm = 0, wallGap = 30, stacked = false } = {}) {
  const skip = Math.max(0, picture.sheets.length - MAX_SHEETS);
  const sheetCount = picture.sheets.length - skip;
  const kept = boxes.slice(skip);
  const byId = new Map(strips.map(strip => [strip.id, strip]));
  const twins = new Map();
  for (const strip of strips) if (strip.twinOf) twins.set(strip.twinOf, [...(twins.get(strip.twinOf) || []), strip]);
  const groups = picture.lights.map(light => ({
    depth: Math.max(0, light.depth - skip), aim: light.aim,
    strips: light.stripIds.flatMap(id => [byId.get(id), ...(twins.get(id) || [])]).filter(strip => strip?.pixels?.length),
  })).filter(light => light.strips.length);
  const lit = groups.flatMap(group => group.strips);
  const box = union([...kept, ledBox(lit)].filter(Boolean));
  if (!box || !(Math.max(box.w, box.h) > 0) || (!lit.length && !sheetCount)) return null;

  const drawn = Math.max(box.w, box.h) / (Number(pxPerMm) > 0 ? Number(pxPerMm) : 3.7795);
  const long = Math.max(SMALLEST_MM, Math.min(LARGEST_MM, drawn));
  const px = Math.max(box.w, box.h) / long; // artwork units in one millimetre
  const centre = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
  const sheets = sheetDepths(sheetCount, new Set(groups.filter(group => group.aim !== 'front').map(group => group.depth)), wallGap);

  const leds = [];
  for (const group of groups) {
    // Bare strips that nobody has arranged are seen from the front: with no wood to
    // hide them, that is how a piece made only of light is hung.
    const aim = !sheetCount && !stacked ? 'front' : group.aim;
    const surface = group.depth > 0 ? sheets[group.depth - 1].front : 0;
    const above = sheets[group.depth];
    // A strip that shines back is fixed to whatever is in front of it.
    const z = aim === 'back' ? (above ? above.back - 2 : surface + LIT_GAP_MM) : surface + (aim === 'side' ? 5 : 2.5);
    for (const strip of group.strips) {
      const facing = stripFacingAngle(strip);
      const points = strip.pixels;
      points.forEach((point, index) => {
        const a = points[Math.max(0, index - 1)];
        const b = points[Math.min(points.length - 1, index + 1)];
        const along = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        const dir = points.length > 1 ? { x: (b.x - a.x) / along, y: -(b.y - a.y) / along } : { x: 1, y: 0 };
        const pitch = points.length > 1 ? along / (index === 0 || index === points.length - 1 ? 1 : 2) / px : 16;
        const turn = facing === null ? null : facing * Math.PI / 180;
        leds.push({
          x: (point.x - centre.x) / px, y: -(point.y - centre.y) / px, z,
          aim: AIM_CODE[aim] ?? 0, depth: group.depth, pitch: Math.min(60, pitch),
          // Which way it runs, and which way a light on its side throws (0, 0 is both ways).
          dir, throwX: turn === null ? 0 : Math.sin(turn), throwY: turn === null ? 0 : Math.cos(turn),
          stripId: strip.twinOf || strip.id, index,
        });
      });
    }
  }
  return {
    width: box.w / px, height: box.h / px, side: long, px, centre, skip,
    sheets, leds, front: sheetCount ? sheets[sheetCount - 1].front : 6,
  };
}

/** The colour of every light, 0..255, in the order of `scene.leds`, from a frame Map (strip id -> { leds }). */
export function sceneColours(scene, frame, out = new Uint8Array(scene.leds.length * 4)) {
  scene.leds.forEach(({ stripId, index }, i) => {
    const led = frame?.get(stripId)?.leds?.[index];
    out[i * 4] = Math.max(0, Math.min(255, Number(led?.r) || 0));
    out[i * 4 + 1] = Math.max(0, Math.min(255, Number(led?.g) || 0));
    out[i * 4 + 2] = Math.max(0, Math.min(255, Number(led?.b) || 0));
    out[i * 4 + 3] = 255;
  });
  return out;
}
