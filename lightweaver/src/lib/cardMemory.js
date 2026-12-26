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

function cloudPiece(project) {
  return {
    name: named(project.title), projectId: project.embeddedProjectId || '', summary: readProjectSummary(project.summary),
    item: { key: `online:${project.id}`, source: 'online', id: String(project.id), title: String(project.title || 'Untitled Project'), raw: project },
  };
}

function browserPiece(record) {
  let summary = null;
  try { summary = projectSummary(record.project); } catch { /* A damaged record still has its name. */ }
  return {
    name: named(record.name || record.project?.name), projectId: record.project?.id || '', summary,
    item: { key: `device:${record.id}`, source: 'device', id: String(record.id), title: String(record.name || 'Untitled Project'), raw: record },
  };
}

/** The saved piece with this project id: the account's copy first. */
export function savedPiece(projectId, { cloudProjects = [], browserRecords = [] } = {}) {
  if (!projectId) return null;
  const online = cloudProjects.find(project => project.embeddedProjectId === projectId && !project.draftOfProjectId);
  if (online) return cloudPiece(online);
  const local = browserRecords.find(record => record?.project?.id === projectId);
  return local ? browserPiece(local) : null;
}

/**
 * The piece this card last held, or null. `item` is set when Studio has a saved
 * copy that can be opened; without it only the name is known.
 */
export function lastPieceForCard(cardId, { artworks = [], cloudProjects = [], accountCards = [], browserRecords = [] } = {}) {
  if (!HARDWARE_ID.test(cardId || '')) return null;
  const artwork = artworks.find(row => row?.cardId === cardId);
  const artworkProject = artwork?.projectId && cloudProjects.find(project => project.id === artwork.projectId);
  if (artworkProject) return { ...cloudPiece(artworkProject), name: named(artwork.name) || named(artworkProject.title) };
  const row = accountCards.find(card => card?.cardId === cardId);
  const last = savedPiece(row?.projectId, { cloudProjects, browserRecords });
  if (last) return last;
  const bound = cloudProjects.find(project => project.boundCardId === cardId && !project.draftOfProjectId);
  if (bound) return cloudPiece(bound);
  const local = browserRecords.find(record => record?.project?.cardBinding?.cardId === cardId);
  if (local) return browserPiece(local);
  const name = named(artwork?.name) || named(row?.projectTitle);
  return name ? { name, projectId: row?.projectId || '', summary: null, item: null } : null;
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
    ...(remote ? artworks.filter(row => row?.projectId === remote.id).map(row => row.cardId) : []),
  ].filter(value => HARDWARE_ID.test(value || ''));
  return ids.includes(prefer) ? prefer : ids[0] || '';
}

/** What a card that answered holds, in words an owner knows. Never an id. */
export function describeFoundCard(card, memory = {}) {
  if (card?.noProject) return { empty: true, piece: lastPieceForCard(card.id, memory) };
  const saved = savedPiece(card?.projectId, memory);
  const name = saved?.name || named(card?.projectTitle) || named(card?.name) || named(card?.label) || named(card?.cardName);
  return { empty: false, saved: Boolean(saved), piece: saved ? { ...saved, name } : { name, projectId: card?.projectId || '', summary: null, item: null } };
}
