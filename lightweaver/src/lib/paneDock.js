// Where the panels of the Patterns page sit: a tree of rows and columns, as in
// After Effects and VS Code. Pure functions; PaneDock.jsx puts the result on screen.
//
// A leaf is { id, size }, a split is { dir: 'row' | 'col', kids, size }. `size` is
// px along the parent's direction, or null for the panel's usual size. In every
// split one kid takes the room that is left (the one holding the piece, else the
// library), so a window that grows gives its room to the piece.
export const PANES_KEY = 'lw_patterns_panes_v1';
export const PANE_IDS = ['piece', 'library', 'adjust', 'plays'];
export const PANE_NAMES = { library: 'Library', piece: 'the piece', plays: 'What plays', adjust: 'Adjust' };
export const PANE_GAP = 8;

const USUAL = { library: { row: 460, col: 260 }, piece: { row: 480, col: 360 }, adjust: { row: 320, col: 260 }, plays: { row: 420, col: 152 } };
const LEAST = { library: { row: 220, col: 150 }, piece: { row: 240, col: 180 }, adjust: { row: 280, col: 96 }, plays: { row: 240, col: 64 } };
// A panel as tall as what it holds is never taller than this by itself.
const FIT_MOST = { plays: 220, adjust: 360 };

const leaf = (id, size = null) => ({ id, size });
const split = (dir, kids, size = null) => ({ dir, kids, size });

export const PRESETS = [
  { id: 'standard', name: 'Side by side', tree: split('row', [leaf('library'), split('col', [leaf('piece'), leaf('plays')]), leaf('adjust')]) },
  { id: 'plays-wide', name: 'What plays across the bottom', tree: split('col', [split('row', [leaf('library'), leaf('piece'), leaf('adjust')]), leaf('plays')]) },
  { id: 'library-wide', name: 'Library across the bottom', tree: split('col', [split('row', [split('col', [leaf('piece'), leaf('plays')]), leaf('adjust')]), leaf('library')]) },
  { id: 'big-piece', name: 'Big piece, the rest on the right', tree: split('row', [split('col', [leaf('piece'), leaf('plays')]), split('col', [leaf('library'), leaf('adjust')], 340)]) },
];
export const DEFAULT_PANES = PRESETS[0].tree;

export const leavesOf = node => (node.id ? [node.id] : node.kids.flatMap(leavesOf));
const rank = node => Math.min(...leavesOf(node).map(id => PANE_IDS.indexOf(id)));
const fillerOf = kids => kids.reduce((best, kid, index) => (rank(kid) < rank(kids[best]) ? index : best), 0);
/** The arrangement without its sizes, to tell whether two are the same. */
export const shapeOf = node => (node.id ? node.id : `${node.dir}(${node.kids.map(shapeOf).join(',')})`);

function least(node, dir) {
  if (node.id) return LEAST[node.id][dir];
  const sizes = node.kids.map(kid => least(kid, dir));
  return node.dir === dir ? sizes.reduce((sum, size) => sum + size, PANE_GAP * (sizes.length - 1)) : Math.max(...sizes);
}
function usual(node, dir, fit) {
  if (node.id) {
    const held = dir === 'col' ? fit[node.id] : 0;
    return held ? Math.max(LEAST[node.id].col, Math.min(held, FIT_MOST[node.id] || held)) : USUAL[node.id][dir];
  }
  const sizes = node.kids.map(kid => kid.size && node.dir === dir ? kid.size : usual(kid, dir, fit));
  return node.dir === dir ? sizes.reduce((sum, size) => sum + size, PANE_GAP * (sizes.length - 1)) : Math.max(...sizes);
}

function share(node, room, fit) {
  const mins = node.kids.map(kid => least(kid, node.dir));
  const all = mins.reduce((sum, size) => sum + size, 0);
  if (all >= room) return mins.map(size => size * room / all);
  const filler = fillerOf(node.kids);
  const sizes = node.kids.map((kid, index) => (index === filler ? 0 : Math.max(mins[index], kid.size ?? usual(kid, node.dir, fit))));
  const rest = room - sizes.reduce((sum, size) => sum + size, 0);
  sizes[filler] = Math.max(mins[filler], rest);
  const over = sizes[filler] - rest;
  if (over > 0) {
    const slack = sizes.map((size, index) => (index === filler ? 0 : size - mins[index]));
    const total = slack.reduce((sum, size) => sum + size, 0);
    slack.forEach((size, index) => { sizes[index] -= over * size / total; });
  }
  return sizes;
}

/** Every panel's box and every edge that can be dragged, for a tree in a box. `fit` is the height of what a panel holds. */
export function placePanes(tree, box, fit = {}) {
  const panes = {};
  const edges = [];
  const place = (node, at, path) => {
    if (node.id) { panes[node.id] = at; return; }
    const row = node.dir === 'row';
    const long = row ? at.width : at.height;
    const sizes = share(node, Math.max(0, long - PANE_GAP * (node.kids.length - 1)), fit);
    let start = row ? at.left : at.top;
    node.kids.forEach((kid, index) => {
      const from = Math.round(start);
      const to = index === node.kids.length - 1 ? (row ? at.left + at.width : at.top + at.height) : Math.round(start + sizes[index]);
      place(kid, row ? { left: from, top: at.top, width: to - from, height: at.height } : { left: at.left, top: from, width: at.width, height: to - from }, [...path, index]);
      if (index < node.kids.length - 1) {
        edges.push({
          key: [...path, index].join('.'), path, index, dir: node.dir, at: to, sizes,
          names: [kid, node.kids[index + 1]].map(item => leavesOf(item)[0]),
          low: to - (sizes[index] - least(kid, node.dir)), high: to + (sizes[index + 1] - least(node.kids[index + 1], node.dir)),
          usual: usualEdge(node, index, sizes, to, fit),
          box: row ? { left: to, top: at.top, width: PANE_GAP, height: at.height } : { left: at.left, top: to, width: at.width, height: PANE_GAP },
        });
      }
      start += sizes[index] + PANE_GAP;
    });
  };
  place(tree, box, []);
  return { panes, edges };
}
// Where the edge sits when the panel beside it has its usual size.
function usualEdge(node, index, sizes, at, fit) {
  const filler = fillerOf(node.kids);
  const mine = index < filler ? index : index + 1;
  const by = usual(node.kids[mine], node.dir, fit) - sizes[mine];
  return at + (mine === index ? by : -by);
}

const NEAR = 8;
/** Where a dragged edge stops: inside its limits, and level with another edge or its usual place when close. */
export function snapEdge(edge, want, edges) {
  const at = Math.max(Math.min(edge.low, edge.at), Math.min(Math.max(edge.high, edge.at), want));
  const level = edges.filter(item => item.dir === edge.dir && item.key !== edge.key).map(item => item.at);
  const [best] = [...level, edge.usual].filter(point => point >= edge.low && point <= edge.high && Math.abs(point - at) <= NEAR)
    .sort((a, b) => Math.abs(a - at) - Math.abs(b - at));
  return best === undefined ? { at, snapped: false } : { at: best, snapped: true };
}

const change = (node, path, fn) => (path.length ? { ...node, kids: node.kids.map((kid, index) => (index === path[0] ? change(kid, path.slice(1), fn) : kid)) } : fn(node));
/** The tree after an edge moved to `at`. */
export function moveEdge(tree, edge, at) {
  const by = at - edge.at;
  return change(tree, edge.path, node => {
    const filler = fillerOf(node.kids);
    // A small window may hold panels tighter than their own size: what is on screen is what is kept.
    const tight = node.kids.some((kid, index) => index !== filler && kid.size && Math.abs(kid.size - edge.sizes[index]) > 1);
    return { ...node, kids: node.kids.map((kid, index) => {
      if (index === filler) return { ...kid, size: null };
      const moved = index === edge.index ? by : index === edge.index + 1 ? -by : 0;
      if (!tight && index !== edge.index && index !== edge.index + 1) return kid;
      return { ...kid, size: Math.round(edge.sizes[index] + moved) };
    }) };
  });
}
/** Both sides of an edge back to their usual size. */
export const freeEdge = (tree, edge) => change(tree, edge.path, node => ({ ...node, kids: node.kids.map((kid, index) => (index === edge.index || index === edge.index + 1 ? { ...kid, size: null } : kid)) }));

function tidy(node) {
  if (node.id) return node;
  const kids = node.kids.map(tidy).flatMap(kid => (kid.dir === node.dir ? kid.kids : [kid]));
  return kids.length === 1 ? { ...kids[0], size: node.size } : { ...node, kids };
}
function without(node, id) {
  if (node.id) return node.id === id ? null : node;
  const kids = node.kids.map(kid => without(kid, id)).filter(Boolean);
  return kids.length ? { ...node, kids } : null;
}
function find(node, id, dir = null) {
  if (node.id) return node.id === id ? { node, dir } : null;
  for (const kid of node.kids) { const hit = find(kid, id, node.dir); if (hit) return hit; }
  return null;
}
const SIDE_DIR = { left: 'row', right: 'row', top: 'col', bottom: 'col' };
const isFirst = side => side === 'left' || side === 'top';

/** The tree after a panel is let go: on an outer edge, beside another panel, or on its middle (they change places). */
export function dropPane(tree, id, drop) {
  if (!drop) return tree;
  const was = find(tree, id);
  if (drop.kind === 'swap') {
    const with_ = find(tree, drop.on);
    const put = (node, dir) => {
      if (!node.id) return { ...node, kids: node.kids.map(kid => put(kid, node.dir)) };
      const now = node.id === id ? with_ : node.id === drop.on ? was : null;
      return now ? leaf(now.node.id, now.dir === dir ? now.node.size : null) : node;
    };
    return tidy(put(tree, null));
  }
  const dir = SIDE_DIR[drop.side];
  const mine = leaf(id, was.dir === dir ? was.node.size : null);
  const pair = (node, size) => split(dir, isFirst(drop.side) ? [mine, { ...node, size: null }] : [{ ...node, size: null }, mine], size);
  const rest = tidy(without(tree, id));
  if (drop.kind === 'edge') {
    return tidy(rest.dir === dir ? { ...rest, kids: isFirst(drop.side) ? [mine, ...rest.kids] : [...rest.kids, mine] } : pair(rest, null));
  }
  const beside = (node, parentDir) => {
    if (!node.id) return { ...node, kids: node.kids.flatMap(kid => (kid.id === drop.on && node.dir === dir ? (isFirst(drop.side) ? [mine, kid] : [kid, mine]) : [beside(kid, node.dir)])) };
    return node.id === drop.on && parentDir !== dir ? pair(node, node.size) : node;
  };
  return tidy(beside(rest, null));
}

const EDGE_NEAR = { left: 28, right: 28, top: 28, bottom: 40 };
const MIDDLE = 0.17;
/** What letting go at a point would do, or null over the panel itself. */
export function dropAt({ panes, box, id, x, y }) {
  const right = box.left + box.width;
  const bottom = box.top + box.height;
  const [edge] = [['left', x - box.left], ['right', right - x], ['top', y - box.top], ['bottom', bottom - y]]
    .filter(([side, away]) => away < EDGE_NEAR[side]).sort((a, b) => a[1] - b[1]);
  if (edge) return { kind: 'edge', side: edge[0] };
  const gap = PANE_GAP / 2;
  const on = Object.keys(panes).find(key => { const at = panes[key]; return x >= at.left - gap && x <= at.left + at.width + gap && y >= at.top - gap && y <= at.top + at.height + gap; });
  if (!on || on === id) return null;
  const at = panes[on];
  const across = (x - at.left) / at.width;
  const down = (y - at.top) / at.height;
  if (Math.abs(across - 0.5) < MIDDLE && Math.abs(down - 0.5) < MIDDLE) return { kind: 'swap', on };
  const [[side]] = [['left', across], ['right', 1 - across], ['top', down], ['bottom', 1 - down]].sort((a, b) => a[1] - b[1]);
  return { kind: 'beside', on, side };
}

const EDGE_WORDS = { left: 'All the way down the left', right: 'All the way down the right', top: 'All the way across the top', bottom: 'All the way across the bottom' };
const BESIDE_WORDS = { left: 'Left of', right: 'Right of', top: 'Above', bottom: 'Under' };
export function dropWords(drop) {
  if (!drop) return 'Stays here';
  if (drop.kind === 'edge') return EDGE_WORDS[drop.side];
  return drop.kind === 'swap' ? `Swap with ${PANE_NAMES[drop.on]}` : `${BESIDE_WORDS[drop.side]} ${PANE_NAMES[drop.on]}`;
}

/** A stored tree, or the usual one when it is missing, old or broken. */
export function readTree(value) {
  const clean = node => {
    if (!node || typeof node !== 'object') return null;
    const size = Number.isFinite(node.size) && node.size > 0 ? node.size : null;
    if (PANE_IDS.includes(node.id)) return leaf(node.id, size);
    if ((node.dir !== 'row' && node.dir !== 'col') || !Array.isArray(node.kids) || !node.kids.length) return null;
    const kids = node.kids.map(clean);
    return kids.every(Boolean) ? split(node.dir, kids, size) : null;
  };
  const tree = clean(value);
  return tree && leavesOf(tree).sort().join() === [...PANE_IDS].sort().join() ? tidy(tree) : DEFAULT_PANES;
}
