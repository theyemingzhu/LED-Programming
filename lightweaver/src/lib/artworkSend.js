// Sending a version of an artwork, and loading it near the card.
// Pure rules only. The hook in state/useArtworkSend.js and the Card Home row
// ask these questions and do the work; nothing here touches the network.
// Contract: docs/remote-artworks.md, section 5.

import { accountCardAddress } from './accountCardRecord.js';
import { pieceHostFields } from '../client/pieceHost.js';

export const ARTWORK_READONLY_KIND = 'artwork-readonly';
export const LOAD_VERSION_ROUTE = '#screen=card&section=setup&task=install-project&next=patterns&replace=project';

const FIRMWARE_VERSION = /^[A-Za-z\d][A-Za-z\d._+-]{0,31}$/;

const text = value => String(value ?? '').trim();
const revisionOf = value => (Number.isSafeInteger(value) && value >= 1 ? value : null);

function isMaker(role) {
  return role === 'owner' || role === 'worker';
}

// The marker a project carries while a customer holds it as an artwork's
// version. It lives in the project's own origin, so it survives a reload and
// disappears the moment any other project replaces this one.
export function readOnlyArtworkOrigin(artwork, revision, now = Date.now()) {
  return {
    kind: ARTWORK_READONLY_KIND,
    cardId: text(artwork?.cardId),
    at: Number.isFinite(now) ? now : 0,
    artworkId: text(artwork?.id),
    revision: revisionOf(revision) || 0,
  };
}

// { artworkId, revision } while the open project is a read-only artwork
// project, else null. An owner or worker is never restricted: a project file
// that carries the marker must not lock the people who run the account.
export function readOnlyArtworkFrom(origin, role = null) {
  if (origin?.kind !== ARTWORK_READONLY_KIND) return null;
  if (isMaker(role)) return null;
  const artworkId = text(origin.artworkId);
  if (!artworkId) return null;
  return { artworkId, revision: revisionOf(origin.revision) };
}

// A second Open of the same published version still replaces the document.
// Only the requested generation may start an install. During a pending render
// the live marker and the card selection must continue to match the request.
export function publishedLoadState(load, { lifecycle, role, origin, current }) {
  if (!current || !load?.marker || !lifecycle) return 'changed';
  if (lifecycle.generation < load.marker.generation) return 'waiting';
  const shown = readOnlyArtworkFrom(origin, role);
  if (lifecycle.generation !== load.marker.generation || lifecycle.editedRevision !== load.marker.revision
    || !shown || shown.artworkId !== load.artworkId || shown.revision !== load.version
    || origin.cardId !== load.cardId) return 'changed';
  return 'ready';
}

// Screens a read-only artwork project can reach. The card screen holds the
// looks, brightness, play and pause, and Save to card.
export const READ_ONLY_SCREEN_KEYS = Object.freeze(['card']);

export function reachableScreenKeys(screenKeys, readOnly) {
  return readOnly ? screenKeys.filter(key => READ_ONLY_SCREEN_KEYS.includes(key)) : screenKeys;
}

// The library version a maker could send: the project's latest revision, when
// it is newer than what was sent (or nothing was sent). Null when there is
// nothing new to send.
export function sendableVersion(artwork) {
  const latest = revisionOf(artwork?.latestRevision);
  if (latest === null) return null;
  const published = revisionOf(artwork?.publishedRevision);
  return published === null || latest > published ? latest : null;
}

// The Artworks list action for a maker whose artwork is not on the connected card.
export function sendActionFor(artwork, { role, connectedCardId = '', projectTitle = '' } = {}) {
  if (!isMaker(role)) return null;
  if (connectedCardId && text(artwork?.cardId) === text(connectedCardId)) return null;
  const version = sendableVersion(artwork);
  const title = text(projectTitle) || text(artwork?.projectTitle);
  const project = title && title !== text(artwork?.name) ? ` ${title}` : '';
  return version === null ? null : { version, label: `Send${project} version ${version} online` };
}

// What to do after a card save has been confirmed and read back.
//   { kind: 'none' }
//   { kind: 'send', setCardId }          make the library hold the written content,
//                                         send that version, then report it installed
//   { kind: 'report', revision }          a customer loaded the version: report it installed
// Nothing here can make the card save fail; the caller shows one quiet sentence.
export function planArtworkSend({ artwork, openRemoteProjectId = '', writtenCardId = '', role = null, canManage = role === 'owner', readOnly = null } = {}) {
  if (!artwork || !text(writtenCardId)) return { kind: 'none' };
  if (readOnly) {
    const revision = revisionOf(readOnly.revision);
    if (readOnly.artworkId !== artwork.id || revision === null || text(artwork.cardId) !== text(writtenCardId)) {
      return { kind: 'none' };
    }
    return { kind: 'report', revision };
  }
  if (!isMaker(role)) return { kind: 'none' };
  if (!text(openRemoteProjectId) || text(openRemoteProjectId) !== text(artwork.projectId)) return { kind: 'none' };
  if (text(artwork.cardId) === text(writtenCardId)) return { kind: 'send', setCardId: false };
  // A manager can attach an unassigned artwork to the card it was just saved to.
  if (!text(artwork.cardId) && canManage) return { kind: 'send', setCardId: true };
  return { kind: 'none' };
}

// The body of POST /artworks/:id/report. Only fields the server accepts.
// `link` is the card link Studio holds: where the card was reached on its own
// network is added only when that is a .local name or a private address.
export function artworkReportBody({ installedRevision, readiness, link = null } = {}) {
  const body = {};
  const revision = revisionOf(installedRevision);
  if (revision !== null) body.installedRevision = revision;
  const firmware = text(readiness?.firmwareVersion);
  if (FIRMWARE_VERSION.test(firmware)) body.firmwareVersion = firmware;
  const build = Number(readiness?.buildNumber);
  if (Number.isSafeInteger(build) && build >= 1) body.buildNumber = build;
  if (link) {
    const named = pieceHostFields(link.card?.hostname).hostname;
    if (named) body.hostname = named;
    const address = pieceHostFields(accountCardAddress(link)).address;
    if (address) body.address = address;
  }
  return body;
}

// Shared plans and old copied assignments look identical in the library.
// A second installation is only proven by what the chosen card reports.
// Replacing a lost card on a single row remains a normal first install.
export function sharedArtworkMismatch(artworks, artwork, documentId, installedId) {
  if (!artwork?.cardId || !artwork.projectId || (documentId && installedId === documentId)) return false;
  return Boolean(artworks?.some(other => other.id !== artwork.id && other.projectId === artwork.projectId
    && other.cardId && other.cardId !== artwork.cardId));
}

// A newer version waiting for the connected card, or null.
// Visible artworks only (the list already holds nothing else). A version is
// ready when one was sent and the card has not been reported as holding it.
export function newVersionForCard(artworks, cardId, { role = null, openProjectId = '', openDocumentId = '', installedId = '' } = {}) {
  const card = text(cardId);
  if (!card || !Array.isArray(artworks)) return null;
  const found = artworks.find(artwork => {
    if (text(artwork?.cardId) !== card) return false;
    const published = revisionOf(artwork.publishedRevision);
    if (published === null) return false;
    const installed = revisionOf(artwork.installedRevision);
    return installed === null || published > installed;
  });
  if (!found) return null;
  const maker = isMaker(role);
  return {
    artworkId: found.id,
    artworkName: text(found.name) || 'this artwork',
    projectId: found.projectId,
    version: found.publishedRevision,
    // A maker who already has the artwork's project open only needs Save to card.
    projectOpen: maker && text(openProjectId) !== '' && text(openProjectId) === text(found.projectId)
      && !sharedArtworkMismatch(artworks, found, openDocumentId, installedId),
    maker,
    // A customer never receives who sent a version; the line says "the owner".
    publisher: text(found.publishedByName) || 'the owner',
  };
}

// The one short sentence under a successful card save when the version could
// not be recorded online. The save itself is not touched.
export const ARTWORK_NOT_RECORDED = 'The card has this version, but it could not be recorded online yet.';
export const ARTWORK_CHANGED_SINCE = 'The project changed after it was saved to the card, so this version was not recorded. Save to card again to record it.';
export const NOTHING_SENT_SENTENCE = 'Nothing has been sent to this artwork yet.';

export function nothingSentError(error) {
  return error?.code === 'nothing_published';
}
