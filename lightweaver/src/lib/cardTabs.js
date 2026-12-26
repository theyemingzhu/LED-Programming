// The cards on the bottom bar, worked out in one place: which tabs there are, in
// which order, what each one says, and which one holds the layout being edited.
// Pure. A card and a layout are separate things: a tab is a card, and what is on
// it is a fact about it. See docs/cards-bar.md.
import { cardForProject, lastPieceForCard, savedPiece } from './cardMemory.js';

const NO_NAME = new Set(['', 'lightweaver', 'untitled', 'untitled project']);
const named = value => (NO_NAME.has(String(value || '').trim().toLowerCase()) ? '' : String(value).trim());

/**
 * Which card holds the open layout, or ''. What a card says it plays comes
 * first; what Studio remembers counts only for a card that says nothing.
 * The connected card wins when the same layout is on several.
 */
export function editedCardId({ project, tabs = [], liveId = '', memory = {}, remoteId = '' } = {}) {
  if (!project?.id) return '';
  const holds = tabs.filter(tab => tab.projectId === project.id).map(tab => tab.id);
  const remembered = cardForProject(project, { ...memory, remoteId, prefer: liveId });
  if (holds.includes(liveId)) return liveId;
  if (holds.includes(remembered)) return remembered;
  if (holds.length) return holds[0];
  const tab = tabs.find(item => item.id === remembered);
  return tab && !tab.projectId ? remembered : '';
}

/**
 * @param {object[]} records   picker records, the account's cards included
 * @param {object} answers     { [cardId]: { reachable, piece } } from the last look around
 * @param {object} live        the one card Studio is linked to: { id, dot, status, projectId, projectName, blank }
 * @param {object} numbers     { [cardId]: number } from cardNumbers.js
 * @param {string[][]} groups  linked cards, each in wall order
 */
export function deriveCardTabs({ records = [], answers = {}, live = null, numbers = {}, groups = [], nameFor = card => card.id, memory = {} } = {}) {
  const byId = new Map(records.map(record => [record.id, record]));
  if (live?.id && !byId.has(live.id)) byId.set(live.id, { id: live.id });
  const tabs = [...byId.values()].map(record => {
    const isLive = live?.id === record.id;
    const answer = isLive ? null : answers[record.id];
    const said = isLive && live.projectId !== undefined ? live : answer?.reachable ? answer.piece : null;
    const projectId = (said ? said.projectId : record.projectId) || '';
    const saved = savedPiece(projectId, memory);
    const last = !said && !projectId ? lastPieceForCard(record.id, memory) : null;
    const empty = said ? !projectId && !named(said.projectName) : record.noProject === true;
    return {
      id: record.id,
      record,
      name: nameFor(record),
      isLive,
      dot: isLive ? live.dot : answer?.reachable ? 'on' : 'off',
      status: isLive ? live.status : answer?.reachable ? 'Connected' : 'Not connected',
      projectId,
      piece: empty ? '' : saved?.name || named(said?.projectName) || named(record.projectTitle) || last?.name || '',
      saved: empty ? null : saved || (last?.item ? last : null),
      empty,
      answer: answer?.reachable ? answer.piece : null,
    };
  });
  const order = tab => numbers[tab.id] || Number.MAX_SAFE_INTEGER;
  tabs.sort((a, b) => order(a) - order(b) || a.id.localeCompare(b.id));
  // Linked cards stand next to each other, where the first of them stood.
  const groupOf = new Map();
  groups.forEach((ids, index) => ids.forEach(id => { if (byId.has(id) && !groupOf.has(id)) groupOf.set(id, index); }));
  const placed = new Set();
  const ordered = [];
  for (const tab of tabs) {
    if (placed.has(tab.id)) continue;
    const index = groupOf.get(tab.id);
    const together = index === undefined ? [tab] : groups[index].map(id => tabs.find(item => item.id === id)).filter(Boolean);
    const linked = together.length > 1;
    together.forEach((item, position) => {
      if (placed.has(item.id)) return;
      placed.add(item.id);
      ordered.push({ ...item, group: linked ? index : null, groupStart: linked && position === 0, groupEnd: linked && position === together.length - 1 });
    });
  }
  return ordered;
}

/**
 * Which tabs fit in one row. The edited and the connected card always stay in
 * sight; the rest go behind "N more". Order never changes.
 */
export function fitCardTabs(tabs, { width = Infinity, tabWidth = 150, moreWidth = 64, keep = [] } = {}) {
  const size = typeof tabWidth === 'function' ? tabWidth : () => tabWidth;
  if (tabs.reduce((sum, tab) => sum + size(tab), 0) <= width) return { shown: tabs, hidden: [] };
  const inSight = new Set();
  let room = width - moreWidth;
  const take = (tab, always = false) => {
    if (!tab || inSight.has(tab.id) || (!always && size(tab) > room)) return;
    inSight.add(tab.id);
    room -= size(tab);
  };
  keep.filter(Boolean).forEach((id, index) => take(tabs.find(tab => tab.id === id), index === 0));
  if (!inSight.size) take(tabs[0], true);
  // In order, and no later short one jumps ahead of a longer one that did not fit.
  for (const tab of tabs) {
    if (!inSight.has(tab.id) && size(tab) > room) break;
    take(tab);
  }
  return { shown: tabs.filter(tab => inSight.has(tab.id)), hidden: tabs.filter(tab => !inSight.has(tab.id)) };
}

/** Linked cards of the account, as card ids in wall order. */
export function linkedCardGroups(links = {}, artworks = []) {
  return Object.values(links)
    .map(link => (link?.linked || []).map(id => artworks.find(row => row.id === id)?.cardId).filter(Boolean))
    .filter(ids => ids.length > 1);
}
