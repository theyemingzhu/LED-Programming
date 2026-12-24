// Reads a piece the way a person would say it: "a centre, 8 petals, a ring and
// a border". Pure: it looks only at where each strip's LEDs sit, so it works on
// any strip, however it was drawn, and needs no browser.
//
// A PART is what the show composer (lib/showComposer.js) gives one look to:
//   { id, name, role, stripIds, flow, order }
//   role   'heart'  the middle the piece opens from
//          'field'  the body: most of the light
//          'accent' the small things: dots, rays, details
//          'frame'  the outermost edge
//   flow   how light travels through it (groupings.js `flow`), or null: along the wire
//   order  0 at the centre (or the bottom) to 1 at the edge (or the top)
//
// A READING is one way to divide the piece. Up to three are offered:
//   'shape'  what the drawing itself shows, from the centre out
//   'layers' as the file is layered, when its layers divide it usefully
//   'bands'  bottom, middle and top
// `recommended` is the one to start with. A file whose layers carry real names
// is taken at its word; "Layer 2" is not a name, so then the shapes decide.

const TAU = Math.PI * 2;
export const MAX_PARTS = 8;
const RING_COVER = 0.75; // of a full turn: this much round the centre is a ring
const CENTRE_REACH = 0.24; // a shape that ends inside this share of the piece is its centre
const EDGE_REACH = 0.88;
const MIN_FOLD_SCORE = 0.7;
const FOLDS = [24, 20, 18, 16, 15, 14, 12, 10, 9, 8, 7, 6, 5, 4, 3];
const MAX_MATCHED = 260; // strips compared when looking for a fold; plenty to see it, and quick

const finite = point => point && Number.isFinite(point.x) && Number.isFinite(point.y);
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const mean = list => (list.length ? list.reduce((sum, value) => sum + value, 0) / list.length : 0);

// ---- one strip, measured

// The strip's line drawn through its LEDs, at `count` even steps. A closed shape
// comes back round to its first LED.
function evenPoints(points, closed, count) {
  const line = closed && points.length > 2 ? [...points, points[0]] : points;
  if (line.length < 2) return line.slice();
  const at = [0];
  for (let i = 1; i < line.length; i += 1) at.push(at[i - 1] + dist(line[i - 1], line[i]));
  const total = at[at.length - 1];
  if (!(total > 0)) return [line[0]];
  const out = [];
  const steps = closed ? count : count - 1;
  for (let k = 0, i = 1; k < count; k += 1) {
    const target = (total * k) / steps;
    while (i < line.length - 1 && at[i] < target) i += 1;
    const t = Math.min(1, Math.max(0, (target - at[i - 1]) / ((at[i] - at[i - 1]) || 1)));
    out.push({ x: line[i - 1].x + (line[i].x - line[i - 1].x) * t, y: line[i - 1].y + (line[i].y - line[i - 1].y) * t });
  }
  return out;
}

function shapeOf(strip, index) {
  const points = (strip.pixels || []).filter(finite);
  if (!points.length) return null;
  const line = evenPoints(points, strip.closed === true, 48);
  let length = 0;
  for (let i = 1; i < line.length; i += 1) length += dist(line[i - 1], line[i]);
  if (strip.closed === true) length += dist(line[line.length - 1], line[0]);
  const x = mean(line.map(p => p.x)); const y = mean(line.map(p => p.y));
  return {
    id: strip.id, index, layerId: strip.sourceLayerId ?? null, name: String(strip.name || ''), closed: strip.closed === true,
    leds: points.length, line, length, middle: { x, y }, size: Math.max(...line.map(p => Math.hypot(p.x - x, p.y - y))),
  };
}

const boxOf = points => {
  let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
  for (const p of points) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
  return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0, middle: { x: (x0 + x1) / 2, y: (y0 + y1) / 2 } };
};

// The same shape seen from a centre: how near and far it goes, and how much of a turn it covers.
function aroundCentre(shape, centre) {
  const radii = shape.line.map(p => dist(p, centre));
  const near = Math.min(...radii); const far = Math.max(...radii);
  const seen = new Set();
  let turned = 0;
  const line = shape.closed ? [...shape.line, shape.line[0]] : shape.line;
  const SECTORS = 36;
  for (let i = 1; i < line.length; i += 1) {
    const a = Math.atan2(line[i - 1].x - centre.x, centre.y - line[i - 1].y);
    let step = Math.atan2(line[i].x - centre.x, centre.y - line[i].y) - a;
    if (step > Math.PI) step -= TAU; else if (step < -Math.PI) step += TAU;
    turned += step;
    const parts = Math.max(1, Math.ceil(Math.abs(step) / (TAU / SECTORS)));
    for (let k = 0; k <= parts; k += 1) seen.add(((Math.floor(((a + (step * k) / parts) / TAU) * SECTORS) % SECTORS) + SECTORS) % SECTORS);
  }
  return { near, far, radius: mean(radii), middleRadius: dist(shape.middle, centre), cover: seen.size / SECTORS, turns: Math.abs(turned) / TAU };
}
const isRing = seen => seen.turns >= RING_COVER && seen.cover >= RING_COVER;

// ---- the centre and the number of sides

const gapToLine = (point, line) => {
  let best = Infinity;
  for (const other of line) { const d = dist(point, other); if (d < best) best = d; }
  return best;
};

// The share of the piece (by length) that lands on itself when turned one step
// of `fold`. Whole rings land on themselves at any fold, so they do not vote.
function foldScore(shapes, centre, fold, reach) {
  const cos = Math.cos(TAU / fold); const sin = Math.sin(TAU / fold);
  const turn = p => ({ x: centre.x + (p.x - centre.x) * cos - (p.y - centre.y) * sin, y: centre.y + (p.x - centre.x) * sin + (p.y - centre.y) * cos });
  const slack = reach * 0.025;
  let matched = 0; let total = 0;
  for (const shape of shapes) {
    total += shape.length;
    const middle = turn(shape.middle);
    const probes = [0, 8, 16, 24, 32, 40].map(i => turn(shape.line[Math.min(i, shape.line.length - 1)]));
    const partner = shapes.find(other => dist(other.middle, middle) <= slack * 1.6
      && Math.abs(other.length - shape.length) <= Math.max(shape.length * 0.08, slack)
      && probes.every(p => gapToLine(p, other.line) <= slack + other.length / 60));
    if (partner) matched += shape.length;
  }
  return total > 0 ? matched / total : 0;
}

function findCentre(shapes, box) {
  const reachOf = centre => Math.max(1e-6, ...shapes.map(shape => Math.max(...shape.line.map(p => dist(p, centre)))));
  const candidates = [box.middle];
  // The middle of the biggest closed shape, and of the smallest near the middle.
  const closed = shapes.filter(shape => shape.closed).sort((a, b) => b.size - a.size);
  if (closed.length) candidates.push(closed[0].middle);
  const small = closed.filter(shape => dist(shape.middle, box.middle) < Math.max(box.w, box.h) * 0.12).at(-1);
  if (small) candidates.push(small.middle);
  let best = null;
  for (const centre of candidates) {
    const reach = reachOf(centre);
    const seen = shapes.map(shape => aroundCentre(shape, centre));
    const total = shapes.reduce((sum, shape) => sum + shape.length, 0) || 1;
    const loose = shapes.filter((_, i) => !isRing(seen[i])).sort((a, b) => b.length - a.length).slice(0, MAX_MATCHED);
    const looseLength = shapes.reduce((sum, shape, i) => sum + (isRing(seen[i]) ? 0 : shape.length), 0);
    let fold = 0; let score = 0;
    for (const n of FOLDS) {
      if (loose.length < n) continue;
      const value = foldScore(loose, centre, n, reach);
      // Eight sides are four sides too: the largest number that fits as well wins.
      if (value > score + 0.06) { score = value; fold = n; }
    }
    // Rings round one middle say "from the centre out" as clearly as sides do.
    const rings = shapes.reduce((sum, shape, i) => sum + (isRing(seen[i]) && dist(shape.middle, centre) < reach * 0.06 ? shape.length : 0), 0) / total;
    const strength = rings + (looseLength / total) * (score >= MIN_FOLD_SCORE ? score : 0);
    if (!best || strength > best.strength + 0.02) best = { centre, reach, fold: score >= MIN_FOLD_SCORE ? fold : 0, strength, rings };
  }
  return best;
}

// ---- names

const tidy = value => String(value || '').replace(/_x([0-9A-F]{2})_/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16))).replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
// Names a drawing program makes up. They say nothing about what the layer holds.
const MADE_UP = /^(layer|group|g|path|compound path|clip group|clip|shape|object|artwork|ebene|calque|capa|livello|svg|rect(angle)?|circle|ellipse|line|polyline|polygon|use|wedge|copy|untitled|gpio|strip|led|side|sector|slice|quarter|segment)?[\s_:.#-]*(\d+|copy|\s)*$/i;
export const isRealName = name => { const clean = tidy(name); return clean.length > 1 && !MADE_UP.test(clean); };
const upperFirst = text => text.charAt(0).toUpperCase() + text.slice(1);

const PLURAL = { petal: 'petals', dot: 'dots', ray: 'rays', arc: 'arcs', curve: 'curves', shape: 'shapes', ring: 'rings', line: 'lines' };
const nounOf = (kind, count) => (count === 1 ? kind : PLURAL[kind]);

// ---- by shape

function kindOf(shape, seen, reach) {
  if (shape.size < reach * 0.07) return 'dot';
  const depth = seen.far - seen.near;
  if (shape.closed) {
    // A petal points at the centre: longer along the radius than across it.
    return depth > shape.size * 1.2 ? 'petal' : 'shape';
  }
  if (depth > shape.length * 0.85) return 'ray';
  if (depth < shape.length * 0.22) return 'arc';
  return 'curve';
}

// Shapes of one kind, one size and one distance from the centre are one family.
function familiesOf(items, reach) {
  const families = [];
  for (const item of [...items].sort((a, b) => a.seen.middleRadius - b.seen.middleRadius)) {
    const home = families.find(family => {
      const head = family[0];
      return head.kind === item.kind
        && Math.abs(head.seen.middleRadius - item.seen.middleRadius) < reach * 0.05
        && Math.abs(head.seen.far - item.seen.far) < reach * 0.07 && Math.abs(head.seen.near - item.seen.near) < reach * 0.07
        && Math.abs(head.shape.length - item.shape.length) < Math.max(head.shape.length, item.shape.length) * 0.18 + reach * 0.01;
    });
    if (home) home.push(item); else families.push([item]);
  }
  return families;
}

const foldRepeats = fold => {
  for (let n = 8; n > 1; n -= 1) if (fold >= n && fold % n === 0) return n;
  return 1;
};

const point = p => ({ x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100 });
const fromCentre = centre => ({ kind: 'centre', centre: point(centre) });
const around = (centre, fold) => { const repeats = foldRepeats(fold); return { kind: 'around', centre: point(centre), ...(repeats > 1 ? { repeats } : {}) }; };

function makePart(items, { kind, name, flow }) {
  const leds = items.reduce((sum, item) => sum + item.shape.leds, 0);
  return {
    kind, name, flow, leds,
    // In wire order: the flow says where light travels, and neighbours on the wire make fewer card runs.
    stripIds: items.map(item => item.shape).sort((a, b) => a.index - b.index).map(shape => shape.id),
    near: Math.min(...items.map(item => item.seen.near)), far: Math.max(...items.map(item => item.seen.far)),
    radius: items.reduce((sum, item) => sum + item.seen.radius * item.shape.leds, 0) / (leds || 1),
    count: items.length,
  };
}
const joined = (parts, more) => ({
  ...parts[0], ...more,
  leds: parts.reduce((sum, part) => sum + part.leds, 0), count: parts.reduce((sum, part) => sum + part.count, 0),
  stripIds: parts.flatMap(part => part.stripIds), near: Math.min(...parts.map(part => part.near)), far: Math.max(...parts.map(part => part.far)),
  radius: parts.reduce((sum, part) => sum + part.radius * part.leds, 0) / (parts.reduce((sum, part) => sum + part.leds, 0) || 1),
});

// Several families with one name are told apart by where they are.
function placeNames(parts) {
  const groups = new Map();
  for (const part of parts) { const key = part.name.toLowerCase().replace(/^\d+ /, ''); groups.set(key, [...(groups.get(key) || []), part]); }
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    list.sort((a, b) => a.radius - b.radius);
    const words = list.length === 2 ? ['inner', 'outer'] : list.length === 3 ? ['inner', 'middle', 'outer'] : null;
    list.forEach((part, i) => {
      const counted = /^(\d+) (.+)$/.exec(part.name);
      if (!words) part.name = `${part.name} ${i + 1}`;
      else part.name = counted ? `${counted[1]} ${words[i]} ${counted[2]}` : `${upperFirst(words[i])} ${part.name.toLowerCase()}`;
    });
  }
  return parts;
}

function shapeParts(shapes, found) {
  const { centre, reach, fold } = found;
  const items = shapes.map(shape => { const seen = aroundCentre(shape, centre); return { shape, seen, kind: isRing(seen) ? 'ring' : kindOf(shape, seen, reach) }; });
  const parts = [];
  const core = items.filter(item => item.seen.far <= reach * CENTRE_REACH);
  const rest = items.filter(item => !core.includes(item));
  if (core.length) parts.push(makePart(core, { kind: 'core', name: 'Centre', flow: fromCentre(centre) }));
  for (const item of rest.filter(entry => entry.kind === 'ring')) {
    const winds = !item.shape.closed && item.seen.turns > 1.3;
    const edge = item.seen.far >= reach * EDGE_REACH;
    parts.push(makePart([item], { kind: 'ring', name: winds ? 'Spiral' : edge ? 'Border' : 'Ring', flow: winds ? null : around(centre, fold) }));
  }
  const strays = [];
  for (const family of familiesOf(rest.filter(entry => entry.kind !== 'ring'), reach)) {
    if (family.length === 1 && (fold || family[0].kind === 'dot')) { strays.push(...family); continue; }
    const { kind } = family[0];
    parts.push(makePart(family, {
      kind, name: upperFirst(`${family.length > 1 ? `${family.length} ` : ''}${nounOf(kind, family.length)}`),
      // A petal or a ray opens outward. Dots and arcs sit side by side round the piece, so light goes round them.
      flow: kind === 'petal' || kind === 'ray' || kind === 'curve' || kind === 'shape' ? fromCentre(centre) : around(centre, fold),
    }));
  }
  if (strays.length) parts.push(makePart(strays, { kind: 'stray', name: strays.length === 1 ? 'Detail' : 'Details', flow: fromCentre(centre) }));
  // Only one outermost ring is the border.
  const borders = parts.filter(part => part.name === 'Border').sort((a, b) => b.far - a.far);
  borders.slice(1).forEach(part => { part.name = 'Ring'; });
  // The same kind side by side becomes one part until few enough are left.
  // Rings first, so ten rings read as inner, middle and outer rings.
  while (parts.length > MAX_PARTS || parts.filter(part => part.kind === 'ring' && part.name.startsWith('Ring')).length > 3) {
    parts.sort((a, b) => a.radius - b.radius);
    let best = null;
    const ringsOnly = parts.length <= MAX_PARTS;
    for (let i = 0; i < parts.length; i += 1) for (let j = i + 1; j < parts.length; j += 1) {
      const a = parts[i]; const b = parts[j];
      if (a.kind === 'core' || a.name === 'Border' || b.name === 'Border' || (ringsOnly && !(a.name.startsWith('Ring') && b.name.startsWith('Ring')))) continue;
      const cost = (b.radius - a.radius) / reach + (a.kind === b.kind ? 0 : 0.6) + (a.leds + b.leds) / (shapes.reduce((s, shape) => s + shape.leds, 0) || 1);
      if (!best || cost < best.cost) best = { i, j, cost };
    }
    if (!best) break;
    const [b] = parts.splice(best.j, 1); const a = parts[best.i];
    const count = a.count + b.count;
    parts[best.i] = joined([a, b], a.kind === b.kind
      ? { name: a.kind === 'ring' ? 'Rings' : a.kind === 'stray' ? 'Details' : upperFirst(`${count} ${nounOf(a.kind, count)}`), flow: a.kind === 'ring' ? fromCentre(centre) : a.flow }
      : { kind: 'shape', name: `${count} shapes`, flow: fromCentre(centre) });
  }
  return placeNames(parts);
}

// ---- by file layer

function layerParts(shapes, found, layerName) {
  const groups = new Map();
  for (const shape of shapes) { const key = shape.layerId ?? `strip:${shape.id}`; groups.set(key, [...(groups.get(key) || []), shape]); }
  return [...groups].map(([layerId, list]) => {
    const items = list.map(shape => ({ shape, seen: aroundCentre(shape, found.centre) }));
    const allRound = items.length > 2 && new Set(items.map(item => Math.floor(((Math.atan2(item.shape.middle.x - found.centre.x, found.centre.y - item.shape.middle.y) / TAU) + 1) * 4) % 4)).size === 4;
    const kinds = items.map(item => (isRing(item.seen) ? 'ring' : kindOf(item.shape, item.seen, found.reach)));
    let flow = null;
    if (found.radial && items.length === 1 && kinds[0] === 'ring') flow = items[0].seen.far <= found.reach * CENTRE_REACH ? fromCentre(found.centre) : around(found.centre, found.fold);
    else if (found.radial && allRound) flow = kinds.every(kind => kind === 'dot' || kind === 'arc') ? around(found.centre, found.fold) : fromCentre(found.centre);
    else if (found.radial && items.length > 1) flow = fromCentre(found.centre);
    else if (!found.radial) flow = flatFlow(items);
    return makePart(items, { kind: kinds.every(kind => kind === kinds[0]) ? kinds[0] : 'shape', name: tidy(layerName(layerId)) || tidy(list[0].name.split(' · ')[0]) || 'Layer', flow });
  });
}

// ---- pieces with no centre

// One line plays along itself. Several grow together: upward, or across when they lie flat.
function flatFlow(items) {
  if (items.length < 2) return null;
  const box = boxOf(items.flatMap(item => item.shape.line));
  return box.w > box.h * 1.6 ? { kind: 'straight' } : { kind: 'straight', angle: 270 };
}

function bandParts(shapes, box) {
  const upright = box.h >= box.w * 0.6;
  const names = upright ? ['Lower', 'Middle', 'Upper'] : ['Left', 'Middle', 'Right'];
  const share = shape => (upright ? (box.y1 - shape.middle.y) / (box.h || 1) : (shape.middle.x - box.x0) / (box.w || 1));
  const sorted = [...shapes].sort((a, b) => share(a) - share(b));
  const total = sorted.reduce((sum, shape) => sum + shape.leds, 0) || 1;
  const bands = [[], [], []];
  let run = 0;
  for (const shape of sorted) { bands[Math.min(2, Math.floor(((run + shape.leds / 2) / total) * 3))].push(shape); run += shape.leds; }
  const flow = upright ? { kind: 'straight', angle: 270 } : { kind: 'straight' };
  return bands.map((list, i) => ({ list, name: names[i] })).filter(band => band.list.length)
    .map(band => ({ ...makePart(band.list.map(shape => ({ shape, seen: { near: 0, far: 0, radius: 0 } })), { kind: 'band', name: band.name, flow }), along: mean(band.list.map(share)) }));
}

// ---- roles

// Every reading has one heart and at least one field, so a mood always knows where to put its light.
function withRoles(parts, found) {
  const total = parts.reduce((sum, part) => sum + part.leds, 0) || 1;
  const place = part => Math.round((part.along ?? (found.radial ? part.radius / found.reach : part.height ?? 0.5)) * 200) / 200;
  const sorted = [...parts].sort((a, b) => place(a) - place(b));
  const role = new Map();
  if (sorted.length === 1) role.set(sorted[0], 'field');
  else {
    if (found.radial) {
      role.set(sorted[0], 'heart');
      const last = [...sorted].reverse().find(part => part.kind === 'ring' && part.far >= found.reach * EDGE_REACH && part !== sorted[0]);
      if (last && sorted.length > 2) role.set(last, 'frame');
    } else {
      // No centre: the smallest closed shape is the eye of the piece (a moon), else the lowest part.
      const eye = sorted.filter(part => part.count === 1 && part.closed && part.leds < total * 0.3).sort((a, b) => a.leds - b.leds)[0];
      role.set(eye || sorted[0], 'heart');
    }
    const open = sorted.filter(part => !role.has(part));
    const biggest = Math.max(...open.map(part => part.leds));
    for (const part of open) role.set(part, part.leds === biggest || (part.leds >= total * 0.16 && !['dot', 'stray'].includes(part.kind)) ? 'field' : 'accent');
    if (!open.length) role.set(sorted[sorted.length - 1], 'field');
  }
  const low = place(sorted[0]); const span = (place(sorted[sorted.length - 1]) - low) || 1;
  return sorted.map((part, index) => ({
    id: `p${index + 1}`, name: part.name, role: role.get(part), stripIds: part.stripIds, flow: part.flow, leds: part.leds,
    near: part.near, far: part.far, order: Math.round(((place(part) - low) / span) * 1000) / 1000,
  }));
}

const keyOf = parts => parts.map(part => [...part.stripIds].sort().join(',')).sort().join('|');

/**
 * Read a piece. `strips` as the project holds them; `layers` the artwork's own
 * ([{ layerId, name }]), for their names.
 * -> { radial, fold, centre, reach, readings: [{ id, name, parts }], recommended } or null with no lights.
 */
export function readArtwork(strips, layers = []) {
  const shapes = (strips || []).filter(strip => strip && !strip.twinOf).map(shapeOf).filter(Boolean);
  if (!shapes.length) return null;
  const box = boxOf(shapes.flatMap(shape => shape.line));
  const centred = findCentre(shapes, box);
  const radial = centred.strength >= 0.55;
  const found = { ...centred, radial, fold: radial ? centred.fold : 0, centre: radial ? centred.centre : box.middle };
  const names = new Map((layers || []).map(layer => [layer.layerId, layer.name]));
  const heightOf = part => { const own = new Set(part.stripIds); return mean(shapes.filter(shape => own.has(shape.id)).map(shape => (box.y1 - shape.middle.y) / (box.h || 1))); };
  const closedOf = part => part.stripIds.length === 1 && shapes.find(shape => shape.id === part.stripIds[0]).closed;
  const finish = parts => withRoles(parts.map(part => ({ ...part, height: heightOf(part), closed: closedOf(part) })), found);

  const byLayer = layerParts(shapes, found, id => names.get(id));
  const layersDivide = byLayer.length >= 2 && byLayer.length <= MAX_PARTS;
  const named = byLayer.filter(part => isRealName(part.name)).length;
  const readings = [];
  if (radial) readings.push({ id: 'shape', name: 'By shape', parts: finish(shapeParts(shapes, found)) });
  else if (shapes.length <= MAX_PARTS) {
    const single = shapes.map(shape => makePart([{ shape, seen: aroundCentre(shape, found.centre) }], { kind: shape.closed ? 'shape' : 'curve', name: isRealName(shape.name.split(' · ')[0]) ? tidy(shape.name) : `Line ${shape.index + 1}`, flow: null }));
    readings.push({ id: 'shape', name: 'Each line', parts: finish(single) });
  }
  if (layersDivide) readings.push({ id: 'layers', name: 'By layer', parts: finish(byLayer) });
  // Across rings, bands would only cut every ring in the same place.
  if (shapes.length >= 3 && centred.rings < 0.5) readings.push({ id: 'bands', name: 'In bands', parts: finish(bandParts(shapes, box)) });
  if (!readings.length) readings.push({ id: 'shape', name: 'Whole piece', parts: finish([makePart(shapes.map(shape => ({ shape, seen: aroundCentre(shape, found.centre) })), { kind: 'shape', name: 'Whole piece', flow: flatFlow(shapes.map(shape => ({ shape }))) })]) });

  // Two readings that divide the piece the same way are one; the file's own names win.
  const unique = [];
  for (const reading of [...readings].sort((a, b) => (a.id === 'layers' ? -1 : 0) - (b.id === 'layers' ? -1 : 0))) {
    if (!unique.some(other => keyOf(other.parts) === keyOf(reading.parts)) || !unique.length) unique.push(reading);
  }
  const has = id => unique.some(reading => reading.id === id);
  const trustLayers = has('layers') && (named >= byLayer.length * 0.6 || !has('shape'));
  const recommended = trustLayers ? 'layers' : has('shape') ? 'shape' : unique[0].id;
  unique.sort((a, b) => ['shape', 'layers', 'bands'].indexOf(a.id) - ['shape', 'layers', 'bands'].indexOf(b.id));
  return { radial, fold: found.fold, centre: point(found.centre), reach: Math.round(found.reach * 100) / 100, readings: unique, recommended };
}

/** "Centre, 8 petals, ring and border": a reading in a few words. */
export function describeParts(parts) {
  const words = parts.map((part, i) => (i && !/^\d/.test(part.name) ? part.name.charAt(0).toLowerCase() + part.name.slice(1) : part.name));
  const shown = words.length > 5 ? [...words.slice(0, 4), `${words.length - 4} more`] : words;
  return shown.length < 2 ? shown.join('') : `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}`;
}
