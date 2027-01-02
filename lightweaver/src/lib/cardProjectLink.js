// What the card and the open project say to each other, on connect.
// One pure function: given what the card reports, what its project store
// holds (when known), what is open in Studio and what this browser remembers
// about the card, it names the state, the one line to show, one primary action
// and at most one quiet secondary. The surfaces (Card Home row, footer chip,
// install action) only render this; none of them re-derive it.

import { isBenchProjectEvidence } from './benchConfig.js';
import { hasRealArtwork, projectCopyKind } from './projectCopyLabel.js';

export const CARD_LINK_STATES = Object.freeze([
  'new-version', 'matches', 'different-in-library', 'different-not-in-library',
  'bench-with-project', 'bench-starter', 'wiped-remembered', 'blank',
  'revision-differs', 'another-account', 'in-archive', 'removed-from-library', 'copy-pending',
]);

const FINGERPRINT = /^[a-f0-9]{16,64}$/;
const wellFormed = value => FINGERPRINT.test(String(value || '').trim().toLowerCase());
const text = value => String(value ?? '').trim();

// The card names the installed project, not which of several drawings to
// open. Access to the library and a single unambiguous record are required.
export function libraryVersionForPartial(library, cardId, project) {
  const session = library?.session;
  if (session?.status !== 'authenticated' || !['owner', 'worker'].includes(session.role)
    || session.mustChangePassword || session.projectListUnavailable || !library.librarySettled
    || library.restoringOnlineProject || library.differentDraftAccount || library.firstSave?.pending
    || !library.syncState?.online || library.syncState.conflict
    || !cardId || !project?.id || projectCopyKind(project) !== 'card-partial'
    || project.origin.cardId !== cardId || (project.cardBinding && project.cardBinding.cardId !== cardId)) return null;
  const matches = library.activeProjects?.filter(item => item.embeddedProjectId === project.id) || [];
  const record = matches[0];
  if (matches.length !== 1 || !record.id || library.activeRemoteProject?.id
    || !Number.isSafeInteger(record.revision) || record.revision < 1 || record.archived || record.draftOfProjectId
    || record.summary?.partial === true || (record.boundCardId && record.boundCardId !== cardId)
    || library.archivedProjects?.some(item => item.id === record.id)) return null;
  return record;
}

export function verifyLibraryVersion(record, remote, cardId) {
  const project = remote?.document;
  const binding = project?.cardBinding;
  if (record?.boundCardId) {
    if (record.boundCardId !== cardId || binding?.cardId !== cardId) return false;
    if (record.boundCardRevision != null && Number(binding.projectRevision ?? 0) !== record.boundCardRevision) return false;
  } else if (binding) return false;
  // Match the listed drawing, not the playback revision on the card. The
  // worker may deliberately choose an earlier version of that drawing.
  return Boolean(record && project?.id && remote.id === record.id && remote.revision === record.revision
    && remote.hash === record.hash && remote.title === record.title
    && !remote.archived && !remote.draftOfProjectId && !remote.missingRecordingNotice
    && remote.embeddedProjectId === record.embeddedProjectId && project.id === record.embeddedProjectId
    && remote.createdBy === record.createdBy && remote.boundCardId === record.boundCardId
    && remote.boundCardRevision === record.boundCardRevision
    && (!record.summary?.art || hasRealArtwork(project)) && projectCopyKind(project) !== 'card-partial');
}

function benchLine(outputs) {
  const used = Array.isArray(outputs) ? outputs.filter(output => Number(output?.pixels) > 0) : [];
  const lights = used.reduce((sum, output) => sum + Number(output.pixels), 0);
  const base = 'This card has the strip-finding setup';
  if (!lights) return base;
  const noun = lights === 1 ? '1 light' : `${lights} lights`;
  return `${base}: ${noun} on ${used.length === 1 ? 'one output' : `${used.length} outputs`}`;
}

/**
 * @param {object} input
 * @param {object} input.card        { blank, cardId?, projectId, projectName, projectFingerprint, provisionalSetup, outputs }
 * @param {object|null} input.libraryMatch  the signed-in library's record for the card's project:
 *                                   { cloudId, title, revision }, or null when there is none
 * @param {boolean} input.signedIn   whether the library can be read at all
 * @param {object|null} input.archivedMatch the same record shape, found among the archived projects
 * @param {object|null} input.openProject  { id, name, fingerprint?, starterPending?, origin? }
 *                                   origin is the open project's provenance marker; a
 *                                   card-copy origin names the card project it was copied from
 *                                   Optional version evidence from the library list metadata:
 *                                   updatedAt, cardRevision (the card revision the record last
 *                                   saw), fingerprint (well-formed, of the library copy)
 * @param {object|null} input.backup the card's layout-only offline backup, when it holds one:
 *                                   { projectId, revision, owner: { accountId, name }|null }
 * @param {boolean} input.libraryReady whether "not in the library" can be trusted: signed in
 *                                   with the library list loaded, or known to be signed out.
 *                                   False while the session or the list is still loading.
 * @param {string|null} input.role   the signed-in account's role; a customer is never offered a save
 * @param {object|null} input.account the signed-in account: { id }
 * @param {object|null} input.newVersion a version the owner sent for this card that it does not hold yet
 *                                   (lib/artworkSend.js newVersionForCard): { version, artworkName, publisher, maker, projectOpen }
 */
export function deriveCardProjectLink({ card, libraryMatch = null, archivedMatch = null, signedIn = false, libraryReady = false, role = null, openProject, backup = null, backupPending = false, account = null, newVersion = null } = {}) {
  const open = openProject && text(openProject.id) && openProject.starterPending !== true
    ? { id: text(openProject.id), name: text(openProject.name) || 'Untitled Project', fingerprint: text(openProject.fingerprint).toLowerCase(), origin: openProject.origin || null, draftMoved: openProject.draftMoved === true }
    : null;
  const cardId = text(card?.projectId);
  const cardName = text(card?.projectName) || 'another project';

  // A version the owner sent for this card comes first: it is the one thing a
  // person standing at the card can do, and it applies to a blank card, a bench
  // card and a card holding an older version alike. A customer loads it; an
  // owner or worker opens the artwork (or, with it already open, saves to card).
  const sent = Number(newVersion?.version);
  if (Number.isSafeInteger(sent) && sent >= 1) {
    const artworkName = text(newVersion.artworkName) || 'this artwork';
    if (newVersion.maker === true) {
      return {
        state: 'new-version',
        line: `Version ${sent} is ready for this card`,
        primary: newVersion.projectOpen === true
          ? { id: 'save-changes', label: 'Save to card' }
          : { id: 'open-artwork-project', label: `Open ${artworkName}` },
        secondary: null,
        version: sent,
        artworkId: newVersion.artworkId,
        artworkName,
      };
    }
    return {
      state: 'new-version',
      // The person reading this owns the piece. The sender is "the maker" on every owner screen, never a name.
      line: 'New version from the maker',
      primary: { id: 'load-artwork-version', label: `Load version ${sent}` },
      secondary: null,
      version: sent,
      artworkId: newVersion.artworkId,
      artworkName,
    };
  }

  if (card?.blank === true || (!cardId && !card?.outputs?.length)) {
    // A remembered name or address alone cannot prove a restorable project.
    return card?.blank === true ? { state: 'blank', line: 'This card is empty', primary: null, secondary: null } : null;
  }

  if (isBenchProjectEvidence(card)) {
    const line = benchLine(card.outputs);
    return open
      ? {
        state: 'bench-with-project',
        line,
        primary: { id: 'save-open', label: `Save ${open.name} to card` },
        secondary: { id: 'make-from-strips', label: 'Make a project from these strips' },
      }
      : {
        state: 'bench-starter',
        line,
        primary: { id: 'make-from-strips', label: 'Make a project from these strips' },
        secondary: null,
      };
  }

  if (open && cardId && open.id === cardId) {
    // The Studio copy can have a local rename. Only the card can say
    // which name it has received. Older cards may report just the id.
    const installedName = text(card.projectName) || open.name;
    const cardFp = text(card.projectFingerprint).toLowerCase();
    // A legacy card reports no fingerprint; id agreement is the whole claim
    // there (see the 2026-08-19 THINKING entry). Two well-formed fingerprints
    // that differ mean the open copy has moved on since the card was written.
    const editsPending = wellFormed(cardFp) && wellFormed(open.fingerprint) && cardFp !== open.fingerprint;
    // Same project, but the open copy has changes the card does not play yet
    // (a Layout arrangement, a pattern, a playlist). Saying "matches" here hid
    // exactly the edits the owner was waiting to see on the wall. Claimed only
    // on the install record's evidence (openProject.draftMoved): a fingerprint
    // difference alone cannot tell an edit from a project adopted off a card,
    // whose fingerprint Studio can never recompute.
    if (open.draftMoved) {
      return {
        state: 'matches',
        line: `${installedName} is on this card, but your latest changes are not`,
        hint: 'Save to card to play your current layout and patterns on the lights.',
        primary: { id: 'save-changes', label: 'Save changes to card' },
        secondary: null,
        editsPending,
        changesNotOnCard: true,
        ...(libraryReady && !libraryMatch && !archivedMatch && role !== 'customer' ? { notInLibrary: true } : {}),
      };
    }
    if (openProject.partial && open.origin?.cardId === card.cardId && card.cardId
      && signedIn && libraryReady && ['owner', 'worker'].includes(role) && libraryMatch?.canOpenVersion) {
      return {
        state: 'matches',
        line: 'The library version may differ. Opening it leaves the card unchanged.',
        primary: { id: 'open-library-version', label: 'Open library version' },
        secondary: null,
        editsPending,
      };
    }
    // The card and the open project agree, but the account's library has no
    // project with this id: other computers would get it without its artwork.
    // Offered, never done by itself, and only once the library is known.
    if (libraryReady && !libraryMatch && !archivedMatch && role !== 'customer') {
      return {
        state: 'matches',
        line: `${installedName} is on this card`,
        hint: openProject.partial
          ? 'This card copy is missing the original artwork. Saving it online keeps only this copy.'
          : signedIn ? 'Save it online to open it on another computer.' : 'Sign in to keep a copy online.',
        primary: signedIn
          ? { id: 'save-online', label: 'Save this project online' }
          : { id: 'sign-in-to-save', label: 'Sign in to save this project online' },
        secondary: null,
        editsPending,
        notInLibrary: true,
      };
    }
    return {
      state: 'matches',
      line: `${installedName} is on this card`,
      primary: null,
      secondary: null,
      editsPending,
    };
  }

  // The open project is this window's own copy of the card's project: its id
  // differs by design until the copy is saved to the card.
  const origin = open?.origin;
  if (open && cardId && origin?.kind === 'card-copy' && text(origin.sourceProjectId) === cardId
    && !(text(origin.cardId) && text(card?.cardId) && text(origin.cardId) !== text(card.cardId))) {
    return {
      state: 'copy-pending',
      line: `${open.name} is your copy of this card's project. Save it to the card to link them.`,
      primary: { id: 'save-open', label: `Save ${open.name} to card` },
      secondary: null,
      cardName,
    };
  }

  // The card plays a project that is not the open one (or nothing is open).
  // A pending layout read is not an empty card. Connecting to a second
  // installed piece also isn't a request to transfer the first card's copy.
  const fromCard = origin?.kind === 'card-partial' ? origin.cardId : openProject?.installedCardId;
  const anotherPiece = cardId && card?.cardId && fromCard && fromCard !== card.cardId;
  const keep = open && !backupPending && !anotherPiece
    ? { id: 'keep-and-save', label: `Keep ${open.name} and save to card` } : null;
  const hasBackup = Boolean(backup);
  const backupAction = { id: 'open-offline-backup', label: 'Open the offline copy' };

  if (libraryMatch && text(libraryMatch.title || libraryMatch.cloudId)) {
    const title = text(libraryMatch.title) || cardName;
    const difference = revisionDifference(card, libraryMatch);
    if (difference) {
      const openLibrary = { id: 'open-library-project', label: 'Open library version' };
      const { direction } = difference;
      if (direction === 'card-behind') {
        return {
          state: 'revision-differs',
          direction,
          line: `This card plays an older ${title}${difference.cardDate ? ` from ${difference.cardDate}` : ''}. Your library has newer changes.`,
          primary: { id: 'open-library-project', label: `Open ${title}` },
          secondary: { id: 'keep-card-version', label: "Keep the card's version" },
          title,
        };
      }
      if (direction === 'card-ahead') {
        return {
          state: 'revision-differs',
          direction,
          line: `This card has a newer ${title} than your library.`,
          primary: { id: 'keep-card-version', label: "Open the card's version" },
          secondary: openLibrary,
          title,
        };
      }
      return {
        state: 'revision-differs',
        direction: 'both-changed',
        line: `This card and your library have different versions of ${title}.`,
        primary: openLibrary,
        secondary: { id: 'keep-card-version', label: "Open the card's version" },
        title,
      };
    }
    return {
      state: 'different-in-library',
      line: `This card plays ${title}`,
      primary: { id: 'open-library-project', label: `Open ${title}` },
      secondary: keep,
      title,
    };
  }

  // The project is in the library's archive: restore it rather than rebuild a duplicate.
  if (signedIn && archivedMatch && text(archivedMatch.title || archivedMatch.cloudId)) {
    const title = text(archivedMatch.title) || cardName;
    return {
      state: 'in-archive',
      line: `This card plays ${title}, which is in your archive`,
      primary: { id: 'restore-archived', label: `Restore ${title}` },
      secondary: keep,
      title,
    };
  }

  // Signed in as someone other than the backup's owner: say whose it is.
  const ownerName = text(backup?.owner?.name);
  const ownerId = text(backup?.owner?.accountId);
  const accountId = text(account?.id);
  // The session may only know a username; compare the identifiers both sides have.
  const ownerUser = text(backup?.owner?.username).toLowerCase();
  const accountUser = text(account?.username).toLowerCase();
  const otherOwner = (ownerId && accountId && ownerId !== accountId)
    || (!(ownerId && accountId) && ownerUser && accountUser && ownerUser !== accountUser);
  const ownerIsMe = (ownerId && accountId && ownerId === accountId)
    || (!(ownerId && accountId) && ownerUser && accountUser && ownerUser === accountUser);
  const takeCopy = { id: 'take-a-copy', label: 'Make my own copy' };
  if (signedIn && ownerName && otherOwner) {
    return {
      state: 'another-account',
      line: `This card plays ${cardName} from ${ownerName}'s library. A copy here is yours, and theirs stays as it is.`,
      primary: takeCopy,
      secondary: keep,
      cardName,
      ownerName,
    };
  }
  // Signed in as the owner of the card's copy, yet the project is gone from the library.
  if (signedIn && hasBackup && ownerIsMe) {
    return {
      state: 'removed-from-library',
      line: hasRealArtwork(backup.project)
        ? `${cardName} was removed from your library. The card still has its artwork, strips and wiring.`
        : `${cardName} was removed from your library. The card still has its strips and wiring, without the artwork.`,
      primary: { id: 'open-offline-backup', label: "Open the card's copy" },
      secondary: keep,
      cardName,
    };
  }
  if (!signedIn) {
    return {
      state: 'different-not-in-library',
      line: `This card plays ${cardName}, which isn't in your library`,
      primary: hasBackup ? backupAction : { id: 'sign-in', label: 'Sign in' },
      secondary: hasBackup ? { id: 'sign-in', label: 'Sign in' } : keep,
      cardName,
    };
  }
  return {
    state: 'different-not-in-library',
    line: `This card plays ${cardName}, which isn't in your library`,
    primary: takeCopy,
    secondary: keep,
    cardName,
  };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function whenLabel(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return '';
  const date = new Date(n);
  return `${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}`;
}

// Whether the library's record and the card's copy of the same project are
// different versions, from the evidence the list metadata carries. Returns null
// when there is no evidence of a difference (never guesses from silence).
function revisionDifference(card, libraryMatch) {
  const cardFp = text(card?.projectFingerprint).toLowerCase();
  const libFp = text(libraryMatch?.fingerprint).toLowerCase();
  const cardRev = Number(card?.projectRevision);
  const libRev = Number(libraryMatch?.cardRevision);
  const revisionKnown = Number.isFinite(cardRev) && cardRev > 0 && Number.isFinite(libRev) && libRev > 0;
  const fingerprintDiffers = wellFormed(cardFp) && wellFormed(libFp) && cardFp !== libFp;
  const revisionDiffers = revisionKnown && cardRev !== libRev;
  if (!fingerprintDiffers && !revisionDiffers) return null;
  const cardSaved = Number(card?.savedAt);
  const libSaved = Number(libraryMatch?.updatedAt);
  let direction = 'both-changed';
  if (revisionDiffers) direction = libRev > cardRev ? 'card-behind' : 'card-ahead';
  else if (Number.isFinite(cardSaved) && cardSaved > 0 && Number.isFinite(libSaved) && libSaved > 0 && cardSaved !== libSaved) {
    direction = libSaved > cardSaved ? 'card-behind' : 'card-ahead';
  }
  return { direction, cardDate: whenLabel(card?.savedAt) };
}
