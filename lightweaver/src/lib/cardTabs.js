// The cards on the bottom bar, worked out in one place: which tabs there are, in
// which order, what each one says, and which one holds the layout being edited.
// A card and a layout are separate things: a tab is a card, and what is on
// it is a fact about it. See docs/cards-bar.md.
import { cardForProject, lastPieceForCard, savedPiece } from './cardMemory.js';
import { normalizeCardId, seenWhere } from './artworkSetup.js';
import { cardNameFromId, cardTabHosts } from './cardDiscoveryHints.js';
export { cardTabHosts };

const NO_NAME = new Set(['', 'lightweaver', 'untitled', 'untitled project']);
const named = value => (NO_NAME.has(String(value || '').trim().toLowerCase()) ? '' : String(value).trim());

// A manually entered card may never have answered here. Give it a tab and
// local address hints only. Its assigned project says nothing about playback.
export function cardTabRecords(records, artworks) {
  const byId = new Map();
  for (const record of records) {
    const hints = new Set();
    // Account cards and browser observations can have an obsolete IP
    // even when the artwork has a usable address. Keep both to check.
    const name = cardNameFromId(record.id);
    if (name && (record.fromAccount || record.lastSeenAt || record.exactWrites)) {
      for (const artwork of artworks) {
        if (artwork?.cardId !== record.id) continue;
        const where = seenWhere({ address: artwork.cardAddress, hostname: artwork.cardHostname });
        if (where.cardAddress && where.cardAddress !== '192.168.4.1') hints.add(where.cardAddress);
        if (where.cardHostname && where.cardHostname !== 'lightweaver.local') hints.add(where.cardHostname);
      }
      if (!record.hostname && !record.host?.endsWith('.local')) hints.add(name);
      for (const host of cardTabHosts(record)) hints.delete(host);
    }
    byId.set(record.id, hints.size ? { ...record, lookupHosts: [...hints] } : record);
  }
  for (const artwork of artworks) {
    const id = artwork?.cardId;
    if (!id || normalizeCardId(id).value !== id || byId.has(id)) continue;
    const { cardAddress, cardHostname } = seenWhere({ address: artwork.cardAddress, hostname: artwork.cardHostname });
    byId.set(id, { id, address: cardAddress || '', hostname: cardHostname || '' });
  }
  return [...byId.values()];
}

// Find can reach a card at a new address before this browser or the
// account knows it. Only add the host that actually answered, and only
// to an existing tab. Never adopt the search's installation or pairing.
export function withSearchHost(record, searchRows = []) {
  const row = searchRows.find(item => item.id === record.id);
  if (!row?.host || !row.exactWrites || !row.bootId || row.wifiPending
    || row.incompatible || row.usb || cardTabHosts(record).includes(row.host)) return record;
  return { ...record, lookupHosts: [...(record.lookupHosts || []), row.host] };
}

// A bare artwork link or a name derived only from an ID is not a saved
// destination. Compare the actual routes used as well as the assignment.
export function startupTabKey(card, hosts) {
  if (!cardNameFromId(card.id) || !card.projectId || card.noProject || card.incompatible
    || !(card.fromAccount || card.lastSeenAt || card.exactWrites)
    || !(card.address || card.host || card.hostname)) return '';
  return JSON.stringify([card.id, card.projectId, hosts]);
}

// On a cold return the other cards can become reachable a little later
// than the selected one. Only its first connection gets this opportunity.
export function createCardTabStartup(returningId) {
  let misses = new Set();
  return {
    begin(liveId) {
      if (!returningId) return null;
      const selected = returningId;
      const prior = misses;
      misses = new Set();
      if (liveId) returningId = '';
      if (liveId && liveId !== selected) return null;
      return (card, hosts, noStatusReply) => {
        if (!noStatusReply || card.id === selected) return false;
        const key = startupTabKey(card, hosts);
        if (!key) return false;
        if (liveId) return prior.delete(key);
        misses.add(key);
        return false;
      };
    },
  };
}

// A connected search issues many short requests to unknown addresses.
// Finish the current batch before starting a tab's status deadline, and
// hold the next batch until that read completes. Independent tab checks
// still run together. A foreground check never waits on an older poll.
export function createCardReadTurns() {
  const batches = new Set();
  const checks = new Set();
  async function run(ours, work) {
    const pending = Promise.resolve().then(work);
    ours.add(pending);
    try { return await pending; }
    finally { ours.delete(pending); }
  }
  return {
    async batch(work) {
      while (checks.size) await Promise.allSettled(checks);
      return run(batches, work);
    },
    check: work => run(checks, async () => {
      if (batches.size) await Promise.allSettled(batches);
      return work();
    }),
  };
}

// A USB setup supplies a new verified route, even if the router handed
// out the same address again. Only polls started on that row can replace
// its answer. Keep the new route for retries if one of those polls fails.
export function applyCardTabPoll(answers, record, answer) {
  const joined = answers[record.id]?.joined;
  if (joined && joined !== record) return answers;
  return { ...answers, [record.id]: joined ? { ...answer, joined } : answer };
}

// One press may wait for the scheduled first poll, never a later retry.
// A changed address, assignment or connection retires that choice.
const choiceKey = (tab, link) => JSON.stringify([
  tab.id, tab.record.projectId, tab.record.address, tab.rememberedHost, tab.record.hostname, tab.record.lookupHosts,
  link?.card?.id, link?.validatedBootId, link?.operationGeneration, link?.disconnectGeneration,
  link?.expectedCard?.pickerSelectionId, link?.readiness?.projectId,
]);

export function waitForCardTab(tab, link, now = performance.now()) {
  if (!tab?.firstCheck || !link?.card?.id || link.card.id === tab.id || link.card.id !== link.readiness?.cardId
    || !link.validatedBootId || link.validatedBootId !== link.readiness.bootId) return null;
  return { id: tab.id, key: choiceKey(tab, link), until: now + 5000 };
}

export function checkedCardTab(press, tab, link, now = performance.now()) {
  if (!press || !tab || tab.isLive || now >= press.until || choiceKey(tab, link) !== press.key) return 'cancel';
  if (tab.firstCheck) return 'wait';
  const answer = tab.answer;
  return tab.dot === 'on' && answer?.exact && answer.bootId && answer.cardId === press.id && answer.host === tab.record.host
    && answer.projectId === tab.record.projectId ? 'switch' : 'menu';
}

// A press starts the scheduled first check early. It never starts
// another one, including when that check is already waiting for permission.
export function scheduleFirstCardLook(look) {
  const cancel = () => { clearTimeout(timer); timer = null; };
  const run = () => {
    if (timer === null) return;
    cancel();
    void look(true);
  };
  let timer = setTimeout(run, 400);
  return {
    cancel,
    advance(press, tab, link, visible, now) {
      if (visible && checkedCardTab(press, tab, link, now) === 'wait') run();
    },
  };
}

// In-memory comparison only. A newer connection, boot or installation
// must not supply the result for the tab that was just opened.
export function switchTargetKey(link) {
  const status = link?.readiness;
  if (!status?.cardId || status.cardId !== link.card?.id || !status.bootId
    || link.validatedBootId !== status.bootId || link.requiresStableRevalidation
    || !['connected-direct', 'connected-bridge'].includes(link.state)) return '';
  return JSON.stringify([link.operationGeneration, link.disconnectGeneration, status.cardId, status.bootId,
    status.projectId, status.projectRevision, status.projectFingerprint, status.projectHead]);
}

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

// During a deliberate transfer the drawing still belongs to its source.
// Keep that save binding, but don't mark it as the card receiving the layout.
export function visibleEditedCardId(editedId, liveId, hash) {
  const route = new URLSearchParams(String(hash || '').replace(/^#/, ''));
  return liveId && liveId !== editedId && route.get('screen') === 'card'
    && route.get('section') === 'setup' && route.get('task') === 'install-project'
    && route.get('replace') === 'project' ? '' : editedId;
}

/**
 * @param {object[]} records   picker records, the account's cards included
 * @param {object} answers     { [cardId]: { reachable, piece } } from the last look around
 * @param {object} live        the one card Studio is linked to: { id, dot, status, projectId, projectName, verified }
 * @param {object} numbers     { [cardId]: number } from cardNumbers.js
 * @param {string[][]} groups  linked cards, each in wall order
 */
export function deriveCardTabs({ records = [], answers = {}, searchRows, checking = false, live = null, numbers = {}, words = {}, groups = [], nameFor = card => card.id, memory = {} } = {}) {
  const byId = new Map(records.map(record => [record.id, record]));
  if (live?.id && !byId.has(live.id)) byId.set(live.id, { id: live.id });
  const tabs = [...byId.values()].map(known => {
    const isLive = live?.id === known.id;
    const answer = isLive ? null : answers[known.id];
    const record = isLive ? known : withSearchHost(answer?.joined || known, searchRows);
    const wifiPending = isLive ? live.wifiPending === true : answer?.reason === 'wifi-pending';
    const restarting = isLive && live.restarting === true && !live.verified;
    const said = isLive && live.projectId !== undefined ? live : answer?.reachable ? answer.piece : null;
    const projectId = (said ? said.projectId : record.projectId) || '';
    const saved = savedPiece(projectId, memory);
    const last = !said && !projectId ? lastPieceForCard(record.id, memory) : null;
    const reported = named(said?.projectName);
    const empty = !restarting && (said ? !projectId && !reported : record.noProject === true);
    const firstCheck = Boolean(checking && !isLive && !answer && projectId && !empty && !record.incompatible
      && cardTabHosts(record).length);
    // A saved copy can have a different title from the one installed on
    // this card. Its name and the card's nickname remain independent.
    const verified = isLive ? live.verified : said?.cardId === record.id && said?.bootId;
    const installed = projectId && !wifiPending && verified ? reported : '';
    // A remembered title belongs to the earlier project. A new boot may
    // announce a replacement ID before it supplies the replacement name.
    const remembered = said && record.projectId !== projectId ? '' : named(record.projectTitle);
    const hideProject = empty || firstCheck || restarting;
    const legacy = !wifiPending && (isLive ? live.verified !== false : !said?.cardId || said.cardId === record.id);
    // A press still has to verify this address before switching. Give it
    // the route that just answered, without changing the remembered one
    // or treating a change of the underlying hints as the same press.
    const answeredHere = !isLive && verified && !wifiPending && !answer.cached && said.exact
      && cardTabHosts(record).includes(said.host);
    return {
      id: record.id,
      rememberedHost: record.host,
      record: answeredHere && said.host !== record.host ? { ...record, host: said.host } : record,
      name: nameFor(record),
      isLive,
      firstCheck,
      wifiPending,
      restarting,
      dot: restarting || wifiPending ? 'busy' : isLive ? live.dot : answer?.reachable ? 'on' : 'off',
      status: restarting ? 'Restarting card' : firstCheck ? 'Checking' : wifiPending ? 'Still joining Wi-Fi' : isLive ? live.status : answer?.reachable ? 'Connected' : 'Not connected',
      projectId,
      linkedOnly: Boolean(!hideProject && !remembered && last?.linkedOnly),
      // Two cards can share a project ID. Keep it for the queued press,
      // but don't borrow the other copy's title or preview while checking.
      piece: hideProject ? '' : installed || saved?.name || remembered || last?.name || (legacy ? reported : ''),
      saved: hideProject ? null : saved || (last?.item ? last : null),
      empty,
      answer: answer?.reachable ? answer.piece : null,
      ...(answer?.poll && !answer.cached && { poll: answer.poll }),
    };
  });
  // Count names across the whole bar before any cards move into More.
  // Match the picker and keep the original name for editing and saving.
  const counts = new Map();
  for (const tab of tabs) {
    const key = tab.name.toLowerCase();
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  for (const tab of tabs) {
    const word = words[tab.id.toLowerCase()];
    const shared = word && word.toLowerCase() !== tab.name.toLowerCase() && counts.get(tab.name.toLowerCase()) > 1;
    tab.compactName = shared ? word : tab.name;
    tab.displayName = shared ? `${word} · ${tab.name}` : tab.name;
  }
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

// Size by identity, never by which card has the pencil or a fresh frame.
// The dot, menu, gaps and Following fit inside the same tab on each press.
export function cardTabWidth(tab, titleSpace = 0) {
  const base = 112 + Math.min(150, tab.displayName.length * 7);
  // Limit spare title space only. The group mark sits outside the card.
  return Math.min(296, base + titleSpace) + (tab.groupStart ? 22 : 0);
}

/**
 * Keep the editor and the connected card in sight, in their original order.
 * When only one fits, the connected card must still open its own controls.
 */
export function fitCardTabs(tabs, { width = Infinity, tabWidth = 150, moreWidth = 64, keep = [], connectedId = '', compact = false } = {}) {
  const pinned = new Set([connectedId, ...keep].filter(Boolean));
  // Two compact tabs can share the row without project subtitles. This
  // also applies when the same card is both connected and being edited.
  const phoneWidth = tab => tabs.length === 2 || (connectedId && pinned.size > 1 && pinned.has(tab.id)) ? 68 : 116;
  const size = compact ? phoneWidth : typeof tabWidth === 'function' ? tabWidth : () => tabWidth;
  if (tabs.reduce((sum, tab) => sum + size(tab), 0) <= width) return { shown: tabs, hidden: [] };
  const inSight = new Set();
  let room = width - moreWidth;
  const take = (tab, always = false) => {
    if (!tab || inSight.has(tab.id) || (!always && size(tab) > room)) return;
    inSight.add(tab.id);
    room -= size(tab);
  };
  pinned.forEach(id => take(tabs.find(tab => tab.id === id), !inSight.size));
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
