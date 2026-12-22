// The piece as it is built: sheets of wood and the lights between them, from the
// front (what you see first) to the back (the wall). The order says nearly everything:
// a light shines on the next thing behind it, wood stops the light, and a cut lets it on.
//
// Saved as `layout.woodStack`, only once the owner has changed something:
//   [{ kind: 'wood' | 'light', id, aim? }]
// A wood id is an artwork layer. A light id is an artwork layer whose lines are LED
// strips (they move together), or a strip that was drawn by hand.
import { isClosedPath } from './wallView.js';

export const AIMS = ['back', 'side', 'front'];
const isAim = value => AIMS.includes(value);

const LIGHT_NAME = /\b(leds?|lights?|lighting|neon|strips?)\b/i;
const WOOD_NAME = /\b(wood|cuts?|cut-?outs?|sheets?|panels?|ply(wood)?|mdf|acrylic|backing|backplate|laser)\b/i;

export const layerPaths = layer => (layer?.subPaths?.length ? layer.subPaths : [{ pathId: layer?.layerId, pathData: layer?.pathData }])
  .filter(path => path?.pathData);

/**
 * The artwork layers a dropped file says are wood. A file has to say it: a layer is wood
 * when its name does, or when other layers are named as lights and its own shapes all
 * close. A file that names nothing keeps every layer as LED strips, as before.
 */
export function woodLayerIds(layers = []) {
  const named = layers.filter(layer => LIGHT_NAME.test(layer.name || ''));
  const wood = layers.filter(layer => {
    if (LIGHT_NAME.test(layer.name || '')) return false;
    if (/\bgpio[\s_:-]*\d+\b/i.test(layer.name || '')) return false;
    if (WOOD_NAME.test(layer.name || '')) return true;
    return named.length > 0 && layerPaths(layer).length > 0 && layerPaths(layer).every(path => isClosedPath(path.pathData));
  });
  // Never leave a file with no lights at all.
  return new Set(wood.length < layers.length ? wood.map(layer => layer.layerId) : []);
}

const own = strips => strips.filter(strip => !strip.twinOf);
const lightIdOf = (strip, layerIds) => (strip.sourceLayerId && layerIds.has(strip.sourceLayerId) ? strip.sourceLayerId : strip.id);

/**
 * The stack as it stands now, front first: every wood layer and every group of lights.
 * New things land where the file put them; whatever is gone falls out.
 * Each light also says what it `lights`: the wood behind it, or null for the wall.
 */
export function resolveStack(saved, layers = [], strips = []) {
  const layerIds = new Set(layers.map(layer => layer.layerId));
  const lights = new Map();
  for (const strip of own(strips)) {
    const id = lightIdOf(strip, layerIds);
    if (!lights.has(id)) lights.set(id, { kind: 'light', id, name: strip.name, stripIds: [], leds: 0 });
    const light = lights.get(id);
    light.stripIds.push(strip.id);
    light.leds += strip.pixels?.length || strip.pixelCount || 0;
  }
  // Later in the file is nearer the front, as in Illustrator.
  const filed = [];
  for (const layer of [...layers].reverse()) {
    const light = lights.get(layer.layerId);
    if (light) filed.push({ ...light, name: layer.name });
    else if (layerPaths(layer).some(path => isClosedPath(path.pathData))) filed.push({ kind: 'wood', id: layer.layerId, name: layer.name });
  }
  // A strip drawn by hand starts behind everything, shining on the wall.
  for (const light of lights.values()) if (!layerIds.has(light.id)) filed.push(light);

  const now = new Map(filed.map(item => [item.id, item]));
  const kept = (Array.isArray(saved) ? saved : []).filter(item => now.has(item?.id));
  const order = [...new Set(kept.map(item => item.id))];
  filed.forEach((item, index) => {
    if (order.includes(item.id)) return;
    const before = filed.slice(0, index).reverse().find(other => order.includes(other.id));
    order.splice(before ? order.indexOf(before.id) + 1 : 0, 0, item.id);
  });
  const aims = new Map(kept.map(item => [item.id, item.aim]));
  const stack = order.map(id => {
    const item = now.get(id);
    return item.kind === 'light' ? { ...item, aim: isAim(aims.get(id)) ? aims.get(id) : 'back' } : item;
  });
  return stack.map((item, index) => (item.kind === 'light'
    ? { ...item, lights: stack.slice(index + 1).find(other => other.kind === 'wood') || null } : item));
}

export const packStack = stack => stack.map(({ kind, id, aim }) => (kind === 'light' && aim !== 'back' ? { kind, id, aim } : { kind, id }));

/** Moves one row so it lands at `index` of the list without it. */
export function moveInStack(stack, id, index) {
  const item = stack.find(entry => entry.id === id);
  if (!item) return stack;
  const rest = stack.filter(entry => entry.id !== id);
  rest.splice(Math.max(0, Math.min(rest.length, index)), 0, item);
  return rest;
}

export const aimLight = (stack, id, aim) => stack.map(item => (item.id === id && item.kind === 'light' && isAim(aim) ? { ...item, aim } : item));

/** Puts a light behind all the wood, shining back: the only place nothing stands between it and the wall. */
export const shineOnWall = (stack, id) => aimLight(moveInStack(stack, id, stack.length), id, 'back');

export function lightSentence(light) {
  if (light.aim === 'front') return 'Shines forward, at you';
  const on = light.lights ? light.lights.name : 'the wall';
  return light.aim === 'side' ? `On its side, across ${on}` : `Shines on ${on}`;
}

/**
 * What to paint, back to front. `sheets` are the wood, back first; each light says how
 * many sheets are behind it (`depth`), so 0 is between the wall and the first sheet.
 */
export function stackPicture(stack, layers = []) {
  const byId = new Map(layers.map(layer => [layer.layerId, layer]));
  const sheets = [];
  const lights = [];
  for (const item of [...stack].reverse()) {
    if (item.kind === 'light') { lights.push({ id: item.id, stripIds: item.stripIds, aim: item.aim, depth: sheets.length }); continue; }
    const paths = [...new Set(layerPaths(byId.get(item.id)).map(path => path.pathData.trim()).filter(isClosedPath))];
    if (paths.length) sheets.push({ id: item.id, paths });
  }
  return { sheets, lights };
}
