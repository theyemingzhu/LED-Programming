// Where the panels of a page sit: a tree of rows and columns, as in After
// Effects and VS Code. Pure functions; PaneDock.jsx puts the result on screen,
// and panePages.js says which panels each page has.
//
// A leaf is { id, size }, a split is { dir: 'row' | 'col', kids, size }. `size` is
// px along the parent's direction, or null for the panel's usual size. In every
// split one kid takes the room that is left (the one holding the first id of the
// page's list), so a window that grows gives its room to the piece.
export const leaf = (id, size = null) => ({ id, size });
export const split = (dir, kids, size = null) => ({ dir, kids, size });

export const leavesOf = node => (node.id ? [node.id] : node.kids.flatMap(leavesOf));
/** The arrangement without its sizes, to tell whether two are the same. */
export const shapeOf = node => (node.id ? node.id : `${node.dir}(${node.kids.map(shapeOf).join(',')})`);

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

const EDGE_NEAR = { left: 28, right: 28, top: 28, bottom: 40 };
const MIDDLE = 0.17;
/** What letting go at a point would do, or null over the panel itself. */
export function dropAt({ panes, box, id, x, y, gap: between = 8 }) {
  const right = box.left + box.width;
  const bottom = box.top + box.height;
  const [edge] = [['left', x - box.left], ['right', right - x], ['top', y - box.top], ['bottom', bottom - y]]
    .filter(([side, away]) => away < EDGE_NEAR[side]).sort((a, b) => a[1] - b[1]);
  if (edge) return { kind: 'edge', side: edge[0] };
  const gap = between / 2;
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
/**
 * One page's panels. `gap` px between them, `ids` in the order they take spare room, `names` as said in words, `usual` and `least`
 * sizes per direction, `fitMost`: a panel as tall as what it holds is never taller than this by itself.
 */
export function paneSet({ gap, ids, names, usual: usualOf, least: leastOf, fitMost = {}, presets, ...page }) {
  const first = presets[0].tree;
  const rank = node => Math.min(...leavesOf(node).map(id => ids.indexOf(id)));
  const fillerOf = kids => kids.reduce((best, kid, index) => (rank(kid) < rank(kids[best]) ? index : best), 0);
  function least(node, dir) {
    if (node.id) return leastOf[node.id][dir];
    const sizes = node.kids.map(kid => least(kid, dir));
    return node.dir === dir ? sizes.reduce((sum, size) => sum + size, gap * (sizes.length - 1)) : Math.max(...sizes);
  }
  function usual(node, dir, fit) {
    if (node.id) {
      const held = dir === 'col' ? fit[node.id] : 0;
      return held ? Math.max(leastOf[node.id].col, Math.min(held, fitMost[node.id] || held)) : usualOf[node.id][dir];
    }
    const sizes = node.kids.map(kid => kid.size && node.dir === dir ? kid.size : usual(kid, dir, fit));
    return node.dir === dir ? sizes.reduce((sum, size) => sum + size, gap * (sizes.length - 1)) : Math.max(...sizes);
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
  function placePanes(tree, box, fit = {}) {
    const panes = {};
    const edges = [];
    const place = (node, at, path) => {
      if (node.id) { panes[node.id] = at; return; }
      const row = node.dir === 'row';
      const long = row ? at.width : at.height;
      const sizes = share(node, Math.max(0, long - gap * (node.kids.length - 1)), fit);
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
            box: row ? { left: to, top: at.top, width: gap, height: at.height } : { left: at.left, top: to, width: at.width, height: gap },
          });
        }
        start += sizes[index] + gap;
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

  /** The tree after an edge moved to `at`. */
  function moveEdge(tree, edge, at) {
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
  const freeEdge = (tree, edge) => change(tree, edge.path, node => ({ ...node, kids: node.kids.map((kid, index) => (index === edge.index || index === edge.index + 1 ? { ...kid, size: null } : kid)) }));

  /** The tree after a panel is let go: on an outer edge, beside another panel, or on its middle (they change places). */
  function dropPane(tree, id, drop) {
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

  function dropWords(drop) {
    if (!drop) return 'Stays here';
    if (drop.kind === 'edge') return EDGE_WORDS[drop.side];
    return drop.kind === 'swap' ? `Swap with ${names[drop.on]}` : `${BESIDE_WORDS[drop.side]} ${names[drop.on]}`;
  }

  /** A stored tree, or the usual one when it is missing, old or broken. */
  function readTree(value) {
    const clean = node => {
      if (!node || typeof node !== 'object') return null;
      const size = Number.isFinite(node.size) && node.size > 0 ? node.size : null;
      if (ids.includes(node.id)) return leaf(node.id, size);
      if ((node.dir !== 'row' && node.dir !== 'col') || !Array.isArray(node.kids) || !node.kids.length) return null;
      const kids = node.kids.map(clean);
      return kids.every(Boolean) ? split(node.dir, kids, size) : null;
    };
    const tree = clean(value);
    return tree && leavesOf(tree).sort().join() === [...ids].sort().join() ? tidy(tree) : first;
  }

  return { ...page, gap, ids, names, presets, first, placePanes, moveEdge, freeEdge, dropPane, dropWords, readTree };
}
