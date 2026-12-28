import {
  activeGrouping, findLayer, groupingLines, groupingsAreEmpty, layerRef, mirrorSource, parentOf, patternClickOf, patternStateOf, playedGrouping,
  playsOwnLook, playWholeLook, setPatternShown, stripIdsIn, stripRef, WHOLE_PIECE, WHOLE_PIECE_NAME,
} from './groupings.js';
import { activeColumnId, columnsOf } from './compColumns.js';
import { entryPlaysComp, makeCompPlaylistItem } from './cardPlaylist.js';
import { moveOverlay, OVERLAY_BLEND_WORDS, overlaysOf, setOverlayHidden } from './overlays.js';

const wholeRef = layerRef(WHOLE_PIECE);
const unique = list => [...new Set(list)];
const swatch = look => look?.swatchId || look?.patternId || '';

// The controller list ages and sanitizes its own captions. A viewer never
// fills a gap in that list with a pattern from the project open here.
export function reportedSource({ card, controller, row, projectId, verified, switching, sending, live, timeline, receipt }) {
  if (!verified || switching || !row || row.stale || row.id !== card?.cardId || !card.bootId
    || !projectId || card.projectId !== projectId || (row.revision != null && row.revision !== card.projectRevision)
    || !row.label || row.label !== controller.label || !row.screen || row.screen !== controller.screen
    || !row.source || row.source !== controller.source) return '';
  const detail = row.screen === row.source ? row.source : row.screen + ' · ' + row.source;
  if (!row.owned) return ['other', 'view', 'busy'].includes(controller.state) ? 'Last reported · ' + detail : '';
  if (controller.state !== 'owned' || row.generation !== controller.generation) return '';
  if (sending) {
    if (!receipt || receipt.cardId !== card.cardId || receipt.bootId !== card.bootId
      || receipt.projectId !== projectId || !(receipt.ackAt >= controller.lastActionAt)
      || receipt.source !== row.source) return '';
    const test = receipt.level === 'test';
    const screen = test ? 'Test lights' : receipt.screen === 'pattern' ? 'Patterns' : 'Layout';
    if (row.screen !== screen || (live && timeline) || (test && row.source === screen)) return '';
    return 'Accepted · ' + (live || test ? row.source : detail);
  }
  // Stop leaves the last frame in memory. Only deliberate commands
  // (Card, All together or a single group member) survive a stream ending.
  if (row.busy || ['Layout', 'Patterns', 'Test lights', 'Check the lights'].includes(row.screen)) return '';
  return 'Accepted · ' + detail;
}

// A plan only. All together reads each card independently and compares
// installed names. The Timeline cannot be used as proof of a card's list.
export function groupTimelinePlan(grouping, { playlist = [], implicit, timing } = {}) {
  const id = activeColumnId(grouping);
  const enabled = implicit ? [] : playlist.filter(item => item.enabled !== false);
  const active = enabled.find(item => entryPlaysComp(item, grouping, id));
  const compLabel = active?.label || makeCompPlaylistItem(grouping, id)?.label || '';
  const labels = new Map();
  for (const item of enabled) {
    const label = String(item.label || '').trim();
    if (label && !labels.has(label.toLowerCase())) labels.set(label.toLowerCase(), label);
  }
  return { names: [...labels.values()], onTimeline: Boolean(active), compLabel, autoplay: timing?.enabled === true };
}

// Read the same played lines as the compositor. A mirror may span more
// than one source pattern, even on a single strip of the receiving side.
function sourcesByStrip(grouping, strips) {
  const ids = strips.map(strip => strip.id);
  const lines = groupingLines(grouping, ids);
  const owners = new Map();
  for (const { layer, stripIds } of lines.players) {
    if (playsOwnLook(layer)) for (const id of stripIds) owners.set(id, [layerRef(layer.id)]);
  }
  for (const entry of lines.strips) owners.set(entry.stripId, [stripRef(entry.stripId)]);
  // Follow the same active ancestors as groupingLines. Comparing swatch
  // names would credit a hidden layer when two rows use the same pattern.
  const played = lines.kaleidoscopes.length ? playedGrouping(grouping, ids) : null;
  for (const { layer, groupId, stripIds, look } of lines.kaleidoscopes) {
    if (!look) continue;
    let source = layer.children.find(child => child.id === groupId) || layer;
    while (source && !playsOwnLook(source)) source = parentOf(played, source.id);
    if (source) for (const id of stripIds) owners.set(id, [layerRef(source.id)]);
  }
  const counts = new Map(strips.map(strip => {
    const length = Number(strip.pixelCount || strip.pixels?.length || 0);
    return [strip.id, Number.isSafeInteger(length) && length > 0 ? Math.min(length, 65536) : 0];
  }));
  for (const mirror of lines.mirrors) {
    const source = mirror.sourceStripIds.flatMap(id => Array(counts.get(id) || 0).fill(id));
    const length = mirror.stripIds.reduce((sum, id) => sum + (counts.get(id) || 0), 0);
    let offset = 0;
    for (const id of mirror.stripIds) {
      const refs = new Set();
      for (let i = 0; i < counts.get(id); i++, offset++) {
        const index = mirrorSource(offset, length, source.length);
        for (const ref of owners.get(source[mirror.flip ? source.length - 1 - index : index]) || []) refs.add(ref);
      }
      owners.set(id, [...refs]);
    }
  }
  return { owners, mirrors: new Map(lines.mirrors.map(({ layer, source }) => [layer.id, source.name])) };
}

// A short, human-readable source to accompany the card's frame receipt.
// Select winners by actual coverage instead of listing saved (hidden) rows.
export function compSource(state, strips, label) {
  if (groupingsAreEmpty(state)) return 'Project sections';
  const grouping = activeGrouping(state);
  if (!grouping) return 'Artwork';
  const column = columnsOf(grouping).find(item => item.id === activeColumnId(grouping));
  const { owners } = sourcesByStrip(grouping, strips);
  const winners = unique([...owners.values()].flat());
  const name = look => swatch(look) && (label(state, swatch(look)) || swatch(look));
  const base = winners.includes(wholeRef) ? name(grouping.whole?.look) : '';
  const rows = winners.filter(ref => ref !== wholeRef).map(ref => {
    const id = ref.slice(ref.indexOf(':') + 1);
    if (ref.startsWith('strip:')) {
      return (strips.find(item => item.id === id)?.name || id) + ' ' + name(grouping.stripLooks?.[id]);
    }
    const layer = findLayer(grouping, id);
    return layer ? layer.name + ' ' + name(layer.look) : '';
  }).filter(Boolean);
  const leading = rows.length > 1 ? rows[0] + ' +' + (rows.length - 1) : rows[0];
  const overlay = overlaysOf(grouping).find(row => !row.hidden && row.amount > 0);
  return [column?.name || grouping.name, overlay?.name, [leading, base].filter(Boolean).join(' over ')].filter(Boolean).join(' · ');
}

// The panel is a view of a particular comp. It never rearranges layers or
// rewires strips to change precedence. Unassigned strips still show who
// supplies their colour. Reading this list makes no edits.
export function playOrder(state, strips) {
  const grouping = activeGrouping(state);
  if (!grouping) return null;
  const column = columnsOf(grouping).find(item => item.id === activeColumnId(grouping));
  const { owners, mirrors } = sourcesByStrip(grouping, strips);
  const rows = [];
  const ids = strips.map(strip => strip.id);
  const names = new Map(strips.map(strip => [strip.id, strip.name || strip.id]));
  function add(ref, name, look, covered, depth, mirror = '') {
    const sources = unique(covered.flatMap(id => owners.get(id) || []));
    const state = look ? patternStateOf(grouping, ref) : 'none';
    const click = look ? patternClickOf(grouping, ref) : null;
    const actions = [];
    // The grid square offers one action. A partial parent can also be
    // hidden without first covering its individually assigned children.
    if (click === 'hide' || (state === 'playing' && click === 'show')) actions.push('hide');
    if (click === 'show') actions.push(state === 'hidden' ? 'show' : 'front');
    if (state === 'playing' && click === 'hide' && (ref === wholeRef
      ? grouping.whole?.above?.length : ref.startsWith('layer:') && sources.some(source => source !== ref))) actions.push('front');
    rows.push({ ref, name, depth, look: swatch(look), state, sources, mirror, actions });
  }
  add(wholeRef, WHOLE_PIECE_NAME, grouping.whole?.look, ids, 0);
  const placed = new Set();
  function visit(children, depth) {
    for (const item of children) {
      if (item.stripId) {
        placed.add(item.stripId);
        add(stripRef(item.stripId), names.get(item.stripId), grouping.stripLooks?.[item.stripId], [item.stripId], depth);
      } else {
        add(layerRef(item.id), item.name, item.look, stripIdsIn(item), depth, mirrors.get(item.id));
        visit(item.children, depth + 1);
      }
    }
  }
  visit(grouping.layers, 1);
  visit(ids.filter(id => !placed.has(id)).map(stripId => ({ stripId })), 1);
  // Count each physical strip once. One receiving mirror strip may
  // contain parts of several other strips with different base patterns.
  const looks = new Map(rows.map(row => [row.ref, row.look]));
  const totals = new Map();
  for (const id of ids) {
    const winners = unique((owners.get(id) || []).map(ref => looks.get(ref)).filter(Boolean));
    const key = JSON.stringify([...winners].sort());
    if (!totals.has(key)) totals.set(key, { looks: winners, count: 0 });
    totals.get(key).count++;
  }
  const coverage = [...totals.values()].sort((a, b) => b.count - a.count);
  const cells = overlaysOf(grouping);
  const overlays = cells.map((item, index) => {
    // Row order is shared across comps. Never move one past a row that
    // would also reorder someone else's composition, even a locked one.
    const canMove = to => {
      const other = cells[to];
      if (!other || item.locked || other.locked) return false;
      const shared = grouping.overlayRows?.map(row => row.id) || [];
      const a = shared.indexOf(item.id), b = shared.indexOf(other.id);
      const moved = shared.slice(Math.min(a, b), Math.max(a, b) + 1);
      return !grouping.columns?.some(col => col.id !== column.id && moved.filter(id => col.cells?.[id]).length > 1);
    };
    const actions = [item.hidden ? 'show' : 'hide'];
    if (canMove(index - 1)) actions.push('up');
    if (canMove(index + 1)) actions.push('down');
    return {
      ref: 'overlay:' + item.id, name: item.name, state: item.hidden ? 'hidden' : 'playing', actions,
      amount: Math.round(item.amount * 100), blend: OVERLAY_BLEND_WORDS[item.blend].label,
      targets: item.targets?.map(ref => rows.find(row => row.ref === ref)?.name || ref) || [WHOLE_PIECE_NAME],
    };
  });
  return { name: column.name, locked: Boolean(column.locked), rows, overlays, coverage,
    groupingId: grouping.id, columnId: column.id, signature: JSON.stringify(grouping) };
}

export function adjustPlayOrder(state, order, ref, action) {
  const grouping = activeGrouping(state);
  if (!grouping || !order || order.locked || grouping.id !== order.groupingId
    || activeColumnId(grouping) !== order.columnId || JSON.stringify(grouping) !== order.signature) return state;
  const row = [...order.rows, ...order.overlays].find(item => item.ref === ref);
  if (!row?.actions.includes(action)) return state;
  if (ref.startsWith('overlay:')) {
    const id = ref.slice(8);
    if (action === 'up' || action === 'down') return moveOverlay(state, grouping.id, id, order.overlays.indexOf(row) + (action === 'up' ? -1 : 1));
    return setOverlayHidden(state, grouping.id, id, action === 'hide');
  }
  if (ref === wholeRef && action === 'front') return playWholeLook(state, grouping.id, grouping.whole.look);
  return setPatternShown(state, grouping.id, ref, action !== 'hide');
}
