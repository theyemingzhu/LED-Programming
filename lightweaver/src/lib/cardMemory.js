// Which piece a card last held, worked out from what the account and this
// browser already remember. A suggestion only: it never writes, never locks a
// card to a piece, and any piece can go on any card.
import { projectSummary, readProjectSummary } from './projectSummary.js';

const HARDWARE_ID = /^lw-[a-f\d]{12}$/;
const NO_NAME = new Set(['', 'lightweaver', 'untitled project', 'untitled']);

function named(value) {
  const text = String(value || '').trim();
  return NO_NAME.has(text.toLowerCase()) ? '' : text;
}

function copyStatus(summary) {
  const partial = summary?.partial === true;
  const confirmed = Boolean(summary?.leds && !partial && (summary.art || summary.partial === false));
  return { partial, confirmed };
}

function cloudPiece(project) {
  const summary = project.document ? projectSummary(project.document) : readProjectSummary(project.summary);
  return {
    name: named(project.title), projectId: project.embeddedProjectId || '', summary, ...copyStatus(summary),
    item: { key: `online:${project.id}`, source: 'online', id: String(project.id), title: String(project.title || 'Untitled Project'), raw: project },
  };
}

function browserPiece(record) {
  let summary = null;
  try { summary = projectSummary(record.project); } catch { /* A damaged record still has its name. */ }
  if (!summary?.leds) return null;
  return {
    name: named(record.name || record.project?.name), projectId: record.project?.id || '', summary, ...copyStatus(summary),
    item: { key: `device:${record.id}`, source: 'device', id: String(record.id), title: String(record.name || 'Untitled Project'), raw: record },
  };
}

function usableCopy(project) {
  // Older saved projects predate summaries. An explicit zero means there are no lights to restore.
  return project?.id && !project.archived && !project.draftOfProjectId
    && (!project.document || project.document.id === project.embeddedProjectId)
    && (project.summary == null || readProjectSummary(project.summary)?.leds > 0);
}

function installed(artwork) {
  return Number.isSafeInteger(artwork?.installedRevision) && artwork.installedRevision > 0;
}

/** Prefer a complete copy. Other documents are still available for editing. */
export function savedPiece(projectId, { cloudProjects = [], browserRecords = [] } = {}) {
  if (!projectId) return null;
  let fallback = null;
  for (const project of cloudProjects) {
    if (project.embeddedProjectId !== projectId || !usableCopy(project)) continue;
    const piece = cloudPiece(project);
    if (piece.confirmed) return piece;
    fallback ||= piece;
  }
  for (const record of browserRecords) {
    if (record?.project?.id !== projectId) continue;
    const piece = browserPiece(record);
    if (piece?.confirmed) return piece;
    fallback ||= piece;
  }
  return fallback;
}

/**
 * Only suggest putting an independently confirmed copy back. Legacy and partial
 * projects are still available through the ordinary project picker.
 */
export function lastPieceForCard(cardId, memory, beforeReset) {
  if (!HARDWARE_ID.test(cardId || '') || (beforeReset && (beforeReset.cardId !== cardId || beforeReset.hasProject === false))) return null;
  const history = rememberedPiece(cardId, memory);
  let piece = history;
  // A USB title is useful to the owner, but only an exact project id can
  // establish a saved copy. Never fill a missing live copy from card history.
  if (beforeReset?.projectId || beforeReset?.projectName) {
    const { projectId, projectName } = beforeReset;
    const copy = savedPiece(projectId, memory);
    piece = {
      ...(copy || { name: named(projectName), projectId, summary: null, item: null }),
      matchesHistory: Boolean(projectId && history?.projectId === projectId),
    };
  }
  return !piece?.item || piece.confirmed ? piece : { ...piece, item: null, summary: null };
}

function rememberedPiece(cardId, { artworks = [], cloudProjects = [], accountCards = [], browserRecords = [] } = {}) {
  const artwork = artworks.find(row => row?.cardId === cardId);
  const row = accountCards.find(card => card?.cardId === cardId);
  // A card's own report outranks an older save or a place's planned assignment.
  // If that particular copy is missing, don't substitute an unrelated one.
  if (row?.projectId) {
    return savedPiece(row.projectId, { cloudProjects, browserRecords })
      || { name: named(row.projectTitle), projectId: row.projectId, summary: null, item: null };
  }
  // A manual link is a label, not proof that this card ever received that project.
  const bound = installed(artwork)
    ? cloudProjects.find(project => project.id === artwork.projectId && usableCopy(project))
    : cloudProjects.find(project => project.boundCardId === cardId && usableCopy(project));
  if (bound) {
    const piece = cloudPiece(bound);
    if (artwork?.projectId === bound.id) piece.name = named(artwork.name) || piece.name;
    return piece;
  }
  const local = browserRecords.find(record => record?.project?.cardBinding?.cardId === cardId);
  const copy = local && browserPiece(local);
  if (copy) return copy;
  const name = named(row?.projectTitle) || named(artwork?.name);
  return name ? { name, projectId: '', summary: null, item: null, linkedOnly: !named(row?.projectTitle) } : null;
}

/**
 * The card a saved design belongs to, or ''. The last save wins. One design can
 * play on several cards, so a card named in `prefer` is kept when it is one.
 */
export function cardForProject(project, { artworks = [], cloudProjects = [], accountCards = [], remoteId = '', prefer = '' } = {}) {
  const remote = cloudProjects.find(row => (remoteId ? row.id === remoteId : row.embeddedProjectId === project?.id));
  const ids = [
    project?.cardBinding?.cardId,
    ...accountCards.filter(card => card?.projectId && card.projectId === project?.id).map(card => card.cardId),
    remote?.boundCardId,
    ...(remote ? artworks.filter(row => row?.projectId === remote.id && installed(row)).map(row => row.cardId) : []),
  ].filter(value => HARDWARE_ID.test(value || ''));
  return ids.includes(prefer) ? prefer : ids[0] || '';
}

// A planned assignment is not proof of installation, but it does mean this
// is not an independent drawing. Check the actual document again after GET.
export function independentArtworkProject(project, memory) {
  const { cloudProjects = [], artworks = [], pickerCards = [], remoteId } = memory;
  const saved = cloudProjects.find(row => row.id === remoteId);
  if (!remoteId || (saved?.embeddedProjectId && saved.embeddedProjectId !== project?.id)
    || project?.cardBinding?.cardId || cardForProject(project, memory)) return false;
  if (project?.id && pickerCards.some(card => card.projectId === project.id)) return false;
  const same = cloudProjects.filter(row => project?.id && row.embeddedProjectId === project.id);
  return !same.some(row => row.boundCardId)
    && !artworks.some(row => row.cardId && (row.projectId === remoteId || same.some(item => item.id === row.projectId)));
}

/** What a card that answered holds, in words an owner knows. Never an id. */
export function describeFoundCard(card, memory = {}, beforeReset) {
  if (card?.noProject) {
    // A fresh reset can only offer to put back the project identified over
    // this cable. A separate search for a wiped card still uses its history.
    const piece = beforeReset && !beforeReset.projectId ? null : lastPieceForCard(card.id, memory, beforeReset);
    return { empty: true, piece };
  }
  const saved = savedPiece(card?.projectId, memory);
  const name = saved?.name || named(card?.projectTitle) || named(card?.name) || named(card?.label) || named(card?.cardName);
  return { empty: false, saved: Boolean(saved?.confirmed), piece: saved ? { ...saved, name } : { name, projectId: card?.projectId || '', summary: null, item: null } };
}
