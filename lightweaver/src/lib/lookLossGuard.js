// A save must not quietly wipe looks off the card.
//
// Live Studio 2738 on the real card (bench 1.2.6, 2026-11-23): after "Open
// installed project", a light count change sent a project holding only Fire,
// and five of the card's six looks were gone (todo/plans/practice-card-
// interruptions.md, L1). Whatever made the draft short — a stale browser
// draft, a card that read back short — the save is where it becomes loss.
//
// So before any project save, Studio compares the looks the card holds with
// the looks the save would send. Both lists use the card's own runtime ids, so
// no id mapping is needed. If the save would drop looks the owner did not
// remove themselves in this tab, the save stops (nothing is sent) and the
// owner chooses: keep the card's looks (re-read and merge), or replace anyway.
// Deliberate removals belong only to the resulting edit and its installation.

import { stillHoldsDesign } from './keepOnPiece.js';

// Playlist objects are local to an open document. Neither reopening a saved
// file nor duplicating a tab can copy this one-use permission.
const removals = new WeakMap();
// Only the alert produced by a complete comparison can authorize its one
// replacement. Keep the binding out of the error, logs and browser storage.
const reviews = new WeakMap();
// Card entries that are not looks the owner made.
const NOT_LOOKS = new Set(['blackout', '']);
// Studio writes this look itself from the layers of the open design
// (cardRuntimeProject.js), so one pattern over the whole piece leaves it out.
// Nobody made it, and the next save with layers writes it again.
const WRITTEN_BY_STUDIO = /^lightweaver-section-layout(-\d+)?$/;

// Called only after the controller accepts the edit. Track only enabled
// runtime IDs explicitly removed, never incidental playlist normalization.
export function noteLooksRemovedByOwner({ before, after, removedIds, projectId, lifecycle, readLifecycle, readLink }) {
  const previous = removals.get(before);
  removals.delete(before);
  if (!Array.isArray(before) || !Array.isArray(after) || before === after || !removedIds.length) return;
  const remaining = new Set(ids(after));
  const removed = new Set(ids(before.filter(item => item?.enabled !== false))
    .filter(id => removedIds.includes(id) && !remaining.has(id)));
  if (!removed.size) return;
  const { generation, editedRevision, installation } = lifecycle;
  const link = readLink();
  if (!Number.isSafeInteger(generation) || !Number.isSafeInteger(editedRevision)
      || !Number.isSafeInteger(link?.operationGeneration) || !Number.isSafeInteger(link?.disconnectGeneration)
      || !installation?.projectFingerprint || !link?.host || !['direct', 'bridge'].includes(link.transport)
      || !stillHoldsDesign(link, installation, projectId)) return;
  const { host, transport, validatedBootId, operationGeneration, disconnectGeneration } = link;
  const revision = editedRevision + 1;
  const current = (expectedRevision, ...reports) => {
    const live = readLink();
    const editor = readLifecycle();
    return editor.generation === generation && editor.editedRevision === expectedRevision
      && live?.state === 'connected-' + transport && live.host === host && live.transport === transport
      && (!live.expectedCard?.id || live.expectedCard.id === installation.cardId)
      && live.validatedBootId === validatedBootId && live.operationGeneration === operationGeneration
      && live.disconnectGeneration === disconnectGeneration
      && stillHoldsDesign(live, editor.installation, projectId)
      && stillHoldsDesign(live, installation, projectId, ...reports);
  };
  if (!current(editedRevision)) return;
  // Chain consecutive deletes only when the previous result was exactly
  // this edit's input, with no intervening edit, undo or card change.
  if (previous && !previous.used && previous.projectId === projectId && previous.revision === editedRevision
      && previous.readLifecycle === readLifecycle && previous.current(editedRevision)) {
    for (const id of previous.removed) if (!remaining.has(id)) removed.add(id);
  }
  removals.set(after, { projectId, generation, revision, readLifecycle, host, transport, removed, current });
}

export function clearLooksRemovedByOwner(playlist) {
  removals.delete(playlist);
}

export function takeLookRemoval(edit, { host, transport, projectId }) {
  const playlist = edit?.playlist;
  const record = removals.get(playlist);
  if (!record || record.used || record.projectId !== edit.projectId || record.generation !== edit.generation
      || record.revision !== edit.revision) return null;
  // Consume at the start of a save. Keep it revocable if the edit is undone
  // or its local save fails while the card is still being checked.
  record.used = true;
  if (projectId !== record.projectId || host !== record.host || transport !== record.transport
      || !record.current(record.revision)) return null;
  return (evidence, patterns) => {
    if (removals.get(playlist) !== record || !record.current(record.revision, evidence)) return null;
    // Older pattern lists carry no identity. Do not ignore a contradiction
    // when they do carry it, or when both project ID fields are present.
    if ([evidence, patterns].some(report => (report?.piece?.id != null && report.piece.id !== projectId)
        || (report?.projectId != null && report.projectId !== projectId))) return null;
    if (['cardId', 'bootId', 'projectRevision', 'projectFingerprint']
      .some(key => patterns?.[key] != null && patterns[key] !== evidence[key])) return null;
    return record.removed;
  };
}

export function takeLookReview(offer) {
  const review = reviews.get(offer);
  reviews.delete(offer);
  return review;
}

export function reviewedLookLoss(dropped, review, { edit, host, transport, projectId, current }) {
  if (!edit || edit.projectId !== projectId || !Number.isSafeInteger(edit.generation)
      || !Number.isSafeInteger(edit.revision) || !current?.cardId || !current.bootId
      || (current.projectId ?? current.piece?.id) !== projectId) return false;
  const key = JSON.stringify([host, transport, projectId, edit.generation, edit.revision,
    current.cardId, current.bootId, current.projectRevision, current.projectFingerprint,
    dropped.cardIds, dropped.sentIds, dropped.missing]);
  if (review?.key === key && review.playlist === edit.playlist && review.selection === edit.selection
      && (!edit.isCurrent || edit.isCurrent())) return true;
  reviews.set(dropped, { key, count: dropped.cardIds.length, playlist: edit.playlist, selection: edit.selection });
  return false;
}

// Firmware counts the entire installed table, including stock and generated
// entries. A blackout control cannot fill a missing slot in that table.
export function completeCardLooks(patterns, counts) {
  if (!Array.isArray(patterns)) return false;
  const rows = patterns.filter(row => row?.id !== 'blackout');
  return rows.every(row => typeof row?.id === 'string' && row.id.trim() !== '')
    && ids(rows).length === rows.length && counts.every(count => count === rows.length);
}

function ids(list) {
  return [...new Set((Array.isArray(list) ? list : [])
    .map(item => String(item?.id || '').trim())
    .filter(id => !NOT_LOOKS.has(id)))];
}

// A stock pattern on the card (its id is the pattern itself, e.g. Studio's
// automatic default look "aurora" before the owner saves any looks) is
// recreated by picking that pattern. Replacing it with the owner's first
// playlist is ordinary. The guard protects looks the owner made: combos,
// recordings, journeys, and anything saved under its own id.
const STOCK_MODES = new Set(['procedural', 'preset']);
function isStockCardPattern(pattern) {
  const id = String(pattern?.id || '').trim();
  return STOCK_MODES.has(String(pattern?.mode || '')) && id !== '' && id === String(pattern?.runtimePatternId || '').trim();
}

/**
 * What a save would drop. `cardPatterns` is the card's /api/patterns payload;
 * `runtimePackage` the package about to be sent.
 */
export function looksDroppedBySave(cardPatterns, runtimePackage) {
  const config = runtimePackage?.config || runtimePackage || {};
  const cardList = Array.isArray(cardPatterns?.patterns) ? cardPatterns.patterns : [];
  const cardIds = ids(cardList);
  const stock = new Set(cardList.filter(isStockCardPattern).map(pattern => String(pattern.id).trim()));
  const sentIds = ids(config.looks);
  const sent = new Set(sentIds);
  return { cardIds, sentIds, missing: cardIds.filter(id => !sent.has(id) && !stock.has(id) && !WRITTEN_BY_STUDIO.test(id)) };
}

/** True when the save must stop and ask. */
export function saveWouldLoseLooks(dropped, { removedByOwner } = {}) {
  return Boolean(dropped?.missing.some(id => !(removedByOwner instanceof Set) || !removedByOwner.has(id)));
}

export function lookLossMessage(dropped) {
  const have = dropped.cardIds.length;
  const send = dropped.sentIds.length;
  const lose = dropped.missing.length;
  return `Not saved: the card holds ${have} look${have === 1 ? '' : 's'}, and this save would send ${send}. `
    + `${lose} look${lose === 1 ? '' : 's'} would be removed from the card. Nothing was sent.`;
}

/**
 * Keep the card's looks: the looks (and their playlist entries) the card has
 * and the draft does not, added to the draft's controller. Everything the
 * owner changed in the draft stays. `cardController` is the controller
 * reconstructInstalledCardState builds from the card's own read-back.
 */
export function mergeCardLooksIntoController(controller = {}, cardController = {}) {
  const looks = Array.isArray(controller.looks) ? controller.looks : [];
  const playlist = Array.isArray(controller.playlist) ? controller.playlist : [];
  const haveLook = new Set(looks.map(look => String(look?.id || '')));
  const havePlaylist = new Set(playlist.map(entry => String(entry?.id || '')));
  const addedLooks = (Array.isArray(cardController.looks) ? cardController.looks : [])
    .filter(look => look?.id && !haveLook.has(String(look.id)));
  const addedPlaylist = (Array.isArray(cardController.playlist) ? cardController.playlist : [])
    .filter(entry => entry?.id && !havePlaylist.has(String(entry.id)));
  return {
    ...controller,
    looks: [...looks, ...addedLooks],
    playlist: [...playlist, ...addedPlaylist],
  };
}

/**
 * Read the card's looks and rebuild them as a Studio controller, using the
 * open project's own strips and sections as the skeleton. For "Keep the
 * card's looks".
 */
export async function readCardLooksController({ host, cardId = '', transport, skeleton = {}, readers = {} } = {}) {
  const live = readers.patterns && readers.zones ? null : await import('./cardLiveControl.js');
  const { reconstructInstalledCardState } = readers.reconstruct ? { reconstructInstalledCardState: readers.reconstruct } : await import('./cardProjectAdoption.js');
  const readPatterns = readers.patterns || (options => live.readCardPatternsFromCard(options));
  const readZones = readers.zones || (options => live.readCardZonesFromCard(options));
  const options = { host, expectedCardId: cardId, transport, timeoutMs: 6000 };
  const [patterns, zones] = await Promise.all([readPatterns(options), readZones(options).catch(() => null)]);
  const rebuilt = reconstructInstalledCardState({ skeleton, patterns, zones, cardId });
  return rebuilt?.devices?.standaloneController || {};
}
