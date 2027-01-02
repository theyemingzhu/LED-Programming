import { isStudioInvitationRoute, withoutHome } from '../lib/homeRoute.js';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

import { createCloudLibraryClient, CloudLibraryError } from '../lib/cloudLibraryClient.js';
import { readWallProject } from '../lib/wallProject.js';
import { announceAccountChange, BEFORE_ACCOUNT_CHANGE, watchAccountChanges } from '../lib/studioAccountEvents.js';
import { canonicalLibraryBackupFileName, isLibraryBackup } from '../lib/libraryBackup.js';
import { isFullBackup, noteFullBackup, readFullBackup, restoreFullBackup } from '../lib/fullBackup.js';
import { downloadJsonFile, downloadTextFile } from '../lib/downloadFile.js';
import { canonicalProjectFileName } from '../lib/projectFiles.js';
import { createProjectId, migrateProject, PROJECT_VERSION } from '../lib/projectModel.js';
import { DEFAULT_PLAYLIST_DWELL_SECONDS, derivePlaylistLookIds } from '../lib/cardPlaylist.js';
import { normalizeWiring } from '../lib/wiringModel.js';
import { makePortableProject } from '../lib/projectTransfer.js';
import { ARTWORK_READONLY_KIND, readOnlyArtworkOrigin } from '../lib/artworkSend.js';
import { restoreOnlineProjectMedia } from '../lib/onlineProjectMedia.js';
import { importOnlineProjects } from '../lib/onlineProjectImport.js';
import { beginStudioGoogleSignIn, readStudioPasswordlessMethods, studioGoogleSignInOutcome, studioGoogleSignInReturnHash } from '../lib/studioPasswordlessClient.js';
import { cardProjectId, matchesCardProjectEvidence } from '../lib/cardProjectResolver.js';
import { projectSummary, savedTwinCounts, withSavedTwinCounts } from '../lib/projectSummary.js';
import { projectCopyKind } from '../lib/projectCopyLabel.js';
import { needsCardBindingSave, verifyEmptyCardProject } from '../lib/emptyCardProject.js';
import {
  PROJECT_LIBRARY_BACKUP_STORAGE_KEY,
  PROJECT_LIBRARY_CHANGED_EVENT,
  PROJECT_LIBRARY_LIMIT,
  PROJECT_LIBRARY_SAVE_LOCK,
  PROJECT_LIBRARY_STORAGE_KEY,
  createProjectLibraryRecord,
  createRecentProjectReader,
  isProjectLibrarySaveBlocked,
  listProjectLibraryRecords,
  readProjectLibraryRecordSnapshot,
  sameProjectLibraryRecordSnapshot,
  saveProjectLibraryRecord,
  hasOnlineCardHandoffDraft,
} from '../lib/projectStorage.js';
import {
  WORKSPACE_ASSETS_EVENT,
  WORKSPACE_ASSETS_VERSION,
  readWorkspaceAssets,
  writeWorkspaceAssets,
} from '../lib/workspaceAssets.js';
import { useProject } from './ProjectContext.jsx';
import { useAccountCards } from './useAccountCards.js';
import { useArtworks } from './useArtworks.js';

const ACTIVE_REMOTE_KEY = 'lw_cloud_active_project_v1';
const HANDOFF_REMOTE_KEY = 'lw_online_card_handoff_association_v1';

function activeAssociationStorage() {
  return hasOnlineCardHandoffDraft()
    ? [sessionStorage, HANDOFF_REMOTE_KEY]
    : [localStorage, ACTIVE_REMOTE_KEY];
}
const RETURN_REFRESH_MS = 15000;
const SYNCED_DIGEST_LIMIT = 4;
const BROWSER_CLAIMS_KEY = 'lw_cloud_claimed_browser_projects_v1';
const WORKSPACE_ASSET_HEADS_KEY = 'lw_cloud_workspace_asset_heads_v1';
const UNSENT_ASSETS_PREFIX = 'lw_cloud_unsent_workspace_v1:';
const CLOUD_SAVE_DEBOUNCE_MS = 900;
// A signed-in owner's work saves online without asking. The short wait lets a
// just-opened or just-restored project settle before it gets its own copy.
const CLOUD_AUTO_CREATE_DELAY_MS = 1500;
const CLOUD_RETRY_MS = 2500;
const WORKSPACE_ASSET_DEBOUNCE_MS = 220;
const WORKSPACE_ASSET_KINDS = ['custom-patterns', 'pattern-lab-drafts'];

const CloudLibraryContext = createContext(null);

function canUseWorkspaceAssets(session) {
  return session?.status === 'authenticated'
    && !session.mustChangePassword
    && (session.role === 'owner' || session.role === 'worker');
}

function authenticatedPrincipal(session) {
  return `${session?.username || session?.email || ''}:${session?.role || ''}:${session?.mustChangePassword ? 'forced' : 'ready'}`;
}

function listsArtwork(lists, projectId) {
  return Boolean(projectId && [...lists.active, ...lists.archived].some(project => project.embeddedProjectId === projectId));
}

function readActiveRemoteAssociation() {
  try {
    const [storage, key] = activeAssociationStorage();
    const raw = storage.getItem(key);
    if (!raw) return null;
    try {
      const value = JSON.parse(raw);
      if (value && typeof value.id === 'string' && (value.id || (value.draftOnly && value.projectId && value.principal))) {
        return {
          id: value.id,
          signedOut: value.signedOut === true,
          principal: typeof value.principal === 'string' ? value.principal : '',
          projectId: typeof value.projectId === 'string' ? value.projectId : '',
          pendingRequestId: !value.id && typeof value.pendingRequestId === 'string' && /^[a-zA-Z0-9_-]{8,128}$/.test(value.pendingRequestId)
            ? value.pendingRequestId : '',
          revision: Number.isInteger(value.revision) && value.revision >= 1 ? value.revision : null,
          syncedRevision: Number.isSafeInteger(value.syncedRevision) && value.syncedRevision > 0 ? value.syncedRevision : null,
          syncedDigests: Array.isArray(value.syncedDigests)
            ? value.syncedDigests.filter(item => typeof item === 'string').slice(-SYNCED_DIGEST_LIMIT)
            : [],
        };
      }
    } catch {
      // Migrate the original ID-only association below.
    }
    return { id: String(raw), revision: null, syncedDigests: [] };
  } catch {
    return null;
  }
}

// The server rejects a reused create key. Retain it with this one local
// draft until an acknowledged link replaces it, including across a reload.
const UNASSIGNED_DRAFT = 'unassigned';

function rememberDraftAccount(projectId, principal, pendingRequestId = '') {
  if (!projectId || !principal || hasOnlineCardHandoffDraft()) return;
  const stored = readActiveRemoteAssociation();
  if (stored?.id || (stored?.projectId === projectId
    && ((stored.principal !== principal && !(pendingRequestId && stored.principal === UNASSIGNED_DRAFT))
      || (!pendingRequestId && stored.pendingRequestId)))) return;
  try {
    localStorage.setItem(ACTIVE_REMOTE_KEY, JSON.stringify({ projectId, principal, id: '', draftOnly: true, pendingRequestId }));
  } catch { /* The in-memory guard still protects this tab. */ }
}

// The digests are of documents this browser saw saved online for this
// project, newest last. syncedRevision identifies a confirmed baseline for
// resuming an edit when only this browser changed. Older associations could
// store a conflicting remote in the digest list, so a digest alone cannot
// authorize an upload. A few are kept, because the recovery
// copy is written half a second after the screen changes and a reload can
// land in between.
function writeActiveRemoteAssociation(project, syncedDocument = project?.document, session) {
  try {
    const [storage, key] = activeAssociationStorage();
    if (project?.id && Number.isInteger(project.revision)) {
      const tabOnly = key === HANDOFF_REMOTE_KEY;
      const principal = session?.status === 'authenticated' ? authenticatedPrincipal(session) : '';
      const previous = readActiveRemoteAssociation();
      const knownProjectId = previous?.id === project.id && previous.principal === principal ? previous.projectId : '';
      const projectId = syncedDocument?.id || project.document?.id || project.embeddedProjectId || knownProjectId;
      if (tabOnly && (!principal || !projectId)) {
        storage.removeItem(key);
        return;
      }
      const sameScope = previous?.id === project.id
        && previous.principal === principal && previous.projectId === projectId;
      const known = sameScope ? previous.syncedDigests : [];
      const digest = syncedDocument ? documentDigest(syncedDocument) : null;
      const syncedDigests = digest
        ? [...known.filter(item => item !== digest), digest].slice(-SYNCED_DIGEST_LIMIT)
        : known;
      storage.setItem(key, JSON.stringify({
        id: project.id,
        revision: project.revision,
        projectId, principal,
        ...(digest ? { syncedRevision: project.revision } : {}),
        ...(syncedDigests.length ? { syncedDigests } : {}),
      }));
    }
    else storage.removeItem(key);
  } catch {
    // Cloud association still works for this tab when storage is unavailable.
  }
}

// Workers may share a library. Listing the same artwork does not authorize
// attaching this browser's draft to another worker's session.
function keepActiveRemoteAssociationSignedOut(projectId, remoteId, principal) {
  try {
    const previous = readActiveRemoteAssociation();
    const [storage, key] = activeAssociationStorage();
    if (!remoteId && key === ACTIVE_REMOTE_KEY && previous?.principal && previous.projectId === projectId) return;
    if (!previous?.id || previous.id !== remoteId || !projectId
      || (key === HANDOFF_REMOTE_KEY && (
        !principal || previous.principal !== principal || previous.projectId !== projectId
      ))) {
      storage.removeItem(key);
      return;
    }
    storage.setItem(key, JSON.stringify({
      id: previous.id,
      ...(previous.revision ? { revision: previous.revision } : {}),
      ...(previous.syncedDigests.length ? { syncedDigests: previous.syncedDigests } : {}),
      signedOut: true,
      projectId,
      ...(principal ? { principal } : {}),
    }));
  } catch {
    // Without storage the owner reopens the project from the library instead.
  }
}

export function signedOutOnlineCopyFor(projectId) {
  const association = readActiveRemoteAssociation();
  return Boolean(projectId && association?.signedOut && association.projectId === projectId);
}

// Offer an ordinary Open only for the exact saved version this draft came
// from. A matching title or embedded layout alone can name several copies.
// The current account's own list determines which records are available.
export function sharedProjectForDraft(library, project) {
  if (!library.differentDraftAccount || !library.librarySettled || !library.syncState.online
    || library.session.projectListUnavailable || library.session.role === 'customer'
    || library.restoringOnlineProject || hasOnlineCardHandoffDraft()) return null;
  const link = readActiveRemoteAssociation();
  if (!link?.id || !link.revision || !link.principal || link.principal === authenticatedPrincipal(library.session)
    || !project?.id || link.projectId !== project.id) return null;
  const remote = library.activeProjects.find(item => item.id === link.id && item.embeddedProjectId === project.id
    && !item.archived && item.revision === link.revision);
  return remote && link.syncedDigests.at(-1) === documentDigest(project) ? remote : null;
}

function readClaimedBrowserProjectIds() {
  try {
    const value = JSON.parse(localStorage.getItem(BROWSER_CLAIMS_KEY) || '[]');
    return new Set(Array.isArray(value) ? value.filter(id => typeof id === 'string' && id) : []);
  } catch {
    return new Set();
  }
}

function writeClaimedBrowserProjectIds(ids) {
  try {
    localStorage.setItem(BROWSER_CLAIMS_KEY, JSON.stringify([...ids]));
  } catch {
    // Claim still succeeds online; the offer may reappear in this browser.
  }
}

function markerKey(marker) {
  return `${marker.generation}:${marker.revision}`;
}

function validProjectMarker(marker) {
  return Boolean(marker
    && Number.isInteger(marker.generation)
    && marker.generation >= 0
    && Number.isInteger(marker.revision)
    && marker.revision >= 0);
}

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

// The same project id can describe reconstructions from different cards.
// A partial cannot resume an upload to a different source or a full drawing.
function compatibleRecoverySource(local, remote) {
  if (projectCopyKind(local) !== 'card-partial') return true;
  const source = local.origin;
  return projectCopyKind(remote) === 'card-partial' && source.kind === remote.origin.kind
    && Boolean(source.cardId) && source.cardId === remote.origin.cardId
    && source.sourceProjectId === remote.origin.sourceProjectId;
}

// Opening an older v3 drawing fills in empty layout collections, wiring
// defaults and a playlist's missing dwell and derived dial cycle. Reproduce
// only those additions on the original online document. Migrating both sides
// could silently drop fields, hide a local edit or change the stored digest.
function matchesOpenedDefaults(remote, recoveryJson) {
  const wiring = remote?.layout?.wiring;
  if (remote?.version !== PROJECT_VERSION || !wiring || typeof wiring !== 'object' || Array.isArray(wiring)) return false;
  const layout = { projectWarnings: [], sectionFamilies: [], stripDensities: {}, stripCountOverrides: {}, ...remote.layout };
  const { controllerAnchor, migrationWarnings } = normalizeWiring();
  layout.wiring = { controllerAnchor, migrationWarnings, ...wiring };
  const opened = { ...remote, layout };
  const controller = remote.devices?.standaloneController;
  const encoder = controller?.controls?.encoder;
  if (Array.isArray(controller?.playlist) && controller.playlist.length
    && controller.playlist.every(item => item?.type === 'pattern' && typeof item.id === 'string' && item.id)) {
    const playlist = controller.playlist.map(item => ({ dwellSeconds: DEFAULT_PLAYLIST_DWELL_SECONDS, ...item }));
    const controls = controller.controls;
    const next = { ...controller, playlist };
    if (Array.isArray(encoder?.patternCycleIds) && !encoder.patternCycleIds.length) {
      next.controls = { ...controls, encoder: { ...encoder, patternCycleIds: derivePlaylistLookIds(playlist) } };
    }
    opened.devices = { ...remote.devices, standaloneController: next };
  }
  return canonicalJson(opened) === recoveryJson;
}

// Not a security hash: a 53-bit fingerprint that says whether two documents
// are the same, cheap enough to keep in localStorage.
function documentDigest(document) {
  const text = canonicalJson(document);
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${text.length.toString(36)}-${(4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)}`;
}

function workspaceAssetValue(snapshot, kind) {
  if (kind === 'custom-patterns') {
    return {
      version: WORKSPACE_ASSETS_VERSION,
      customPatterns: snapshot.customPatterns,
      customPatternRevisions: snapshot.customPatternRevisions,
    };
  }
  return {
    version: WORKSPACE_ASSETS_VERSION,
    patternLabDrafts: snapshot.patternLabDrafts,
  };
}

function emptyWorkspaceAssetValue(kind) {
  return kind === 'custom-patterns'
    ? { version: WORKSPACE_ASSETS_VERSION, customPatterns: [], customPatternRevisions: {} }
    : { version: WORKSPACE_ASSETS_VERSION, patternLabDrafts: [] };
}

function defaultWorkspaceAssetHeads() {
  return Object.fromEntries(WORKSPACE_ASSET_KINDS.map(kind => [kind, {
    revision: 0,
    valueHash: canonicalJson(emptyWorkspaceAssetValue(kind)),
  }]));
}

function validWorkspaceAssetHead(head) {
  return Number.isInteger(head?.revision) && head.revision >= 0 && typeof head.valueHash === 'string';
}

function readWorkspaceAssetHeads() {
  try {
    const value = JSON.parse(localStorage.getItem(WORKSPACE_ASSET_HEADS_KEY) || 'null');
    const defaults = defaultWorkspaceAssetHeads();
    if (!value || typeof value !== 'object' || Array.isArray(value)) return defaults;
    if (typeof value.account === 'string') defaults.account = value.account;
    for (const kind of WORKSPACE_ASSET_KINDS) {
      const head = value[kind];
      if (validWorkspaceAssetHead(head)) {
        defaults[kind] = { revision: head.revision, valueHash: head.valueHash };
      }
    }
    return defaults;
  } catch {
    return defaultWorkspaceAssetHeads();
  }
}

function writeWorkspaceAssetHeads(heads) {
  try {
    localStorage.setItem(WORKSPACE_ASSET_HEADS_KEY, JSON.stringify(heads));
  } catch {
    // The in-memory heads still keep this tab synchronized.
  }
}

function applyWorkspaceAssetValue(snapshot, kind, value) {
  if (kind === 'custom-patterns') {
    return {
      ...snapshot,
      customPatterns: value.customPatterns,
      customPatternRevisions: value.customPatternRevisions,
    };
  }
  return { ...snapshot, patternLabDrafts: value.patternLabDrafts };
}

// The online library is shared. Keep only unsent edits with the worker
// who made them, including the revision each edit started from. This lets
// the ordinary conflict check run when that worker comes back.
function changeWorkspaceAccount(account, heads, snapshot) {
  if (!account || account === heads.account) return heads;
  const nextHeads = { ...heads, account };
  const outgoing = {};
  const incoming = JSON.parse(localStorage.getItem(UNSENT_ASSETS_PREFIX + account) || '{}');
  let nextSnapshot = snapshot;
  for (const kind of WORKSPACE_ASSET_KINDS) {
    const value = workspaceAssetValue(snapshot, kind);
    const head = heads[kind];
    if (heads.account && canonicalJson(value) !== head.valueHash) {
      outgoing[kind] = { value, head };
      // valueHash holds the complete canonical JSON of the shared version.
      nextSnapshot = applyWorkspaceAssetValue(nextSnapshot, kind, JSON.parse(head.valueHash));
    }
    if (incoming[kind]) {
      if (!validWorkspaceAssetHead(incoming[kind].head)) throw new Error('The local pattern history could not be read.');
      nextHeads[kind] = incoming[kind].head;
      nextSnapshot = applyWorkspaceAssetValue(nextSnapshot, kind, incoming[kind].value);
    }
  }
  // If storage is full, stop before replacing anything or enabling writes.
  const outgoingKey = Object.keys(outgoing).length ? UNSENT_ASSETS_PREFIX + heads.account : null;
  if (outgoingKey) localStorage.setItem(outgoingKey, JSON.stringify(outgoing));
  try {
    localStorage.setItem(WORKSPACE_ASSET_HEADS_KEY, JSON.stringify(nextHeads));
    if (nextSnapshot !== snapshot) writeWorkspaceAssets(nextSnapshot, undefined, { dispatch: false });
  } catch (error) {
    // Snapshot replacement is atomic. The outgoing edits are still active,
    // so a second copy here would restore obsolete work on a later switch.
    if (outgoingKey) localStorage.removeItem(outgoingKey);
    writeWorkspaceAssetHeads(heads);
    throw error;
  }
  if (Object.keys(incoming).length) localStorage.removeItem(UNSENT_ASSETS_PREFIX + account);
  return nextHeads;
}

function uniqueCollisionId(id, used) {
  const base = `${id}_local_copy`;
  let next = base;
  let suffix = 2;
  while (used.has(next)) {
    next = `${base}_${suffix}`;
    suffix += 1;
  }
  used.add(next);
  return next;
}

function localCopyName(name, used = new Set()) {
  const base = String(name || 'Untitled').replace(/ \(local copy(?: \d+)?\)$/, '');
  let next = `${base} (local copy)`;
  let suffix = 2;
  while (used.has(next)) {
    next = `${base} (local copy ${suffix})`;
    suffix += 1;
  }
  used.add(next);
  return next;
}

function mergeWorkspaceAssetConflict(kind, remoteValue, localValue) {
  if (kind === 'pattern-lab-drafts') {
    const remoteDrafts = Array.isArray(remoteValue.patternLabDrafts) ? remoteValue.patternLabDrafts : [];
    const localDrafts = Array.isArray(localValue.patternLabDrafts) ? localValue.patternLabDrafts : [];
    const used = new Set([...remoteDrafts, ...localDrafts].map(draft => draft.id));
    const usedNames = new Set([...remoteDrafts, ...localDrafts].map(draft => draft.name));
    const remoteById = new Map(remoteDrafts.map(draft => [draft.id, draft]));
    const additions = [];
    for (const draft of localDrafts) {
      const remote = remoteById.get(draft.id);
      if (!remote) {
        used.add(draft.id);
        additions.push(draft);
      } else if (canonicalJson(remote) !== canonicalJson(draft)) {
        additions.push({
          ...draft,
          id: uniqueCollisionId(draft.id, used),
          name: localCopyName(draft.name, usedNames),
        });
      }
    }
    return {
      version: WORKSPACE_ASSETS_VERSION,
      patternLabDrafts: [...remoteDrafts, ...additions],
    };
  }

  const remotePatterns = Array.isArray(remoteValue.customPatterns) ? remoteValue.customPatterns : [];
  const localPatterns = Array.isArray(localValue.customPatterns) ? localValue.customPatterns : [];
  const remoteRevisions = remoteValue.customPatternRevisions || {};
  const localRevisions = localValue.customPatternRevisions || {};
  const remoteOwnedIds = new Set([
    ...remotePatterns.map(pattern => pattern.id),
    ...Object.keys(remoteRevisions),
  ]);
  const used = new Set([...remoteOwnedIds, ...localPatterns.map(pattern => pattern.id)]);
  const usedNames = new Set([...remotePatterns, ...localPatterns].map(pattern => pattern.name));
  const remoteById = new Map(remotePatterns.map(pattern => [pattern.id, pattern]));
  const patterns = [...remotePatterns];
  const revisions = structuredClone(remoteRevisions);
  for (const pattern of localPatterns) {
    const remote = remoteById.get(pattern.id);
    if (!remoteOwnedIds.has(pattern.id)) {
      used.add(pattern.id);
      patterns.push(pattern);
      if (Array.isArray(localRevisions[pattern.id])) revisions[pattern.id] = localRevisions[pattern.id];
      continue;
    }
    const revisionsDiffer = canonicalJson(remoteRevisions[pattern.id] || [])
      !== canonicalJson(localRevisions[pattern.id] || []);
    if (remote && canonicalJson(remote) === canonicalJson(pattern) && !revisionsDiffer) continue;
    const copyId = uniqueCollisionId(pattern.id, used);
    const copyName = localCopyName(pattern.name, usedNames);
    patterns.push({ ...pattern, id: copyId, name: copyName });
    revisions[copyId] = (Array.isArray(localRevisions[pattern.id]) ? localRevisions[pattern.id] : [])
      .map(revision => ({ ...revision, id: copyId, name: copyName }));
  }
  return {
    version: WORKSPACE_ASSETS_VERSION,
    customPatterns: patterns,
    customPatternRevisions: revisions,
  };
}

function projectMarker(lifecycle) {
  return {
    generation: lifecycle.generation,
    revision: lifecycle.editedRevision,
  };
}

function markerIsNewer(marker, acknowledgedMarker) {
  if (!acknowledgedMarker) return true;
  return marker.generation > acknowledgedMarker.generation
    || (marker.generation === acknowledgedMarker.generation && marker.revision > acknowledgedMarker.revision);
}

function syncLabel(status) {
  if (status === 'saved') return 'Saved online';
  if (status === 'saving') return 'Saving online';
  if (status === 'conflict') return 'Online conflict';
  if (status === 'waiting' || status === 'pending') return 'Waiting to save online';
  if (status === 'error') return 'Online save needs attention';
  return 'Not saved online';
}

function normalizeError(error) {
  if (error instanceof CloudLibraryError) return error;
  return new CloudLibraryError('unexpected_error', error?.message || 'The online project library could not complete that action.');
}

function mutationRequestId() {
  if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID();
  return `lw-cloud-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function isTransientError(error) {
  return error?.state === 'offline' || (Number.isInteger(error?.status) && error.status >= 500);
}

function isAuthenticationError(error) {
  return error?.code !== 'access_required'
    && (error?.status === 401 || error?.status === 403 || error?.state === 'sign-in' || error?.state === 'permission');
}

function libraryReadUnavailable(error) {
  if (isAuthenticationError(error) || error.code === 'access_required' || error.code === 'account_changed') return false;
  return isTransientError(error) || [408, 429].includes(error.status)
    || (error.code === 'invalid_response' && error.status >= 200 && error.status < 300);
}

// The active and archived lists load in parallel. A temporary outage on
// one must never mask a denial on the other. Reject denials immediately,
// even when the other request is still waiting for its deadline.
async function readProjectLists(client) {
  async function read(state) {
    try {
      return { projects: await client.listProjects({ state }) };
    } catch (cause) {
      const error = normalizeError(cause);
      if (!libraryReadUnavailable(error)) throw error;
      return { error };
    }
  }
  const [active, archived] = await Promise.all([read('active'), read('archived')]);
  if (active.error || archived.error) throw active.error || archived.error;
  return [active.projects, archived.projects];
}

export function CloudLibraryProvider({ children, client: suppliedClient }) {
  const sessionRef = useRef(null);
  const mismatchRef = useRef(null);
  const authEpochRef = useRef(0);
  const client = useMemo(() => suppliedClient || createCloudLibraryClient({
    currentUsername: () => sessionRef.current?.username,
    currentAuthEpoch: () => authEpochRef.current,
    onAccountChanged: name => mismatchRef.current?.(name),
  }), [suppliedClient]);
  const {
    projectLifecycle,
    readProjectLifecycle,
    isProjectLifecycleMarkerCurrent,
    projectName,
    setProjectName,
    serializeProject,
    replaceProject,
    requestReplacementConfirmation,
    markProjectPersisted,
    flushProjectAutosave,
    saveBeforeStudioReload,
    origin: openOrigin,
  } = useProject();
  const openOriginRef = useRef(openOrigin);
  openOriginRef.current = openOrigin;

  const [session, setSession] = useState({ status: 'loading', username: '', displayName: '', role: null, error: null });
  const {
    cards: accountCardList,
    cardsLoaded,
    saveCard: saveAccountCard,
    forgetCard: forgetAccountCard,
    renameCard: renameAccountCard,
  } = useAccountCards({ client, session });
  const [projectsByState, setProjectsByState] = useState({ active: [], archived: [] });
  // Display only. A list refresh carries metadata, not the saved drawing.
  const [loadedTwinCounts, setLoadedTwinCounts] = useState(() => new Map());
  const listedProjects = useMemo(() => ({
    active: withSavedTwinCounts(projectsByState.active, loadedTwinCounts),
    archived: withSavedTwinCounts(projectsByState.archived, loadedTwinCounts),
  }), [projectsByState, loadedTwinCounts]);
  const [activeRemoteProject, setActiveRemoteProject] = useState(null);
  const [draftAccount, setDraftAccount] = useState(readActiveRemoteAssociation);
  const [invitationEntry] = useState(() => typeof window !== 'undefined' && (
    isStudioInvitationRoute(window.location.hash)
    || Boolean(studioGoogleSignInOutcome() && isStudioInvitationRoute(studioGoogleSignInReturnHash()))
  ));
  const [restoringOnlineProject, setRestoringOnlineProject] = useState(false);
  // True once the signed-in library list and any remembered project have
  // loaded, so automatic online saving can tell new work from existing work.
  const [librarySettled, setLibrarySettled] = useState(false);
  const [syncStatus, setSyncStatus] = useState('idle');
  const [syncError, setSyncError] = useState(null);
  const [conflict, setConflict] = useState(null);
  const [online, setOnline] = useState(() => typeof navigator === 'undefined' || navigator.onLine !== false);
  const [refreshTick, setRefreshTick] = useState(0);
  const [workspaceAssets, setWorkspaceAssets] = useState({
    status: 'loading',
    ready: false,
    conflict: null,
    error: null,
    generation: 0,
  });
  const [, setBrowserClaimRevision] = useState(0);

  useEffect(() => {
    const refreshBrowserProjects = () => setBrowserClaimRevision(value => value + 1);
    const refreshBrowserProjectsFromStorage = event => {
      if (!event?.key || [
        PROJECT_LIBRARY_STORAGE_KEY,
        PROJECT_LIBRARY_BACKUP_STORAGE_KEY,
        BROWSER_CLAIMS_KEY,
      ].includes(event.key)) refreshBrowserProjects();
    };
    window.addEventListener(PROJECT_LIBRARY_CHANGED_EVENT, refreshBrowserProjects);
    window.addEventListener('storage', refreshBrowserProjectsFromStorage);
    return () => {
      window.removeEventListener(PROJECT_LIBRARY_CHANGED_EVENT, refreshBrowserProjects);
      window.removeEventListener('storage', refreshBrowserProjectsFromStorage);
    };
  }, []);

  const lifecycleRef = useRef(projectLifecycle);
  const documentRef = useRef(null);
  const activeRemoteRef = useRef(activeRemoteProject);
  const conflictRef = useRef(conflict);
  const conflictCopyRef = useRef(null);
  const saveTimerRef = useRef(null);
  const inFlightRef = useRef(false);
  const queuedRef = useRef(false);
  const acknowledgedMarkerRef = useRef(null);
  const acknowledgedBindingRef = useRef(null);
  const pendingPlaybackRef = useRef(null);
  const renderedPlaybackRef = useRef(null);
  const retryRef = useRef(null);
  const mountedRef = useRef(true);
  const openOperationRef = useRef(0);
  const onlineRef = useRef(online);
  const pendingSaveOperationRef = useRef(null);
  const performSaveRef = useRef(null);
  const associateOpenedProjectRef = useRef(null);
  const followRemoteRevisionRef = useRef(null);
  const followingRemoteRef = useRef(false);
  const activeRemoteEpochRef = useRef(0);
  const workspaceAssetHeadsRef = useRef(null);
  if (!workspaceAssetHeadsRef.current) workspaceAssetHeadsRef.current = readWorkspaceAssetHeads();
  const workspaceAssetConflictsRef = useRef(new Map());
  const workspaceAssetLoadOperationRef = useRef(0);
  const workspaceAssetEpochsRef = useRef(Object.fromEntries(
    WORKSPACE_ASSET_KINDS.map(kind => [kind, 0]),
  ));
  const workspaceAssetsLoadedRef = useRef(false);
  const workspaceAssetTimerRef = useRef(null);
  const workspaceAssetRetryRef = useRef(null);
  const workspaceAssetInFlightRef = useRef(false);
  const workspaceAssetQueuedRef = useRef(false);
  const pendingWorkspaceAssetOperationsRef = useRef(null);
  const performWorkspaceAssetSyncRef = useRef(null);
  const loadWorkspaceAssetsRef = useRef(null);

  lifecycleRef.current = projectLifecycle;
  documentRef.current = serializeProject();
  // Pair the receipt with the rendered document. An earlier save in flight
  // can have the same revision and binding, but cannot acknowledge this one.
  renderedPlaybackRef.current = pendingPlaybackRef.current;
  const bindingPending = needsCardBindingSave(
    activeRemoteProject, documentRef.current, pendingPlaybackRef.current ? readProjectLifecycle() : projectLifecycle,
    session, acknowledgedBindingRef.current, pendingPlaybackRef.current,
  );
  const hasPendingBinding = useCallback(() => needsCardBindingSave(
    activeRemoteRef.current, documentRef.current, pendingPlaybackRef.current ? readProjectLifecycle() : lifecycleRef.current,
    sessionRef.current, acknowledgedBindingRef.current, pendingPlaybackRef.current,
  ), [readProjectLifecycle]);
  activeRemoteRef.current = activeRemoteProject;
  sessionRef.current = session;
  conflictRef.current = conflict;
  onlineRef.current = online;

  const beginAuthTransition = useCallback(() => {
    authEpochRef.current += 1;
    pendingPlaybackRef.current = null;
    if (mountedRef.current) setLibrarySettled(false);
    return authEpochRef.current;
  }, []);

  const captureAuthenticatedSession = useCallback(() => {
    const current = sessionRef.current;
    if (current.status !== 'authenticated') return null;
    return {
      epoch: authEpochRef.current,
      principal: authenticatedPrincipal(current),
      // A promotion changes live permissions, not ownership of saved drafts.
      studioAdmin: current.studioAdmin === true,
    };
  }, []);

  const authenticatedSessionIsCurrent = useCallback(token => Boolean(
    token
      && mountedRef.current
      && token.epoch === authEpochRef.current
      && sessionRef.current.status === 'authenticated'
      && token.studioAdmin === (sessionRef.current.studioAdmin === true)
      && token.principal === authenticatedPrincipal(sessionRef.current),
  ), []);

  // Only an explicit pattern installation may request this follow-up. A
  // passive read, a different editor or opening another copy cannot do so.
  const capturePatternInstall = useCallback(projectId => {
    const auth = captureAuthenticatedSession();
    const epoch = activeRemoteEpochRef.current;
    const remote = activeRemoteRef.current;
    const before = readProjectLifecycle();
    if (!auth || !remote?.id || remote.embeddedProjectId !== projectId
      || documentRef.current.id !== projectId || conflictRef.current) return null;
    return installed => {
      if (authenticatedSessionIsCurrent(auth) && !conflictRef.current
        && epoch === activeRemoteEpochRef.current && remote.id === activeRemoteRef.current?.id
        && documentRef.current.id === projectId && installed?.generation === before.generation
        && installed.editedRevision === before.editedRevision && installed.installedRevision === before.editedRevision
        && installed.installation?.verified && installed.installation !== before.installation
        && installed.installation === readProjectLifecycle().installation) {
        pendingPlaybackRef.current = installed.installation;
      }
    };
  }, [authenticatedSessionIsCurrent, captureAuthenticatedSession, readProjectLifecycle]);

  const authEpochIsCurrent = useCallback(epoch => (
    mountedRef.current && epoch === authEpochRef.current
  ), []);

  const waitForLocalEdit = useCallback(async (previousMarker, predicate) => {
    for (let frame = 0; frame < 6; frame += 1) {
      await new Promise(resolve => window.requestAnimationFrame(resolve));
      const marker = projectMarker(lifecycleRef.current);
      if (predicate()
        && marker.generation === previousMarker.generation
        && marker.revision > previousMarker.revision) return true;
    }
    return false;
  }, []);

  const resumeAfterSupersededSave = useCallback(acknowledgedMarker => {
    if (!mountedRef.current || conflictRef.current) return;
    const currentMarker = projectMarker(lifecycleRef.current);
    if (markerIsNewer(currentMarker, acknowledgedMarker)) {
      queuedRef.current = true;
      setSyncStatus('waiting');
      setRefreshTick(value => value + 1);
    } else if (acknowledgedMarker && markerKey(currentMarker) === markerKey(acknowledgedMarker)) {
      queuedRef.current = false;
      setSyncStatus('saved');
    }
  }, []);

  const setActiveRemote = useCallback((project, acknowledgedMarker = null, syncedDocument = project?.document, { keepStored = false } = {}) => {
    const pending = pendingSaveOperationRef.current;
    const pendingWasSuperseded = Boolean(pending && project
      && pending.remoteId === project.id
      && pending.baseRevision !== project.revision);
    if (!project || activeRemoteRef.current?.id !== project.id || pendingWasSuperseded) {
      pendingSaveOperationRef.current = null;
      queuedRef.current = false;
      clearTimeout(retryRef.current);
    }
    activeRemoteEpochRef.current += 1;
    pendingPlaybackRef.current = null;
    activeRemoteRef.current = project;
    setActiveRemoteProject(project);
    const counts = savedTwinCounts(project);
    if (counts) setLoadedTwinCounts(current => new Map(current).set(counts.id, counts));
    if (!project) setLoadedTwinCounts(current => current.size ? new Map() : current);
    if (!keepStored) writeActiveRemoteAssociation(project, syncedDocument, sessionRef.current);
    acknowledgedMarkerRef.current = acknowledgedMarker;
    acknowledgedBindingRef.current = syncedDocument?.cardBinding || null;
    if (pendingWasSuperseded) resumeAfterSupersededSave(acknowledgedMarker);
  }, [resumeAfterSupersededSave]);

  const setCurrentConflict = useCallback(next => {
    conflictCopyRef.current = null;
    conflictRef.current = next;
    setConflict(next);
  }, []);

  // Expiration and explicit sign-out both end active sync. Neither transfers
  // this draft to whoever uses the browser next.
  const releaseSessionProject = useCallback(() => {
    const remoteId = activeRemoteRef.current?.id || '';
    const session = sessionRef.current;
    const principal = session.status === 'authenticated' ? authenticatedPrincipal(session) : '';
    setActiveRemote(null, null, undefined, { keepStored: true });
    keepActiveRemoteAssociationSignedOut(documentRef.current?.id, remoteId, principal);
  }, [setActiveRemote]);

  const stopAccountSync = useCallback(() => {
    openOperationRef.current += 1;
    workspaceAssetLoadOperationRef.current += 1;
    clearTimeout(saveTimerRef.current);
    clearTimeout(retryRef.current);
    clearTimeout(workspaceAssetTimerRef.current);
    clearTimeout(workspaceAssetRetryRef.current);
    pendingSaveOperationRef.current = null;
    pendingWorkspaceAssetOperationsRef.current = null;
    queuedRef.current = false;
    workspaceAssetQueuedRef.current = false;
    workspaceAssetsLoadedRef.current = false;
    workspaceAssetConflictsRef.current.clear();
    setCurrentConflict(null);
    setSyncError(null);
    setSyncStatus('idle');
    setRestoringOnlineProject(false);
    releaseSessionProject();
    setProjectsByState({ active: [], archived: [] });
    setWorkspaceAssets(current => ({
      ...current, status: 'local', ready: true, conflict: null, error: null,
      generation: current.generation + 1,
    }));
  }, [releaseSessionProject, setCurrentConflict]);

  const demoteSession = useCallback(error => {
    beginAuthTransition();
    stopAccountSync();
    const next = error?.status === 401 || error?.state === 'sign-in'
      ? { status: 'unauthenticated', username: '', displayName: '', role: null, error }
      : { status: 'error', username: '', displayName: '', role: null, error };
    sessionRef.current = next;
    if (!mountedRef.current) return;
    setSession(next);
  }, [beginAuthTransition, stopAccountSync]);

  // A new browser draft has no previous principal. Choosing a saved login
  // or checking a changed session is not permission to upload that draft.
  // Leave previously linked drafts alone, including pending create keys.
  const protectLocalDraft = useCallback(() => {
    const projectId = documentRef.current?.id;
    const lifecycle = lifecycleRef.current;
    if (!projectId || activeRemoteRef.current || hasOnlineCardHandoffDraft()
      || !(lifecycle.editedRevision > 0 || lifecycle.restored)) return;
    const previous = readActiveRemoteAssociation();
    if (previous?.projectId === projectId && previous.principal) return;
    const current = sessionRef.current;
    const principal = canUseWorkspaceAssets(current) ? authenticatedPrincipal(current) : UNASSIGNED_DRAFT;
    rememberDraftAccount(projectId, principal);
    setDraftAccount(old => old?.projectId === projectId && old.principal ? old : { projectId, principal });
  }, []);

  // An Owner may open the shortcut in an existing Studio tab. Reserve the
  // current drawing before a sign-in with a different account.
  useEffect(() => {
    const onRoute = () => {
      if (isStudioInvitationRoute(window.location.hash)) protectLocalDraft();
    };
    window.addEventListener('hashchange', onRoute);
    return () => window.removeEventListener('hashchange', onRoute);
  }, [protectLocalDraft]);

  // The other tab has the new cookie. Never adopt its account for this
  // document automatically, even when both accounts can open the same work.
  const pauseChangedAccount = useCallback((username, reason) => {
    if (!mountedRef.current || sessionRef.current?.username !== username) return;
    protectLocalDraft();
    demoteSession(new CloudLibraryError('account_changed',
      'The signed-in account changed. Your draft is still here. Check Account before saving online.',
      { state: 'sign-in', reason }));
  }, [demoteSession, protectLocalDraft]);
  mismatchRef.current = pauseChangedAccount;

  const handleLibraryError = useCallback(rawError => {
    const error = normalizeError(rawError);
    if (isAuthenticationError(error)) demoteSession(error);
    else if (mountedRef.current) setSyncError(error);
    return error;
  }, [demoteSession]);

  const setWorkspaceAssetStatus = useCallback(patch => {
    if (!mountedRef.current) return;
    setWorkspaceAssets(current => ({ ...current, ...patch }));
  }, []);

  const publishWorkspaceAssetConflicts = useCallback((patch = {}) => {
    if (!mountedRef.current) return;
    const conflict = workspaceAssetConflictsRef.current.values().next().value || null;
    setWorkspaceAssets(current => ({
      ...current,
      status: conflict ? 'conflict' : (patch.status || current.status),
      conflict,
      ...patch,
      ...(conflict ? { status: 'conflict', conflict } : {}),
    }));
  }, []);

  // Another tab can switch the browser's workspace before this one sees
  // the new session. Never send that tab's snapshot under our old identity.
  const workspaceSessionIsCurrent = useCallback(token => {
    if (!authenticatedSessionIsCurrent(token)) return false;
    const account = sessionRef.current.username || sessionRef.current.email;
    return Boolean(account && workspaceAssetHeadsRef.current.account === account
      && readWorkspaceAssetHeads().account === account);
  }, [authenticatedSessionIsCurrent]);

  const performWorkspaceAssetSync = useCallback(async suppliedOperations => {
    const authToken = captureAuthenticatedSession();
    if (!workspaceSessionIsCurrent(authToken) || !canUseWorkspaceAssets(sessionRef.current)) return { ok: false, reason: 'disabled' };
    if (!workspaceAssetsLoadedRef.current) {
      workspaceAssetQueuedRef.current = true;
      return { ok: false, reason: 'not-ready' };
    }
    if (workspaceAssetInFlightRef.current) {
      workspaceAssetQueuedRef.current = true;
      return { ok: false, reason: 'queued' };
    }

    let operations = suppliedOperations || pendingWorkspaceAssetOperationsRef.current;
    if (!operations) {
      let snapshot;
      try {
        snapshot = readWorkspaceAssets();
      } catch (error) {
        setWorkspaceAssetStatus({ status: 'error', error: normalizeError(error) });
        return { ok: false, reason: 'local-assets-invalid', error };
      }
      operations = WORKSPACE_ASSET_KINDS.flatMap(kind => {
        if (workspaceAssetConflictsRef.current.has(kind)) return [];
        const value = workspaceAssetValue(snapshot, kind);
        const valueHash = canonicalJson(value);
        const head = workspaceAssetHeadsRef.current[kind];
        return valueHash === head.valueHash ? [] : [{
          kind,
          baseRevision: head.revision,
          value,
          valueHash,
          requestId: mutationRequestId(),
          epoch: workspaceAssetEpochsRef.current[kind],
        }];
      });
    }
    operations = operations.filter(operation => !workspaceAssetConflictsRef.current.has(operation.kind));
    if (!operations.length) {
      pendingWorkspaceAssetOperationsRef.current = null;
      publishWorkspaceAssetConflicts({ status: 'saved', error: null });
      return { ok: true, unchanged: true };
    }
    pendingWorkspaceAssetOperationsRef.current = operations;
    if (!onlineRef.current || navigator.onLine === false) {
      setWorkspaceAssetStatus({ status: 'waiting', error: null });
      return { ok: false, reason: 'offline' };
    }

    workspaceAssetInFlightRef.current = authToken;
    setWorkspaceAssetStatus({ status: 'saving', error: null });
    let encounteredConflict = false;
    try {
      for (let index = 0; index < operations.length; index += 1) {
        const operation = operations[index];
        if (operation.epoch !== workspaceAssetEpochsRef.current[operation.kind]) {
          pendingWorkspaceAssetOperationsRef.current = operations.slice(index + 1);
          continue;
        }
        try {
          const acknowledged = await client.writeAsset(operation.kind, {
            baseRevision: operation.baseRevision,
            value: operation.value,
          }, { requestId: operation.requestId });
          if (!workspaceSessionIsCurrent(authToken)) return { ok: false, reason: 'disabled' };
          if (operation.epoch === workspaceAssetEpochsRef.current[operation.kind]) {
            workspaceAssetHeadsRef.current[operation.kind] = {
              revision: acknowledged.revision,
              valueHash: operation.valueHash,
            };
            writeWorkspaceAssetHeads(workspaceAssetHeadsRef.current);
          }
          pendingWorkspaceAssetOperationsRef.current = operations.slice(index + 1);
        } catch (rawError) {
          let error = normalizeError(rawError);
          if (!mountedRef.current) return { ok: false, reason: 'unmounted', error };
          if (!workspaceSessionIsCurrent(authToken)) return { ok: false, reason: 'disabled' };
          if (operation.epoch !== workspaceAssetEpochsRef.current[operation.kind]) {
            pendingWorkspaceAssetOperationsRef.current = operations.slice(index + 1);
            continue;
          }
          if (error.code === 'idempotency_conflict' || error.state === 'conflict') {
            let remote;
            try {
              remote = await client.readAsset(operation.kind);
            } catch (readError) {
              if (!workspaceSessionIsCurrent(authToken)) return { ok: false, reason: 'disabled' };
              const normalizedReadError = normalizeError(readError);
              pendingWorkspaceAssetOperationsRef.current = operations.slice(index);
              setWorkspaceAssetStatus({ status: 'error', error: normalizedReadError });
              return { ok: false, reason: normalizedReadError.state, error: normalizedReadError };
            }
            if (!workspaceSessionIsCurrent(authToken)) return { ok: false, reason: 'disabled' };
            if (operation.epoch !== workspaceAssetEpochsRef.current[operation.kind]) {
              pendingWorkspaceAssetOperationsRef.current = operations.slice(index + 1);
              continue;
            }
            if (error.code === 'idempotency_conflict' && canonicalJson(remote.value) === operation.valueHash) {
              workspaceAssetHeadsRef.current[operation.kind] = {
                revision: remote.revision,
                valueHash: operation.valueHash,
              };
              writeWorkspaceAssetHeads(workspaceAssetHeadsRef.current);
              pendingWorkspaceAssetOperationsRef.current = operations.slice(index + 1);
              continue;
            }
            if (error.code === 'idempotency_conflict') {
              error = new CloudLibraryError(
                'revision_conflict',
                'Workspace assets differ from the online library.',
                { status: 409 },
              );
            }
            workspaceAssetConflictsRef.current.set(operation.kind, {
              kind: operation.kind,
              remote: structuredClone(remote),
            });
            encounteredConflict = true;
            pendingWorkspaceAssetOperationsRef.current = operations
              .slice(index + 1)
              .filter(next => !workspaceAssetConflictsRef.current.has(next.kind));
            publishWorkspaceAssetConflicts({ error });
            continue;
          }
          if (isAuthenticationError(error)) {
            pendingWorkspaceAssetOperationsRef.current = null;
            demoteSession(error);
            setWorkspaceAssetStatus({ status: 'error', error });
            return { ok: false, reason: error.state, error };
          }
          pendingWorkspaceAssetOperationsRef.current = operations.slice(index);
          if (isTransientError(error) || navigator.onLine === false) {
            setWorkspaceAssetStatus({ status: 'waiting', error });
            clearTimeout(workspaceAssetRetryRef.current);
            workspaceAssetRetryRef.current = setTimeout(() => {
              if (mountedRef.current) void performWorkspaceAssetSyncRef.current?.(
                pendingWorkspaceAssetOperationsRef.current,
              );
            }, CLOUD_RETRY_MS);
          } else {
            setWorkspaceAssetStatus({ status: 'error', error });
          }
          return { ok: false, reason: error.state, error };
        }
      }
      pendingWorkspaceAssetOperationsRef.current = null;
      publishWorkspaceAssetConflicts({ status: 'saved', error: encounteredConflict ? undefined : null });
      return encounteredConflict ? { ok: false, reason: 'conflict' } : { ok: true };
    } finally {
      if (workspaceAssetInFlightRef.current === authToken) workspaceAssetInFlightRef.current = false;
      if (authenticatedSessionIsCurrent(authToken) && workspaceAssetQueuedRef.current && !pendingWorkspaceAssetOperationsRef.current) {
        workspaceAssetQueuedRef.current = false;
        clearTimeout(workspaceAssetTimerRef.current);
        workspaceAssetTimerRef.current = setTimeout(() => {
          void performWorkspaceAssetSyncRef.current?.();
        }, WORKSPACE_ASSET_DEBOUNCE_MS);
      }
    }
  }, [authenticatedSessionIsCurrent, captureAuthenticatedSession, client, demoteSession, publishWorkspaceAssetConflicts, setWorkspaceAssetStatus, workspaceSessionIsCurrent]);
  performWorkspaceAssetSyncRef.current = performWorkspaceAssetSync;

  const queueWorkspaceAssetSync = useCallback(() => {
    if (!canUseWorkspaceAssets(sessionRef.current)) return;
    workspaceAssetQueuedRef.current = true;
    if (!workspaceAssetsLoadedRef.current) return;
    if (workspaceAssetConflictsRef.current.size === WORKSPACE_ASSET_KINDS.length) {
      publishWorkspaceAssetConflicts();
      return;
    }
    publishWorkspaceAssetConflicts({ status: onlineRef.current ? 'pending' : 'waiting', error: null });
    clearTimeout(workspaceAssetTimerRef.current);
    if (!onlineRef.current || navigator.onLine === false) return;
    workspaceAssetTimerRef.current = setTimeout(() => {
      workspaceAssetQueuedRef.current = false;
      void performWorkspaceAssetSyncRef.current?.();
    }, WORKSPACE_ASSET_DEBOUNCE_MS);
  }, [publishWorkspaceAssetConflicts]);

  const loadWorkspaceAssets = useCallback(async ({ force = false, replaceLocal = false } = {}) => {
    const authToken = captureAuthenticatedSession();
    if (!authToken || !canUseWorkspaceAssets(sessionRef.current)) return { ok: true, disabled: true };
    const account = sessionRef.current.username || sessionRef.current.email;
    const stored = readWorkspaceAssetHeads();
    if (force && stored.account && stored.account !== account) return { ok: false, reason: 'stale-session' };
    if (account !== workspaceAssetHeadsRef.current.account || account !== stored.account) {
      // The browser copy may already have been switched by another tab.
      if (stored.account) workspaceAssetHeadsRef.current = stored;
      clearTimeout(workspaceAssetTimerRef.current);
      clearTimeout(workspaceAssetRetryRef.current);
      pendingWorkspaceAssetOperationsRef.current = null;
      workspaceAssetQueuedRef.current = false;
      workspaceAssetsLoadedRef.current = false;
      workspaceAssetInFlightRef.current = false;
      workspaceAssetConflictsRef.current.clear();
    }
    if (!force && workspaceAssetsLoadedRef.current) return { ok: true, unchanged: true };
    const loadOperation = ++workspaceAssetLoadOperationRef.current;
    setWorkspaceAssetStatus({ status: 'loading', ready: false, error: null, conflict: null });
    try {
      workspaceAssetHeadsRef.current = changeWorkspaceAccount(account, workspaceAssetHeadsRef.current, readWorkspaceAssets());
    } catch (error) {
      setWorkspaceAssetStatus({ status: 'error', ready: true, error: normalizeError(error) });
      return { ok: false, reason: 'local-assets-invalid', error };
    }

    try {
      const remoteEntries = await Promise.all(WORKSPACE_ASSET_KINDS.map(async kind => {
        try {
          return [kind, await client.readAsset(kind)];
        } catch (rawError) {
          const error = normalizeError(rawError);
          if (error.status === 404) return [kind, null];
          throw error;
        }
      }));
      if (!workspaceSessionIsCurrent(authToken)) return { ok: false, reason: 'stale-session' };
      if (!mountedRef.current) return { ok: false, reason: 'unmounted' };
      if (loadOperation !== workspaceAssetLoadOperationRef.current) {
        return { ok: false, reason: 'superseded' };
      }
      const currentSnapshot = readWorkspaceAssets();
      let nextSnapshot = currentSnapshot;
      let shouldSync = false;
      const installedKinds = new Set();
      const nextHeads = structuredClone(workspaceAssetHeadsRef.current);
      const nextConflicts = replaceLocal
        ? new Map()
        : new Map(workspaceAssetConflictsRef.current);
      for (const [kind, remote] of remoteEntries) {
        const localValue = workspaceAssetValue(currentSnapshot, kind);
        const localValueHash = canonicalJson(localValue);
        const acknowledged = workspaceAssetHeadsRef.current[kind];
        const localIsDirty = localValueHash !== acknowledged.valueHash;
        if (remote) {
          const remoteValueHash = canonicalJson(remote.value);
          if (replaceLocal || !localIsDirty || localValueHash === remoteValueHash) {
            nextSnapshot = applyWorkspaceAssetValue(nextSnapshot, kind, remote.value);
            nextHeads[kind] = { revision: remote.revision, valueHash: remoteValueHash };
            nextConflicts.delete(kind);
            installedKinds.add(kind);
          } else if (remote.revision === acknowledged.revision) {
            // The online head has not advanced; this is a valid local/offline edit.
            nextConflicts.delete(kind);
            shouldSync = true;
          } else {
            nextConflicts.set(kind, {
              kind,
              remote: structuredClone(remote),
            });
          }
        } else {
          const emptyHash = canonicalJson(emptyWorkspaceAssetValue(kind));
          nextHeads[kind] = { revision: 0, valueHash: emptyHash };
          nextConflicts.delete(kind);
          installedKinds.add(kind);
          if (localValueHash !== emptyHash) shouldSync = true;
        }
      }
      if (loadOperation !== workspaceAssetLoadOperationRef.current) {
        return { ok: false, reason: 'superseded' };
      }
      writeWorkspaceAssets(nextSnapshot, undefined, { dispatch: false });
      workspaceAssetHeadsRef.current = nextHeads;
      workspaceAssetConflictsRef.current = nextConflicts;
      for (const kind of installedKinds) workspaceAssetEpochsRef.current[kind] += 1;
      writeWorkspaceAssetHeads(workspaceAssetHeadsRef.current);
      workspaceAssetsLoadedRef.current = true;
      if (nextConflicts.size) {
        publishWorkspaceAssetConflicts({
          ready: true,
          error: new CloudLibraryError(
            'revision_conflict',
            'Workspace assets differ from the online library.',
            { status: 409 },
          ),
        });
        setWorkspaceAssets(current => ({ ...current, generation: current.generation + 1 }));
        if (shouldSync) queueWorkspaceAssetSync();
        return { ok: false, reason: 'conflict' };
      }
      setWorkspaceAssets(current => ({
        ...current,
        status: 'saved',
        ready: true,
        conflict: null,
        error: null,
        generation: current.generation + 1,
      }));
      if (shouldSync) queueWorkspaceAssetSync();
      return { ok: true };
    } catch (rawError) {
      const error = normalizeError(rawError);
      if (!authenticatedSessionIsCurrent(authToken)) return { ok: false, reason: 'stale-session', error };
      if (loadOperation !== workspaceAssetLoadOperationRef.current) {
        return { ok: false, reason: 'superseded', error };
      }
      if (isAuthenticationError(error)) demoteSession(error);
      const status = isTransientError(error) || navigator.onLine === false ? 'waiting' : 'error';
      setWorkspaceAssetStatus({ status, ready: true, error });
      if (status === 'waiting') {
        clearTimeout(workspaceAssetRetryRef.current);
        workspaceAssetRetryRef.current = setTimeout(() => {
          if (mountedRef.current) void loadWorkspaceAssetsRef.current?.({ force: true });
        }, CLOUD_RETRY_MS);
      }
      return { ok: false, reason: error.state, error };
    }
  }, [authenticatedSessionIsCurrent, captureAuthenticatedSession, client, demoteSession, publishWorkspaceAssetConflicts, queueWorkspaceAssetSync, setWorkspaceAssetStatus, workspaceSessionIsCurrent]);
  loadWorkspaceAssetsRef.current = loadWorkspaceAssets;

  const listRequestRef = useRef(0);
  const appliedListRef = useRef(0);
  const refreshProjects = useCallback(async ({ isCurrent, acknowledgedId } = {}) => {
    const authToken = captureAuthenticatedSession();
    if (!authToken) return { active: [], archived: [], stale: true };
    const request = ++listRequestRef.current;
    const remoteEpoch = activeRemoteEpochRef.current;
    const current = () => authenticatedSessionIsCurrent(authToken) && (!isCurrent || isCurrent());
    const superseded = () => request < appliedListRef.current || remoteEpoch !== activeRemoteEpochRef.current;
    const lists = await readProjectLists(client).catch(error => {
      if (current() && !superseded()) throw error;
      return null;
    });
    if (!current()) return { active: [], archived: [], stale: true };
    // A slow startup snapshot must not replace a newer list or detach a
    // project opened or created while the two lists were being read.
    if (!lists || superseded()) return { active: [], archived: [], superseded: true };
    const [active, archived] = lists;
    appliedListRef.current = request;
    setProjectsByState({ active, archived });
    const associatedId = activeRemoteRef.current?.id;
    const associated = [...active, ...archived].find(project => project.id === associatedId) || null;
    if (associated) {
      if (associated.revision === activeRemoteRef.current?.revision) {
        activeRemoteRef.current = associated;
        setActiveRemoteProject(associated);
      } else if (!conflictRef.current && associated.revision > (activeRemoteRef.current?.revision || 0)
        && !pendingSaveOperationRef.current && !inFlightRef.current && !queuedRef.current
        && acknowledgedMarkerRef.current && !hasPendingBinding()
        && markerKey(acknowledgedMarkerRef.current) === markerKey(projectMarker(lifecycleRef.current))) {
        // This tab has nothing unsaved: take the newer revision another
        // browser saved, rather than calling it a conflict.
        void followRemoteRevisionRef.current?.(associated);
      } else if (!conflictRef.current) {
        const nextConflict = {
          remoteId: associated.id,
          localDocument: structuredClone(documentRef.current),
          reason: 'remote-revision-changed',
        };
        setCurrentConflict(nextConflict);
        setSyncStatus('conflict');
      }
    } else if (activeRemoteRef.current && associatedId !== acknowledgedId) {
      setActiveRemote(null);
    }
    return { active, archived };
  }, [authenticatedSessionIsCurrent, captureAuthenticatedSession, client, hasPendingBinding, setActiveRemote, setCurrentConflict]);

  const loadSession = useCallback(async ({ expectedUsername, startup = false } = {}) => {
    if (sessionRef.current?.error?.code === 'account_changed') protectLocalDraft();
    const authEpoch = beginAuthTransition();
    let nativeIdentity = null;
    if (mountedRef.current) {
      setRestoringOnlineProject(Boolean(readActiveRemoteAssociation()));
      const loading = { ...sessionRef.current, status: 'loading', signedOutConfirmed: false, error: null };
      sessionRef.current = loading;
      setSession(loading);
    }
    try {
      let identity;
      try {
        identity = typeof client.getAccountSession === 'function'
          ? await client.getAccountSession({ startup })
          : await client.getSession();
        if (identity?.username) nativeIdentity = identity;
        if (!authEpochIsCurrent(authEpoch)) return { ok: false, reason: 'stale-session' };
      } catch (accountError) {
        if (!authEpochIsCurrent(authEpoch)) return { ok: false, reason: 'stale-session' };
        const normalizedAccountError = normalizeError(accountError);
        if (!isAuthenticationError(normalizedAccountError)) throw normalizedAccountError;
        if (!suppliedClient && typeof client.getAccountSession === 'function') {
          // A signed-out worker can start a local design while sign-in options
          // load. Do not expose an editable guest draft to an unresolved
          // account that might later adopt it for automatic online saving.
          if (normalizedAccountError.status === 401 && !sessionRef.current.username) {
            const checkingMethods = { ...sessionRef.current, signedOutConfirmed: true };
            sessionRef.current = checkingMethods;
            setSession(checkingMethods);
          }
          const methods = await readStudioPasswordlessMethods();
          if (!authEpochIsCurrent(authEpoch)) return { ok: false, reason: 'stale-session' };
          if (methods.enabled) throw normalizedAccountError;
        }
        try {
          const transitional = await client.getSession();
          if (!authEpochIsCurrent(authEpoch)) return { ok: false, reason: 'stale-session' };
          if (transitional?.email && transitional.role === 'owner') {
            const bootstrap = { status: 'bootstrap', ...transitional, error: null };
            sessionRef.current = bootstrap;
            setSession(bootstrap);
            setProjectsByState({ active: [], archived: [] });
            setWorkspaceAssets(current => ({
              ...current,
              status: 'local',
              ready: true,
              error: null,
              generation: current.generation + 1,
            }));
            return;
          }
        } catch (transitionalError) {
          if (!authEpochIsCurrent(authEpoch)) return { ok: false, reason: 'stale-session' };
          const normalizedTransitionalError = normalizeError(transitionalError);
          if (!isAuthenticationError(normalizedTransitionalError)) throw normalizedTransitionalError;
        }
        throw normalizedAccountError;
      }
      if (!authEpochIsCurrent(authEpoch)) return { ok: false, reason: 'stale-session' };
      // A second tab may have chosen a different account while the first
      // sign-in or switch was returning. Check before opening any library.
      if (expectedUsername && identity.username !== expectedUsername) {
        pauseChangedAccount(sessionRef.current.username);
        return { ok: false, reason: 'stale-session' };
      }
      if (identity.mustChangePassword) {
        const forced = { status: 'password-change', ...identity, error: null };
        sessionRef.current = forced;
        setSession(forced);
        setProjectsByState({ active: [], archived: [] });
        setActiveRemote(null);
        setWorkspaceAssets(current => ({
          ...current,
          status: 'local',
          ready: true,
          error: null,
          generation: current.generation + 1,
        }));
        return;
      }
      const authenticated = { status: 'authenticated', ...identity, error: null };
      if (activeRemoteRef.current && authenticatedPrincipal(sessionRef.current) !== authenticatedPrincipal(authenticated)) {
        setActiveRemote(null, null, undefined, { keepStored: true });
        setCurrentConflict(null);
        setSyncStatus('idle');
      }
      sessionRef.current = authenticated;
      setSession(authenticated);
      const assetResult = identity.role === 'customer'
        ? { ok: true, disabled: true }
        : await loadWorkspaceAssets();
      if (identity.role === 'customer') {
        workspaceAssetsLoadedRef.current = false;
        setWorkspaceAssets(current => ({
          ...current,
          status: 'disabled',
          ready: true,
          conflict: null,
          error: null,
          generation: current.generation + 1,
        }));
      }
      if (assetResult?.error?.code === 'access_required') throw assetResult.error;
      if (!authEpochIsCurrent(authEpoch) || isAuthenticationError(assetResult?.error)) return { ok: false, reason: 'stale-session' };
      sessionRef.current = authenticated;
      setSession(authenticated);
      let lists;
      try {
        lists = await refreshProjects();
      } catch (rawError) {
        const error = normalizeError(rawError);
        // A confirmed account is still signed in if the project index is
        // temporarily unreachable. Do not treat this as an empty library,
        // start a first upload, or apply the result to a different account.
        if (!authEpochIsCurrent(authEpoch)) return { ok: false, reason: 'stale-session' };
        if (!nativeIdentity || !libraryReadUnavailable(error)) throw error;
        const unavailable = { ...authenticated, projectListUnavailable: true };
        sessionRef.current = unavailable;
        setSession(unavailable);
        return { ok: false, reason: 'projects-unavailable', error };
      }
      if (!authEpochIsCurrent(authEpoch) || lists.stale) return { ok: false, reason: 'stale-session' };
      if (lists.superseded) {
        setLibrarySettled(true);
        return { ok: false, reason: 'superseded' };
      }
      let rememberedAssociation = readActiveRemoteAssociation();
      const tabOnly = hasOnlineCardHandoffDraft();
      const projectId = documentRef.current?.id || '';
      const principal = authenticatedPrincipal(authenticated);
      if (rememberedAssociation && (
        (tabOnly && (!rememberedAssociation.projectId || !rememberedAssociation.principal))
        || (rememberedAssociation.projectId && rememberedAssociation.projectId !== projectId)
        || (rememberedAssociation.principal && rememberedAssociation.principal !== principal)
      )) {
        // Leave a different worker's link intact for their return to this draft.
        if (tabOnly || rememberedAssociation.projectId !== projectId) writeActiveRemoteAssociation(null);
        rememberedAssociation = null;
      }
      const remembered = [...lists.active, ...lists.archived].find(project => project.id === rememberedAssociation?.id);
      if (remembered) {
        const marker = projectMarker(lifecycleRef.current);
        const remoteEpoch = activeRemoteEpochRef.current;
        const openOperation = openOperationRef.current;
        const expectedAssociation = canonicalJson(rememberedAssociation);
        const stillRestoring = () => authEpochIsCurrent(authEpoch)
          && (documentRef.current?.id || '') === projectId
          && markerKey(projectMarker(lifecycleRef.current)) === markerKey(marker)
          && activeRemoteEpochRef.current === remoteEpoch
          && openOperationRef.current === openOperation
          && hasOnlineCardHandoffDraft() === tabOnly
          && canonicalJson(readActiveRemoteAssociation()) === expectedAssociation;
        const superseded = () => {
          if (!authEpochIsCurrent(authEpoch)) return { ok: false, reason: 'stale-session' };
          setLibrarySettled(true);
          return { ok: false, reason: 'superseded' };
        };
        try {
          const remote = await client.readProject(remembered.id);
          if (!stillRestoring()) return superseded();
          if (remote?.id !== remembered.id || (tabOnly && remote.document?.id !== projectId)) {
            writeActiveRemoteAssociation(null);
            return superseded();
          }
          const recoveryJson = canonicalJson(documentRef.current);
          const matchesRecoveryCopy = canonicalJson(remote.document) === recoveryJson;
          const unchangedSinceSync = !matchesRecoveryCopy
            && rememberedAssociation.syncedDigests.includes(documentDigest(documentRef.current));
          // Identical documents cannot conflict, whatever revision this
          // browser last recorded.
          if (matchesRecoveryCopy) {
            setCurrentConflict(null);
            setActiveRemote(remote, marker);
            markProjectPersisted('cloud', marker);
            setSyncStatus('saved');
          } else if (unchangedSinceSync) {
            // Another browser saved after this one and this browser changed
            // nothing since: open the newer revision instead of a conflict.
            const adopted = await associateOpenedProjectRef.current?.(remote, { force: true, canApply: stillRestoring });
            if (!adopted?.ok) return superseded();
            if (!authEpochIsCurrent(authEpoch)) return { ok: false, reason: 'stale-session' };
          } else if (!tabOnly && !rememberedAssociation.signedOut && canUseWorkspaceAssets(authenticated)
            // The missing-media notice sits outside the document digest.
            // A recovered copy may even have lost the recording reference.
            && !remembered.archived && !remote.archived && !remote.draftOfProjectId && !remote.missingRecordingNotice
            && rememberedAssociation.principal === principal && projectId
            && rememberedAssociation.projectId === projectId && remote.document?.id === projectId
            && compatibleRecoverySource(documentRef.current, remote.document)
            && rememberedAssociation.revision === remote.revision && rememberedAssociation.syncedRevision === remote.revision
            && rememberedAssociation.syncedDigests.at(-1) === documentDigest(remote.document)) {
            setCurrentConflict(null);
            if (marker.revision === 0 && !lifecycleRef.current.restored
              && matchesOpenedDefaults(remote.document, recoveryJson)) {
              // A clean reload of this exact acknowledged head has no edit to
              // upload. Keep its original association and raw server digest.
              setActiveRemote(remote, marker, undefined, { keepStored: true });
              markProjectPersisted('cloud', marker);
              setSyncStatus('saved');
            } else {
              // Pagehide saved an edit before the debounced online save.
              // Resume the ordinary revision-checked save with the work dirty.
              setActiveRemote(remote, null, undefined, { keepStored: true });
              setSyncStatus('pending');
            }
          } else {
            const nextConflict = {
              remoteId: remote.id,
              remoteRevision: remote.revision,
              remoteDocument: structuredClone(remote.document),
              localDocument: structuredClone(documentRef.current),
              reason: 'bootstrap-divergence',
            };
            // A conflicting remote must not become a synced baseline on reload.
            setActiveRemote(remote, null, undefined, { keepStored: true });
            setCurrentConflict(nextConflict);
            setSyncStatus('conflict');
          }
        } catch (error) {
          if (!stillRestoring()) return superseded();
          setActiveRemote(null);
          handleLibraryError(error);
          setSyncStatus('error');
          return { ok: false, error };
        }
      }
      if (authEpochIsCurrent(authEpoch)) setLibrarySettled(true);
    } catch (rawError) {
      if (!authEpochIsCurrent(authEpoch)) return { ok: false, reason: 'stale-session' };
      setRestoringOnlineProject(false);
      beginAuthTransition();
      const error = normalizeError(rawError);
      if (nativeIdentity && error.code === 'access_required') {
        const accessRequired = { status: 'access-required', ...nativeIdentity, error };
        sessionRef.current = accessRequired;
        setSession(accessRequired);
        setProjectsByState({ active: [], archived: [] });
        setSyncStatus('idle');
        setWorkspaceAssets(current => ({
          ...current,
          status: 'local',
          ready: true,
          error: null,
          generation: current.generation + 1,
        }));
        return { ok: false, reason: 'access-required', error };
      }
      const next = error.state === 'sign-in'
        ? { status: 'unauthenticated', username: '', displayName: '', role: null, error }
        : { status: 'error', username: '', displayName: '', role: null, error };
      sessionRef.current = next;
      setSession(next);
      setProjectsByState({ active: [], archived: [] });
      setSyncStatus(error.state === 'offline' ? 'waiting' : 'idle');
      setWorkspaceAssets(current => ({
        ...current,
        status: error.state === 'offline' ? 'waiting' : 'local',
        ready: true,
        error: error.state === 'offline' ? error : null,
        generation: current.generation + 1,
      }));
    } finally {
      if (authEpochIsCurrent(authEpoch)) setRestoringOnlineProject(false);
    }
  }, [authEpochIsCurrent, beginAuthTransition, client, handleLibraryError, loadWorkspaceAssets, markProjectPersisted, pauseChangedAccount, protectLocalDraft, refreshProjects, setActiveRemote, setCurrentConflict, suppliedClient]);

  useEffect(() => {
    if (session.status !== 'authenticated' || !session.username || typeof client.getAccountSession !== 'function') return undefined;
    let stopped = false;
    let checking = false;
    const recheck = async () => {
      if (checking || stopped) return;
      const auth = captureAuthenticatedSession();
      if (!auth) return;
      checking = true;
      try {
        const current = await client.getAccountSession();
        if (!stopped && authenticatedSessionIsCurrent(auth)
          && (authenticatedPrincipal(current) !== auth.principal || (current.studioAdmin === true) !== auth.studioAdmin)) {
          pauseChangedAccount(session.username);
        }
      } catch (error) {
        if (!stopped && authenticatedSessionIsCurrent(auth) && isAuthenticationError(error)) {
          pauseChangedAccount(session.username);
        }
      } finally {
        checking = false;
      }
    };
    const unwatch = watchAccountChanges(recheck);
    const onVisible = () => { if (document.visibilityState === 'visible') void recheck(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stopped = true;
      unwatch();
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [authenticatedSessionIsCurrent, captureAuthenticatedSession, client, pauseChangedAccount, session.status, session.username]);

  // Coming back to this tab: ask once whether another browser saved the open
  // project meanwhile, so the screen never says "Saved online" about an old
  // revision. At most one list request per RETURN_REFRESH_MS.
  useEffect(() => {
    if (session.status !== 'authenticated' || !activeRemoteProject) return undefined;
    let last = 0;
    const onReturn = () => {
      if (document.visibilityState === 'hidden' || Date.now() - last < RETURN_REFRESH_MS) return;
      last = Date.now();
      void refreshProjects().catch(() => {});
    };
    window.addEventListener('focus', onReturn);
    document.addEventListener('visibilitychange', onReturn);
    return () => {
      window.removeEventListener('focus', onReturn);
      document.removeEventListener('visibilitychange', onReturn);
    };
  }, [activeRemoteProject?.id, refreshProjects, session.status]);

  useEffect(() => {
    mountedRef.current = true;
    void loadSession({ startup: true });
    return () => {
      mountedRef.current = false;
      clearTimeout(saveTimerRef.current);
      clearTimeout(retryRef.current);
      clearTimeout(workspaceAssetTimerRef.current);
      clearTimeout(workspaceAssetRetryRef.current);
    };
  }, [loadSession]);

  useEffect(() => {
    const onWorkspaceAssetsChanged = () => queueWorkspaceAssetSync();
    window.addEventListener(WORKSPACE_ASSETS_EVENT, onWorkspaceAssetsChanged);
    return () => window.removeEventListener(WORKSPACE_ASSETS_EVENT, onWorkspaceAssetsChanged);
  }, [queueWorkspaceAssetSync]);

  useEffect(() => {
    document.documentElement.dataset.workspaceAssetsReady = workspaceAssets.ready ? 'true' : 'false';
    return () => { delete document.documentElement.dataset.workspaceAssetsReady; };
  }, [workspaceAssets.ready]);

  useEffect(() => {
    const onOnline = () => {
      onlineRef.current = true;
      setOnline(true);
      const pending = pendingSaveOperationRef.current;
      if (pending) {
        clearTimeout(retryRef.current);
        void performSaveRef.current?.(pending);
      } else {
        setRefreshTick(value => value + 1);
      }
      clearTimeout(workspaceAssetRetryRef.current);
      if (canUseWorkspaceAssets(sessionRef.current)) {
        if (!workspaceAssetsLoadedRef.current) void loadWorkspaceAssetsRef.current?.({ force: true });
        else if (pendingWorkspaceAssetOperationsRef.current) {
          void performWorkspaceAssetSyncRef.current?.(pendingWorkspaceAssetOperationsRef.current);
        } else if (workspaceAssetQueuedRef.current) {
          workspaceAssetQueuedRef.current = false;
          void performWorkspaceAssetSyncRef.current?.();
        }
      }
    };
    const onOffline = () => {
      onlineRef.current = false;
      setOnline(false);
      if (activeRemoteRef.current) setSyncStatus('waiting');
      if (workspaceAssetQueuedRef.current || pendingWorkspaceAssetOperationsRef.current) {
        setWorkspaceAssetStatus({ status: 'waiting' });
      }
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [setWorkspaceAssetStatus]);

  const performSave = useCallback(async suppliedOperation => {
    const authToken = captureAuthenticatedSession();
    const remote = activeRemoteRef.current;
    if (!authToken || !remote) return { ok: false, reason: 'unassociated' };
    if (conflictRef.current) return { ok: false, reason: 'conflict' };
    if (!onlineRef.current || navigator.onLine === false) {
      if (mountedRef.current) setSyncStatus('waiting');
      return { ok: false, reason: 'offline' };
    }

    const operation = suppliedOperation || {
      remoteId: remote.id,
      baseRevision: remote.revision,
      activeRemoteEpoch: activeRemoteEpochRef.current,
      playback: renderedPlaybackRef.current,
      marker: projectMarker(lifecycleRef.current),
      document: structuredClone(documentRef.current),
      requestId: mutationRequestId(),
    };
    const clearPendingOperation = () => {
      if (pendingSaveOperationRef.current?.requestId === operation.requestId) {
        pendingSaveOperationRef.current = null;
        clearTimeout(retryRef.current);
      }
    };
    const operationIsCurrent = () => mountedRef.current
      && authenticatedSessionIsCurrent(authToken)
      && activeRemoteRef.current?.id === operation.remoteId
      && activeRemoteRef.current?.revision === operation.baseRevision
      && activeRemoteEpochRef.current === operation.activeRemoteEpoch;
    const replacedResult = error => {
      clearPendingOperation();
      if (!authenticatedSessionIsCurrent(authToken)) {
        return { ok: false, reason: 'stale-session', ...(error ? { error } : {}) };
      }
      resumeAfterSupersededSave(acknowledgedMarkerRef.current);
      return { ok: false, reason: 'replaced', ...(error ? { error } : {}) };
    };
    if (!operationIsCurrent()) return replacedResult();
    if (inFlightRef.current) {
      queuedRef.current = true;
      return { ok: false, reason: 'queued' };
    }
    inFlightRef.current = true;
    if (mountedRef.current) {
      setSyncStatus('saving');
      setSyncError(null);
    }
    const capturedKey = markerKey(operation.marker);
    let completed = false;
    const acknowledge = acknowledged => {
      if (!operationIsCurrent()) return false;
      completed = true;
      clearPendingOperation();
      activeRemoteRef.current = acknowledged;
      setActiveRemoteProject(acknowledged);
      writeActiveRemoteAssociation(acknowledged, operation.document, sessionRef.current);
      acknowledgedMarkerRef.current = operation.marker;
      acknowledgedBindingRef.current = operation.document.cardBinding || null;
      if (operation.playback === pendingPlaybackRef.current) pendingPlaybackRef.current = null;
      setProjectsByState(current => ({
        active: current.active.map(item => item.id === acknowledged.id ? acknowledged : item),
        archived: current.archived.map(item => item.id === acknowledged.id ? acknowledged : item),
      }));
      const currentMarker = projectMarker(lifecycleRef.current);
      markProjectPersisted('cloud', operation.marker);
      if (markerKey(currentMarker) === capturedKey && !hasPendingBinding()) {
        setSyncStatus('saved');
      } else {
        queuedRef.current = true;
        setSyncStatus('waiting');
      }
      setSyncError(null);
      return true;
    };
    try {
      const acknowledged = await client.updateProject(operation.remoteId, {
        baseRevision: operation.baseRevision,
        title: operation.document.name || remote.title,
        project: operation.document,
      }, { requestId: operation.requestId, isCurrent: operationIsCurrent });
      if (!acknowledge(acknowledged)) {
        return replacedResult();
      }
      return { ok: true, project: acknowledged };
    } catch (rawError) {
      let error = normalizeError(rawError);
      if (!mountedRef.current) return { ok: false, reason: 'unmounted', error };
      if (!operationIsCurrent()) return replacedResult(error);
      if (error.code === 'idempotency_conflict') {
        try {
          const latest = await client.readProject(operation.remoteId);
          if (!operationIsCurrent()) return replacedResult(error);
          const expectedTitle = operation.document.name || remote.title;
          const matchesAcceptedSave = latest.revision === operation.baseRevision + 1
            && latest.title === expectedTitle
            && canonicalJson(latest.document) === canonicalJson(operation.document);
          if (matchesAcceptedSave && acknowledge(latest)) {
            return { ok: true, project: latest, reconciled: true };
          }
        } catch (readError) {
          error = normalizeError(readError);
          if (!mountedRef.current) return { ok: false, reason: 'unmounted', error };
          if (!operationIsCurrent()) return replacedResult(error);
        }
      }
      if (error.state === 'conflict') {
        clearPendingOperation();
        setCurrentConflict({ remoteId: operation.remoteId, localDocument: structuredClone(documentRef.current), error });
        setSyncStatus('conflict');
      } else if (isAuthenticationError(error)) {
        clearPendingOperation();
        setSyncError(error);
        demoteSession(error);
      } else {
        setSyncError(error);
        if (isTransientError(error) || navigator.onLine === false) {
          pendingSaveOperationRef.current = operation;
          setSyncStatus('waiting');
          clearTimeout(retryRef.current);
          retryRef.current = setTimeout(() => {
            if (!mountedRef.current || conflictRef.current) return;
            const pending = pendingSaveOperationRef.current;
            if (pending) void performSaveRef.current?.(pending);
          }, CLOUD_RETRY_MS);
        } else {
          clearPendingOperation();
          setSyncStatus('error');
        }
      }
      return { ok: false, reason: error.state, error };
    } finally {
      inFlightRef.current = false;
      if (mountedRef.current && completed && queuedRef.current && !conflictRef.current) {
        queuedRef.current = false;
        setRefreshTick(value => value + 1);
      }
    }
  }, [authenticatedSessionIsCurrent, captureAuthenticatedSession, client, demoteSession, hasPendingBinding, markProjectPersisted, resumeAfterSupersededSave, setCurrentConflict]);
  performSaveRef.current = performSave;

  useEffect(() => {
    clearTimeout(saveTimerRef.current);
    const remote = activeRemoteProject;
    if (!remote || session.status !== 'authenticated' || conflict) return undefined;
    const currentMarker = projectMarker(projectLifecycle);
    const pendingOperation = pendingSaveOperationRef.current;
    if (pendingOperation) {
      if (markerKey(pendingOperation.marker) !== markerKey(currentMarker) || bindingPending) queuedRef.current = true;
      if (!inFlightRef.current) setSyncStatus('waiting');
      return undefined;
    }
    const acknowledgedMarker = acknowledgedMarkerRef.current;
    if (acknowledgedMarker && markerKey(acknowledgedMarker) === markerKey(currentMarker) && !bindingPending) {
      if (!inFlightRef.current) setSyncStatus('saved');
      return undefined;
    }
    if (acknowledgedMarker && currentMarker.generation < acknowledgedMarker.generation) return undefined;
    setSyncStatus(online ? 'pending' : 'waiting');
    if (!online) return undefined;
    const operation = {
      remoteId: remote.id,
      baseRevision: remote.revision,
      activeRemoteEpoch: activeRemoteEpochRef.current,
      playback: renderedPlaybackRef.current,
      marker: currentMarker,
      document: structuredClone(documentRef.current),
      requestId: mutationRequestId(),
    };
    saveTimerRef.current = setTimeout(() => {
      if (mountedRef.current) void performSaveRef.current?.(operation);
    }, CLOUD_SAVE_DEBOUNCE_MS);
    return () => clearTimeout(saveTimerRef.current);
  }, [activeRemoteProject, bindingPending, conflict, online, projectLifecycle.editedRevision, projectLifecycle.generation, refreshTick, session.status]);

  // A name being edited lives in its form, outside the project document.
  // Give that form and any explicit Open (including confirmation) priority.
  const autoCreateHolds = useRef(0);
  const [autoCreatePaused, setAutoCreatePaused] = useState(false);
  const pauseAutoCreate = useCallback(() => {
    autoCreateHolds.current += 1;
    setAutoCreatePaused(true);
    return () => {
      autoCreateHolds.current -= 1;
      if (!autoCreateHolds.current && mountedRef.current) setAutoCreatePaused(false);
    };
  }, []);
  const draftId = documentRef.current?.id || '';
  const principal = authenticatedPrincipal(session);
  const createScope = `${principal}:${projectLifecycle.generation}:${draftId}`;
  // On a full navigation the editor restores the previous drawing after
  // the first render. Never adopt that guest drawing for the person who
  // came to issue or accept an invitation. An existing association always
  // wins. New projects and normal sign-ins retain automatic first save.
  const keepGuestLocal = invitationEntry && projectLifecycle.generation === 0
    && projectLifecycle.restored && draftId && !activeRemoteProject
    && !(draftAccount?.projectId === draftId && draftAccount.principal);
  const differentDraftAccount = canUseWorkspaceAssets(session) && !activeRemoteProject
    && Boolean(keepGuestLocal || (draftId && draftAccount?.projectId === draftId && draftAccount.principal && draftAccount.principal !== principal));
  const recoveredRequestId = !activeRemoteProject && session.status === 'authenticated'
    && draftAccount?.projectId === draftId && draftAccount?.principal === principal && draftAccount.pendingRequestId;
  // Remember attribution before the first timer or network response. A local
  // draft has no remote id and cannot confer a saved status. An explicit
  // create or Open establishes a new association through setActiveRemote.
  useEffect(() => {
    if (keepGuestLocal && !hasOnlineCardHandoffDraft()) {
      rememberDraftAccount(draftId, UNASSIGNED_DRAFT);
      setDraftAccount({ projectId: draftId, principal: UNASSIGNED_DRAFT });
      return;
    }
    if (!draftId || !canUseWorkspaceAssets(session) || hasOnlineCardHandoffDraft() || differentDraftAccount) return;
    if (!activeRemoteProject && !projectLifecycle.editedRevision && !projectLifecycle.restored) return;
    if (draftAccount?.projectId === draftId && draftAccount.principal === principal
      && !(activeRemoteProject && draftAccount.pendingRequestId)) return;
    const account = { projectId: draftId, principal };
    setDraftAccount(account);
    if (!activeRemoteProject) rememberDraftAccount(draftId, principal);
  }, [activeRemoteProject, differentDraftAccount, draftAccount, draftId, keepGuestLocal, principal, projectLifecycle.editedRevision,
    projectLifecycle.restored, session]);
  const firstSaveRef = useRef(null);
  const [firstSaveState, setFirstSaveState] = useState(null);
  const firstSave = !activeRemoteProject && session.status === 'authenticated' && firstSaveState?.scope === createScope
    ? firstSaveState : recoveredRequestId
      ? { requestId: recoveredRequestId, message: 'Online save unconfirmed. Check Online library before trying Save online again.' }
      : null;
  const setFirstSave = useCallback(value => {
    firstSaveRef.current = value;
    if (mountedRef.current) setFirstSaveState(value);
  }, []);
  const createProjectRef = useRef(null);
  const projectsByStateRef = useRef(projectsByState);
  projectsByStateRef.current = projectsByState;
  useEffect(() => {
    if (session.status !== 'authenticated' || !librarySettled || session.mustChangePassword) return undefined;
    if (session.role !== 'owner' && session.role !== 'worker') return undefined;
    if (activeRemoteProject || conflict || restoringOnlineProject || !online || hasOnlineCardHandoffDraft()) return undefined;
    // An untouched new project has nothing worth keeping yet.
    if (!(projectLifecycle.editedRevision > 0 || projectLifecycle.restored)) return undefined;
    const projectId = documentRef.current?.id || '';
    if (differentDraftAccount || recoveredRequestId || autoCreatePaused || firstSaveRef.current?.scope === createScope) return undefined;
    // This project is already in the library (opened elsewhere): never make a
    // second copy of it. The owner opens that one instead.
    if (listsArtwork(projectsByStateRef.current, projectId) || firstSaveRef.current?.projectId === projectId) return undefined;
    const auth = captureAuthenticatedSession();
    const timer = setTimeout(() => {
      if (!authenticatedSessionIsCurrent(auth) || documentRef.current?.id !== projectId
        || activeRemoteRef.current || conflictRef.current || hasOnlineCardHandoffDraft()) return;
      if (autoCreateHolds.current || firstSaveRef.current?.scope === createScope) return;
      const title = String(documentRef.current?.name || '').trim() || 'Untitled Project';
      void createProjectRef.current?.(title);
    }, CLOUD_AUTO_CREATE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [activeRemoteProject, authenticatedSessionIsCurrent, autoCreatePaused, captureAuthenticatedSession, conflict, createScope, differentDraftAccount,
    librarySettled, online, projectLifecycle.editedRevision, projectLifecycle.generation, recoveredRequestId,
    projectLifecycle.restored, restoringOnlineProject, session.email, session.mustChangePassword, session.role, session.status, session.username]);

  const associateOpenedProject = useCallback(async (remote, { force = false, canApply, onReplaced } = {}) => {
    const authToken = captureAuthenticatedSession();
    if (!authToken) return { ok: false, reason: 'stale-session' };
    // The discard dialog can outlive the request, its account, or its card.
    // Recheck at the editor commit, after the user answers.
    const operation = openOperationRef.current;
    const stillCurrent = () => operation === openOperationRef.current && authenticatedSessionIsCurrent(authToken)
      && (!canApply || canApply() === true);
    const result = await replaceProject(remote.document, { canApply: stillCurrent, onReplaced, ...(force ? { confirmDiscard: () => true } : {}) });
    if (!result.ok) return result;
    if (!authenticatedSessionIsCurrent(authToken)) {
      // Replacement has already committed. Do not retain the prior cloud
      // association or describe this as an untouched workspace to callers.
      setActiveRemote(null);
      return { ok: false, reason: 'stale-session', replacementCommitted: true, project: remote };
    }
    // The replacement can render before its promise settles. Only the
    // committed marker identifies which revision was actually opened.
    const nextMarker = result.marker;
    setCurrentConflict(null);
    setSyncError(null);
    setActiveRemote(remote, nextMarker);
    markProjectPersisted('cloud', nextMarker);
    setSyncStatus('saved');
    return { ok: true, project: remote, marker: nextMarker };
  }, [authenticatedSessionIsCurrent, captureAuthenticatedSession, markProjectPersisted, replaceProject, setActiveRemote, setCurrentConflict]);
  associateOpenedProjectRef.current = associateOpenedProject;

  // A newer revision of the open project, saved elsewhere, while this tab has
  // nothing unsaved. Re-checked after the read: an edit made meanwhile turns
  // it back into an ordinary conflict.
  const followRemoteRevision = useCallback(async metadata => {
    const authToken = captureAuthenticatedSession();
    if (!authToken || followingRemoteRef.current) return;
    followingRemoteRef.current = true;
    const capturedMarker = projectMarker(lifecycleRef.current);
    try {
      const remote = await client.readProject(metadata.id);
      if (!authenticatedSessionIsCurrent(authToken) || activeRemoteRef.current?.id !== remote.id) return;
      if (remote.revision <= (activeRemoteRef.current?.revision || 0)) return;
      if (conflictRef.current || pendingSaveOperationRef.current || inFlightRef.current
        || markerKey(projectMarker(lifecycleRef.current)) !== markerKey(capturedMarker)) {
        if (!conflictRef.current) {
          setCurrentConflict({
            remoteId: remote.id,
            remoteRevision: remote.revision,
            remoteDocument: structuredClone(remote.document),
            localDocument: structuredClone(documentRef.current),
            reason: 'remote-revision-changed',
          });
          setSyncStatus('conflict');
        }
        return;
      }
      await associateOpenedProject(remote, { force: true });
    } catch (error) {
      if (authenticatedSessionIsCurrent(authToken)) handleLibraryError(error);
    } finally {
      followingRemoteRef.current = false;
    }
  }, [associateOpenedProject, authenticatedSessionIsCurrent, captureAuthenticatedSession, client, handleLibraryError, setCurrentConflict]);
  followRemoteRevisionRef.current = followRemoteRevision;

  const createProject = useCallback(async (title, { separateCopy = false } = {}) => {
    const authToken = captureAuthenticatedSession();
    if (!authToken) return { ok: false, reason: 'stale-session' };
    const cleanTitle = String(title || '').trim();
    if (!cleanTitle) return { ok: false, reason: 'title-required' };
    const priorDraft = firstSaveRef.current?.projectId === draftId && firstSaveRef.current?.principal === principal;
    const previous = firstSaveRef.current?.scope === createScope ? firstSaveRef.current : null;
    if (previous?.pending || previous?.reviewOnly || activeRemoteRef.current) return { ok: false, reason: 'superseded' };
    // A retry after a lost response must spend the same key. An accepted
    // key yields a conflict, never the identity of the project it created.
    const confirmedCopy = separateCopy && previous?.copyRequired;
    const retryKey = (priorDraft && firstSaveRef.current.requestId) || recoveredRequestId;
    const requestId = (!confirmedCopy && retryKey) || mutationRequestId();
    const attempt = { scope: createScope, projectId: draftId, principal, requestId, pending: true };
    setFirstSave(attempt);
    openOperationRef.current += 1;
    const previousMarker = projectMarker(lifecycleRef.current);
    const isCurrent = () => authenticatedSessionIsCurrent(authToken)
      && lifecycleRef.current.generation === previousMarker.generation && documentRef.current?.id === draftId
      && !activeRemoteRef.current;
    let sent = false;
    try {
      if (!previous?.requestId && !confirmedCopy) {
        let lists = projectsByStateRef.current;
        if (!listsArtwork(lists, draftId) && (!librarySettled || priorDraft || recoveredRequestId)) {
          lists = await refreshProjects({ isCurrent });
          if (!isCurrent() || lists.stale) return { ok: false, reason: 'superseded' };
          if (lists.superseded) throw new Error('The library changed while checking this draft.');
        }
        // An embedded ID can refer to several library copies. It warrants
        // review, never an automatic association or a guessed update.
        if (listsArtwork(lists, draftId)) {
          const message = 'This artwork already has an online copy. Open it in Projects or save a separate copy.';
          setFirstSave({ scope: createScope, projectId: draftId, principal, copyRequired: true, message });
          return { ok: false, reason: 'already-listed', error: { message } };
        }
      }
      const titleChanged = documentRef.current.name !== cleanTitle;
      if (titleChanged) setProjectName(cleanTitle);
      const capturedLocalEdit = !titleChanged
        || await waitForLocalEdit(previousMarker, () => documentRef.current.name === cleanTitle);
      if (!authenticatedSessionIsCurrent(authToken)) return { ok: false, reason: 'stale-session' };
      if (!isCurrent()) return { ok: false, reason: 'superseded' };
      if (!capturedLocalEdit) return { ok: false, reason: 'local-state-not-ready' };
      const capturedMarker = projectMarker(lifecycleRef.current);
      const document = structuredClone(documentRef.current);
      document.name = cleanTitle;
      rememberDraftAccount(draftId, principal, attempt.requestId);
      sent = true;
      const created = await client.createProject(
        { title: cleanTitle, project: document },
        { requestId: attempt.requestId, isCurrent },
      );
      if (!authenticatedSessionIsCurrent(authToken)) return { ok: false, reason: 'stale-session' };
      if (!isCurrent()) {
        await refreshProjects();
        return { ok: true, project: created, associated: false };
      }
      setCurrentConflict(null);
      setActiveRemote(created, capturedMarker, document);
      markProjectPersisted('cloud', capturedMarker);
      const currentMarker = projectMarker(lifecycleRef.current);
      if (markerKey(currentMarker) === markerKey(capturedMarker)) setSyncStatus('saved');
      else {
        queuedRef.current = true;
        setSyncStatus('waiting');
        setRefreshTick(value => value + 1);
      }
      setSyncError(null);
      // A list refresh failure cannot undo the acknowledged create.
      await refreshProjects({ acknowledgedId: created.id }).catch(error => {
        if (authenticatedSessionIsCurrent(authToken)) handleLibraryError(error);
      });
      return { ok: true, project: created };
    } catch (error) {
      if (!authenticatedSessionIsCurrent(authToken)) return { ok: false, reason: 'stale-session' };
      if (!isCurrent()) return { ok: false, reason: 'superseded' };
      const normalized = handleLibraryError(error);
      if (isAuthenticationError(normalized)) return { ok: false, error: normalized };
      if (!sent) {
        const message = 'Could not check Online library. Nothing was sent. Try Save online again.';
        setFirstSave({ scope: createScope, projectId: draftId, principal, message });
        return { ok: false, error: { message } };
      }
      const reviewOnly = normalized.code === 'idempotency_conflict';
      const message = reviewOnly
        ? 'An earlier save was accepted. Save newer edits in this browser before opening the copy in Online library.'
        : ['payload_too_large', 'project_media_unavailable'].includes(normalized.code)
          ? normalized.message
          : 'Online save unconfirmed. Check Online library before trying Save online again.';
      const failed = { ...attempt, pending: false, reviewOnly, message };
      setFirstSave(failed);
      // The project may already exist. Refresh the choices, never associate
      // one by name or automatically repeat an uncertain write.
      void refreshProjects({ isCurrent: () => firstSaveRef.current === failed && isCurrent() }).catch(() => {});
      return { ok: false, error: new CloudLibraryError(normalized.code, message, normalized.details) };
    } finally {
      if (firstSaveRef.current === attempt) setFirstSave(null);
    }
  }, [authenticatedSessionIsCurrent, captureAuthenticatedSession, client, createScope, draftId, handleLibraryError, librarySettled, markProjectPersisted, principal, recoveredRequestId, refreshProjects, setActiveRemote, setCurrentConflict, setFirstSave, setProjectName, waitForLocalEdit]);
  createProjectRef.current = createProject;

  const openProject = useCallback(async (projectOrId, options) => {
    const authToken = captureAuthenticatedSession();
    if (!authToken) return { ok: false, reason: 'stale-session' };
    const id = typeof projectOrId === 'string' ? projectOrId : projectOrId.id;
    const operation = ++openOperationRef.current;
    const resumeAutoCreate = pauseAutoCreate();
    // A returning card can finish opening just before this press. Its
    // generation is already committed even if React has not yet rendered it.
    // Use the same live revision as replaceProject's discard check.
    const capturedMarker = projectMarker(readProjectLifecycle());
    const activeEpoch = activeRemoteEpochRef.current;
    try {
      const match = options?.emptyCardProject;
      const read = options?.verifyBeforeApply ? client.readProject(id, { cardSwitch: true }) : client.readProject(id);
      const [remote, lists] = await Promise.all([read, match ? readProjectLists(client) : null]);
      if (!authenticatedSessionIsCurrent(authToken) || operation !== openOperationRef.current) return { ok: false, reason: 'superseded' };
      if (options?.verifyBeforeApply) {
        const verified = await options.verifyBeforeApply(remote);
        if (!authenticatedSessionIsCurrent(authToken) || operation !== openOperationRef.current) return { ok: false, reason: 'superseded' };
        if (!verified) return { ok: false, reason: 'card-project-mismatch' };
        if (!match && options.openInstalledCopy) {
          const sessionCurrent = () => authenticatedSessionIsCurrent(authToken) && !conflictRef.current;
          const beforeReplace = () => sessionCurrent() && operation === openOperationRef.current
            && isProjectLifecycleMarkerCurrent(capturedMarker) && options.canApply?.() === true;
          if (!beforeReplace()) return { ok: false, reason: 'superseded' };
          // Only a settled document in this signed-in workspace can stay open
          // across a change of output. Never infer it from a stored tab hint.
          const online = activeEpoch === activeRemoteEpochRef.current && canUseWorkspaceAssets(sessionRef.current)
            && !hasOnlineCardHandoffDraft() && acknowledgedMarkerRef.current
            && markerKey(acknowledgedMarkerRef.current) === markerKey(capturedMarker)
            ? { active: activeRemoteRef.current, projects: projectsByStateRef.current.active } : null;
          const chosen = await options.openInstalledCopy(remote, beforeReplace, sessionCurrent, online);
          if (chosen) return chosen;
          // An offline layout read can decline the match asynchronously.
          // A superseded switch must not fall through to the cloud drawing.
          if (!beforeReplace()) return { ok: false, reason: 'superseded' };
        }
      }
      const changedDuringRead = !isProjectLifecycleMarkerCurrent(capturedMarker);
      if (match) {
        if (match.id !== id || !verifyEmptyCardProject(match, remote, lists)) {
          return { ok: false, reason: 'card-project-mismatch' };
        }
        const canApply = () => operation === openOperationRef.current && authenticatedSessionIsCurrent(authToken)
          && isProjectLifecycleMarkerCurrent(capturedMarker)
          && options.canApply?.() === true;
        if (!canApply()) return { ok: false, reason: 'precondition-changed' };
        const result = await associateOpenedProject(remote, { force: true, canApply });
        if (result.ok) openOperationRef.current += 1;
        return result;
      }
      if (changedDuringRead && !options?.force) {
        const confirmed = await requestReplacementConfirmation({
          currentName: documentRef.current?.name,
          incomingName: remote.document?.name,
        });
        if (!authenticatedSessionIsCurrent(authToken) || operation !== openOperationRef.current) return { ok: false, reason: 'superseded' };
        if (!confirmed) return { ok: false, reason: 'cancelled' };
        const result = await associateOpenedProject(remote, { force: true, canApply: options?.canApply });
        if (result.ok) openOperationRef.current += 1;
        return result;
      }
      const result = await associateOpenedProject(remote, options);
      if (result.ok) openOperationRef.current += 1;
      return result;
    } catch (error) {
      // This GET failed after the save barrier. Leave the open project's
      // sync status alone and let the switch restore its verified target.
      if (options?.verifyBeforeApply && error?.code === 'card_project_read_timeout') {
        return { ok: false, reason: 'card-read-timeout' };
      }
      const normalized = operation === openOperationRef.current && authenticatedSessionIsCurrent(authToken) ? handleLibraryError(error) : normalizeError(error);
      return { ok: false, error: normalized };
    } finally {
      resumeAutoCreate();
    }
  }, [associateOpenedProject, authenticatedSessionIsCurrent, captureAuthenticatedSession, client, handleLibraryError, isProjectLifecycleMarkerCurrent, pauseAutoCreate, readProjectLifecycle, requestReplacementConfirmation]);

  const openMatchingCardProject = useCallback(async (projectOrId, evidence, {
    expectedRevision,
    beforeMutation,
    currentProjectSaved = false,
  } = {}) => {
    const authToken = captureAuthenticatedSession();
    if (!authToken) return { ok: false, reason: 'stale-session' };
    const id = typeof projectOrId === 'string' ? projectOrId : projectOrId?.id;
    const activeMetadata = projectsByState.active.find(project => project.id === id);
    const isArchived = projectsByState.archived.some(project => project.id === id);
    if (!activeMetadata || isArchived
      || cardProjectId(activeMetadata.embeddedProjectId) !== cardProjectId(evidence?.projectId)) {
      return { ok: false, reason: 'card-project-inactive' };
    }
    const confirmed = currentProjectSaved === true || await requestReplacementConfirmation({
      currentName: documentRef.current?.name,
      incomingName: activeMetadata.title,
    });
    if (!authenticatedSessionIsCurrent(authToken)) return { ok: false, reason: 'stale-session' };
    if (!confirmed) return { ok: false, reason: 'cancelled' };
    const operation = ++openOperationRef.current;
    try {
      const [[active, archived], remote] = await Promise.all([
        readProjectLists(client),
        client.readProject(id),
      ]);
      if (!authenticatedSessionIsCurrent(authToken) || operation !== openOperationRef.current) {
        return { ok: false, reason: 'superseded' };
      }
      const freshMetadata = active.find(project => project.id === id);
      if (!freshMetadata
        || archived.some(project => project.id === id)
        || remote.revision !== expectedRevision
        || remote.revision !== freshMetadata.revision
        || cardProjectId(freshMetadata.embeddedProjectId) !== cardProjectId(evidence?.projectId)
        || cardProjectId(remote.document?.id) !== cardProjectId(evidence?.projectId)
        || !matchesCardProjectEvidence(remote.document, evidence)) {
        return { ok: false, reason: 'card-project-mismatch' };
      }
      try {
        await beforeMutation?.();
      } catch {
        return { ok: false, reason: 'precondition-changed' };
      }
      if (!authenticatedSessionIsCurrent(authToken) || operation !== openOperationRef.current) {
        return { ok: false, reason: 'superseded' };
      }
      const result = await associateOpenedProject(remote, { force: true });
      if (result.ok) openOperationRef.current += 1;
      return result;
    } catch (error) {
      const normalized = operation === openOperationRef.current && authenticatedSessionIsCurrent(authToken)
        ? handleLibraryError(error)
        : normalizeError(error);
      return { ok: false, error: normalized };
    }
  }, [
    associateOpenedProject,
    authenticatedSessionIsCurrent,
    captureAuthenticatedSession,
    client,
    handleLibraryError,
    projectsByState.active,
    projectsByState.archived,
    requestReplacementConfirmation,
  ]);

  const readCardProjectCandidate = useCallback(id => client.readProject(id), [client]);

  const saveNow = useCallback(async ({ expectedRemoteId = '', expectedMarker = null } = {}) => {
    const authToken = captureAuthenticatedSession();
    if (!authToken) return { ok: false, reason: 'stale-session' };
    const marker = projectMarker(lifecycleRef.current);
    const remote = activeRemoteRef.current;
    if (expectedRemoteId && remote?.id !== expectedRemoteId) {
      return { ok: false, reason: 'workspace-changed' };
    }
    if (expectedMarker !== null
      && (!validProjectMarker(expectedMarker) || markerKey(expectedMarker) !== markerKey(marker))) {
      return { ok: false, reason: 'workspace-changed' };
    }
    clearTimeout(saveTimerRef.current);
    if (acknowledgedMarkerRef.current && markerKey(acknowledgedMarkerRef.current) === markerKey(marker) && !hasPendingBinding()) {
      setSyncStatus('saved');
      return { ok: true, project: remote, unchanged: true };
    }
    if (!remote) return { ok: false, reason: 'unassociated' };
    return performSave({
      remoteId: remote.id,
      baseRevision: remote.revision,
      activeRemoteEpoch: activeRemoteEpochRef.current,
      playback: renderedPlaybackRef.current,
      marker,
      document: structuredClone(documentRef.current),
      requestId: mutationRequestId(),
    });
  }, [captureAuthenticatedSession, hasPendingBinding, performSave]);

  // Make the online library hold exactly what is open, then say which revision
  // that is. `marker` is the project marker the caller read when the card
  // write was confirmed: if the project has been edited since, nothing is
  // saved and the answer is workspace-changed, so a revision is never named
  // for content the card does not hold. An autosave already in flight is
  // waited out (saveNow answers `queued`), then the settled state is used.
  const settleOnlineSave = useCallback(async ({ expectedRemoteId, marker }) => {
    let result = { ok: false, reason: 'unassociated' };
    for (let attempt = 0; attempt < 12; attempt += 1) {
      result = await saveNow({ expectedRemoteId, expectedMarker: marker });
      if (result.ok || result.reason !== 'queued') return result;
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    return result;
  }, [saveNow]);

  // A customer's way to open the version the owner sent. The project opens in
  // this browser only: it is not associated with any online project, so
  // nothing autosaves and no save prompt can arise. The marker in its origin
  // is what keeps Studio on the Card screen (lib/artworkSend.js).
  // The lights of an artwork's published version, for the picture in a list.
  // Read once per version while the page is open. A failed read is only a
  // missing picture, so it is never reported and never signs anyone out.
  const artworkPicturesRef = useRef(new Map());
  const readArtworkPicture = useCallback(artwork => {
    const token = captureAuthenticatedSession();
    if (!token || !artwork?.id || !artwork.publishedRevision) return Promise.resolve(null);
    const key = `${artwork.id}:${artwork.publishedRevision}`;
    const pictures = artworkPicturesRef.current;
    if (!pictures.has(key)) {
      pictures.set(key, client.readPublishedArtwork(artwork.id)
        .then(read => projectSummary(read.project))
        .catch(() => { pictures.delete(key); return null; }));
    }
    return pictures.get(key).then(summary => (authenticatedSessionIsCurrent(token) ? summary : null));
  }, [authenticatedSessionIsCurrent, captureAuthenticatedSession, client]);

  // The project an artwork plays, for drawing its lights on a wall. Read once per
  // version while the page is open. A failed read is only a missing drawing.
  const artworkProjectsRef = useRef(new Map());
  const readArtworkProject = useCallback(artwork => {
    const token = captureAuthenticatedSession();
    if (!token || !artwork?.id) return Promise.resolve(null);
    const active = projectsByState.active;
    const allowed = canUseWorkspaceAssets(sessionRef.current);
    const saved = !artwork.publishedRevision && allowed && active.find(project => project.id === artwork.projectId);
    if (!artwork.publishedRevision && !saved) return Promise.resolve(null);
    const key = JSON.stringify([token.epoch, token.principal, artwork.id, artwork.projectId, artwork.publishedRevision, saved?.revision]);
    const held = artworkProjectsRef.current;
    const current = () => authenticatedSessionIsCurrent(token) && (!saved || projectsByStateRef.current.active
      .some(project => project.id === saved.id && project.revision === saved.revision));
    if (!held.has(key)) {
      held.set(key, readWallProject(artwork, { client, active, allowed, current })
        .then(project => { if (!project) held.delete(key); return project; }));
    }
    return held.get(key).then(project => current() ? project : null);
  }, [authenticatedSessionIsCurrent, captureAuthenticatedSession, client, projectsByState.active]);

  const openArtworkReadOnly = useCallback(async (artwork, { canApply } = {}) => {
    const authToken = captureAuthenticatedSession();
    if (!authToken) return { ok: false, reason: 'stale-session' };
    const operation = ++openOperationRef.current;
    const sameOperation = () => authenticatedSessionIsCurrent(authToken) && operation === openOperationRef.current;
    const current = () => sameOperation() && (!canApply || canApply() === true);
    try {
      if (!current()) return { ok: false, reason: 'superseded' };
      const read = await client.readPublishedArtwork(artwork.id);
      if (!current()) return { ok: false, reason: 'superseded' };
      const revision = read.artwork.publishedRevision;
      // A Load authorizes one version for one card. An ordinary Open can
      // still follow the latest version published during the read.
      if (canApply && (read.artwork.id !== artwork.id || read.artwork.cardId !== artwork.cardId
        || revision !== artwork.publishedRevision)) return { ok: false, reason: 'superseded' };
      const document = { ...read.project, origin: readOnlyArtworkOrigin(read.artwork, revision) };
      // Holding another artwork's version has nothing worth asking about.
      const holdingVersion = openOriginRef.current?.kind === ARTWORK_READONLY_KIND;
      const result = await replaceProject(document, {
        confirmDiscard: holdingVersion ? () => true : undefined,
        canApply: current,
      });
      if (!sameOperation() || (!result.ok && !current())) return { ok: false, reason: 'superseded' };
      if (!result.ok) return result;
      setActiveRemote(null);
      setCurrentConflict(null);
      setSyncError(null);
      setSyncStatus('idle');
      const opened = ++openOperationRef.current;
      const stillOpen = () => authenticatedSessionIsCurrent(authToken) && opened === openOperationRef.current;
      return { ok: true, artwork: read.artwork, revision, marker: result.marker, stillOpen };
    } catch (error) {
      const normalized = normalizeError(error);
      if (authenticatedSessionIsCurrent(authToken) && isAuthenticationError(normalized)) demoteSession(normalized);
      return { ok: false, error: normalized };
    }
  }, [authenticatedSessionIsCurrent, captureAuthenticatedSession, client, demoteSession, replaceProject, setActiveRemote, setCurrentConflict]);

  const detachProject = useCallback(() => {
    openOperationRef.current += 1;
    clearTimeout(saveTimerRef.current);
    clearTimeout(retryRef.current);
    setCurrentConflict(null);
    setSyncError(null);
    setActiveRemote(null);
    setSyncStatus('idle');
  }, [setActiveRemote, setCurrentConflict]);

  const renameProject = useCallback(async (project, title) => {
    const authToken = captureAuthenticatedSession();
    if (!authToken) return { ok: false, reason: 'stale-session' };
    const cleanTitle = String(title || '').trim();
    if (!cleanTitle) return { ok: false, reason: 'title-required' };
    const isActive = activeRemoteRef.current?.id === project.id;
    let capturedMarker;
    let opened;
    if (isActive) {
      const previousMarker = projectMarker(lifecycleRef.current);
      const titleChanged = documentRef.current.name !== cleanTitle;
      if (titleChanged) setProjectName(cleanTitle);
      const capturedLocalEdit = !titleChanged
        || await waitForLocalEdit(previousMarker, () => documentRef.current.name === cleanTitle);
      if (!authenticatedSessionIsCurrent(authToken)) return { ok: false, reason: 'stale-session' };
      if (!capturedLocalEdit) return { ok: false, reason: 'local-state-not-ready' };
      capturedMarker = projectMarker(lifecycleRef.current);
      const document = structuredClone(documentRef.current);
      document.name = cleanTitle;
      opened = { ...activeRemoteRef.current, document };
    }
    try {
      clearTimeout(saveTimerRef.current);
      if (!opened) opened = await client.readProject(project.id);
      const updated = await client.updateProject(project.id, {
        baseRevision: opened.revision,
        title: cleanTitle,
        project: { ...opened.document, name: cleanTitle },
      }, { requestId: mutationRequestId(), isCurrent: () => authenticatedSessionIsCurrent(authToken) });
      if (!authenticatedSessionIsCurrent(authToken)) return { ok: false, reason: 'stale-session' };
      if (isActive
        && activeRemoteRef.current?.id === project.id
        && activeRemoteRef.current?.revision === opened.revision
        && lifecycleRef.current.generation === capturedMarker.generation) {
        setActiveRemote(updated, capturedMarker, { ...opened.document, name: cleanTitle });
        markProjectPersisted('cloud', capturedMarker);
        const currentMarker = projectMarker(lifecycleRef.current);
        if (markerKey(currentMarker) === markerKey(capturedMarker)) setSyncStatus('saved');
        else {
          queuedRef.current = true;
          setSyncStatus('waiting');
          setRefreshTick(value => value + 1);
        }
      }
      await refreshProjects();
      return { ok: true, project: updated };
    } catch (error) {
      if (!authenticatedSessionIsCurrent(authToken)) return { ok: false, reason: 'stale-session' };
      const normalized = handleLibraryError(error);
      return { ok: false, error: normalized };
    }
  }, [authenticatedSessionIsCurrent, captureAuthenticatedSession, client, handleLibraryError, markProjectPersisted, refreshProjects, setActiveRemote, setProjectName, waitForLocalEdit]);

  const duplicateProject = useCallback(async (project, title) => {
    const authToken = captureAuthenticatedSession();
    if (!authToken) return { ok: false, reason: 'stale-session' };
    try {
      const duplicate = await client.duplicateProject(project.id, title ? { title } : undefined);
      if (!authenticatedSessionIsCurrent(authToken)) return { ok: false, reason: 'stale-session' };
      await refreshProjects();
      return { ok: true, project: duplicate };
    } catch (error) {
      if (!authenticatedSessionIsCurrent(authToken)) return { ok: false, reason: 'stale-session' };
      const normalized = handleLibraryError(error);
      return { ok: false, error: normalized };
    }
  }, [authenticatedSessionIsCurrent, captureAuthenticatedSession, client, handleLibraryError, refreshProjects]);

  const changeArchiveState = useCallback(async (project, archived) => {
    const authToken = captureAuthenticatedSession();
    if (!authToken) return { ok: false, reason: 'stale-session' };
    try {
      const updated = await client.setArchived(project.id, archived, { baseRevision: project.revision });
      if (!authenticatedSessionIsCurrent(authToken)) return { ok: false, reason: 'stale-session' };
      if (activeRemoteRef.current?.id === updated.id) {
        setActiveRemote(updated, acknowledgedMarkerRef.current);
      }
      await refreshProjects();
      return { ok: true, project: updated };
    } catch (error) {
      if (!authenticatedSessionIsCurrent(authToken)) return { ok: false, reason: 'stale-session' };
      const normalized = handleLibraryError(error);
      return { ok: false, error: normalized };
    }
  }, [authenticatedSessionIsCurrent, captureAuthenticatedSession, client, handleLibraryError, refreshProjects, setActiveRemote]);

  const archiveProject = useCallback(project => changeArchiveState(project, true), [changeArchiveState]);
  const unarchiveProject = useCallback(project => changeArchiveState(project, false), [changeArchiveState]);

  const deleteProject = useCallback(async (project) => {
    const authToken = captureAuthenticatedSession();
    if (!authToken) return { ok: false, reason: 'stale-session' };
    try {
      await client.deleteProject(project.id, { baseRevision: project.revision, confirmation: 'DELETE' });
      if (!authenticatedSessionIsCurrent(authToken)) return { ok: false, reason: 'stale-session' };
      if (activeRemoteRef.current?.id === project.id) setActiveRemote(null);
      await refreshProjects();
      return { ok: true };
    } catch (error) {
      if (!authenticatedSessionIsCurrent(authToken)) return { ok: false, reason: 'stale-session' };
      const normalized = handleLibraryError(error);
      return { ok: false, error: normalized };
    }
  }, [authenticatedSessionIsCurrent, captureAuthenticatedSession, client, handleLibraryError, refreshProjects, setActiveRemote]);

  // Deleted projects wait 30 days. A change here also changes the library list.
  const listDeletedProjects = useCallback(async () => {
    const authToken = captureAuthenticatedSession();
    if (!authToken) return [];
    try {
      const projects = await client.listDeletedProjects();
      return authenticatedSessionIsCurrent(authToken) ? projects : [];
    } catch (error) {
      if (authenticatedSessionIsCurrent(authToken)) handleLibraryError(error);
      return [];
    }
  }, [authenticatedSessionIsCurrent, captureAuthenticatedSession, client, handleLibraryError]);
  const changeDeletedProject = useCallback(async (project, change) => {
    const authToken = captureAuthenticatedSession();
    if (!authToken) return { ok: false, reason: 'stale-session' };
    try {
      await (change === 'put-back' ? client.putBackDeletedProject(project.id) : client.eraseDeletedProject(project.id));
      if (!authenticatedSessionIsCurrent(authToken)) return { ok: false, reason: 'stale-session' };
      await refreshProjects();
      return { ok: true };
    } catch (error) {
      if (!authenticatedSessionIsCurrent(authToken)) return { ok: false, reason: 'stale-session' };
      return { ok: false, error: handleLibraryError(error) };
    }
  }, [authenticatedSessionIsCurrent, captureAuthenticatedSession, client, handleLibraryError, refreshProjects]);

  const listHistory = useCallback(async project => {
    const authToken = captureAuthenticatedSession();
    if (!authToken) return [];
    try {
      const revisions = await client.listRevisions(project.id);
      return authenticatedSessionIsCurrent(authToken) ? revisions : [];
    } catch (error) {
      if (!authenticatedSessionIsCurrent(authToken)) return [];
      throw handleLibraryError(error);
    }
  }, [authenticatedSessionIsCurrent, captureAuthenticatedSession, client, handleLibraryError]);

  const restoreHistory = useCallback(async (project, revision) => {
    const authToken = captureAuthenticatedSession();
    if (!authToken) return { ok: false, reason: 'stale-session' };
    try {
      await client.restoreRevision(project.id, revision, { baseRevision: project.revision });
      if (!authenticatedSessionIsCurrent(authToken)) return { ok: false, reason: 'stale-session' };
      const restored = await client.readProject(project.id);
      if (!authenticatedSessionIsCurrent(authToken)) return { ok: false, reason: 'stale-session' };
      await refreshProjects();
      return associateOpenedProject(restored, { force: true });
    } catch (error) {
      if (!authenticatedSessionIsCurrent(authToken)) return { ok: false, reason: 'stale-session' };
      const normalized = handleLibraryError(error);
      return { ok: false, error: normalized };
    }
  }, [associateOpenedProject, authenticatedSessionIsCurrent, captureAuthenticatedSession, client, handleLibraryError, refreshProjects]);

  const exportProject = useCallback(async project => {
    const authToken = captureAuthenticatedSession();
    if (!authToken) return false;
    try {
      const opened = await client.readProject(project.id);
      const file = await makePortableProject(opened.document);
      if (!authenticatedSessionIsCurrent(authToken)) return false;
      // The network read completes after the click's transient user activation;
      // use the deterministic anchor path instead of reopening a native picker.
      return downloadJsonFile(canonicalProjectFileName(opened.title), file, { preferPicker: false });
    } catch (error) {
      if (!authenticatedSessionIsCurrent(authToken)) return false;
      handleLibraryError(error);
      return false;
    }
  }, [authenticatedSessionIsCurrent, captureAuthenticatedSession, client, handleLibraryError]);

  // Hold both import routes from the file read through the list refresh.
  // Import never opens a project or changes the active save destination.
  const importRef = useRef(null);
  const importProjects = useCallback(async ({ batch = false, candidate } = {}) => {
    const auth = captureAuthenticatedSession();
    const stale = { ok: false, reason: 'stale-session' };
    if (!auth) return stale;
    if (importRef.current) return { ok: false, error: { message: 'An import is already in progress.' } };
    importRef.current = auth;
    const resume = pauseAutoCreate();
    const isCurrent = () => authenticatedSessionIsCurrent(auth);
    try {
      const claimedIds = batch ? readClaimedBrowserProjectIds() : null;
      let source = candidate;
      if (!batch && typeof candidate === 'function') {
        try { source = await candidate(); } catch { return { ok: false, reason: 'invalid' }; }
        if (!isCurrent()) return stale;
      }
      if (!batch && isLibraryBackup(source)) return { ok: false, reason: 'invalid' };
      const records = batch ? listProjectLibraryRecords().filter(record => !claimedIds.has(record.id)) : [{ project: source }];
      const entries = records.flatMap(record => {
        const project = migrateProject(record.project);
        return project ? [{ project, title: record.name || project.name || 'Imported project', recordId: record.id }] : [];
      });
      if (!batch && !entries.length) return { ok: false, reason: 'invalid' };
      const result = await importOnlineProjects(entries, {
        batch, isCurrent,
        readLists: () => readProjectLists(client),
        confirmCopies: message => window.confirm(message),
        // Only restore a file's recordings after the worker chooses to import.
        prepare: batch ? null : async entry => {
          const restored = migrateProject(await restoreOnlineProjectMedia(source));
          return { ...restored, id: entry.project.id };
        },
        create: (payload, options) => client.createProject(payload, options),
        onCreated: batch ? record => {
          const claimed = readClaimedBrowserProjectIds();
          claimed.add(record.recordId);
          writeClaimedBrowserProjectIds(claimed);
          setBrowserClaimRevision(value => value + 1);
        } : null,
        onFailure: error => !isAuthenticationError(handleLibraryError(error)),
      });
      if (!isCurrent()) return stale;
      if (!batch && result.skipped) {
        return { ok: false, reason: 'already-listed', error: { message: 'Import skipped. The existing online project is unchanged.' } };
      }
      if (result.imported) {
        // A failed list refresh must not turn an acknowledged create into a
        // failed import and invite an immediate second upload.
        await refreshProjects({ isCurrent }).catch(error => { if (isCurrent()) handleLibraryError(error); });
      }
      if (!isCurrent()) return stale;
      return { ...result, ok: true, rejected: result.rejected + records.length - entries.length };
    } catch (error) {
      if (!isCurrent()) return stale;
      return { ok: false, error: handleLibraryError(error) };
    } finally {
      importRef.current = null;
      resume();
    }
  }, [authenticatedSessionIsCurrent, captureAuthenticatedSession, client, handleLibraryError, pauseAutoCreate, refreshProjects]);
  const importProject = useCallback(candidate => importProjects({ candidate }), [importProjects]);
  const claimBrowserProjects = useCallback(() => importProjects({ batch: true }), [importProjects]);

  const exportMaster = useCallback(async () => {
    const authToken = captureAuthenticatedSession();
    if (!authToken) return { ok: false, reason: 'cancelled' };
    try {
      const backup = await readFullBackup(client);
      if (!authenticatedSessionIsCurrent(authToken)) return { ok: false, reason: 'cancelled' };
      const saved = await downloadTextFile(canonicalLibraryBackupFileName(new Date()), JSON.stringify(backup), {
        type: 'application/json',
        preferPicker: false,
      });
      if (!saved) return { ok: false, error: { message: 'This browser could not save the backup file. Try again.' } };
      noteFullBackup();
      return { ok: true, missing: backup.missing.length };
    } catch (error) {
      if (!authenticatedSessionIsCurrent(authToken)) return { ok: false, reason: 'cancelled' };
      return { ok: false, error: handleLibraryError(error) };
    }
  }, [authenticatedSessionIsCurrent, captureAuthenticatedSession, client, handleLibraryError]);

  const restoreMaster = useCallback(async candidate => {
    const authToken = captureAuthenticatedSession();
    if (!authToken) return { ok: false, reason: 'stale-session' };
    const full = isFullBackup(candidate);
    if (!full && !isLibraryBackup(candidate)) return { ok: false, reason: 'invalid' };
    try {
      const summary = full ? await restoreFullBackup(client, candidate) : await client.restoreBackup(candidate);
      if (!authenticatedSessionIsCurrent(authToken)) return { ok: false, reason: 'stale-session' };
      const [, assetsResult] = await Promise.all([
        refreshProjects(),
        loadWorkspaceAssets({ force: true, replaceLocal: true }),
      ]);
      if (!assetsResult?.ok) {
        return { ok: false, reason: assetsResult?.reason || 'asset-refresh', error: assetsResult?.error };
      }
      return { ok: true, full, summary };
    } catch (error) {
      if (!authenticatedSessionIsCurrent(authToken)) return { ok: false, reason: 'stale-session' };
      const normalized = handleLibraryError(error);
      return { ok: false, error: normalized };
    }
  }, [authenticatedSessionIsCurrent, captureAuthenticatedSession, client, handleLibraryError, loadWorkspaceAssets, refreshProjects]);

  const resolveWorkspaceAssetConflict = useCallback(async action => {
    const authToken = captureAuthenticatedSession();
    if (!workspaceSessionIsCurrent(authToken) || !canUseWorkspaceAssets(sessionRef.current)) return { ok: false, reason: 'stale-session' };
    const currentConflict = workspaceAssets.conflict;
    if (!currentConflict || workspaceAssetConflictsRef.current.get(currentConflict.kind) !== currentConflict) {
      return { ok: false, reason: 'no-conflict' };
    }
    if (action !== 'keep-both') return { ok: false, reason: 'unknown-action' };
    try {
      const snapshot = readWorkspaceAssets();
      const localValue = workspaceAssetValue(snapshot, currentConflict.kind);
      const mergedValue = mergeWorkspaceAssetConflict(
        currentConflict.kind,
        currentConflict.remote.value,
        localValue,
      );
      const mergedSnapshot = applyWorkspaceAssetValue(snapshot, currentConflict.kind, mergedValue);
      writeWorkspaceAssets(mergedSnapshot, undefined, { dispatch: false });
      workspaceAssetHeadsRef.current[currentConflict.kind] = {
        revision: currentConflict.remote.revision,
        valueHash: canonicalJson(currentConflict.remote.value),
      };
      writeWorkspaceAssetHeads(workspaceAssetHeadsRef.current);
      workspaceAssetConflictsRef.current.delete(currentConflict.kind);
      const remainingOperations = (pendingWorkspaceAssetOperationsRef.current || [])
        .filter(operation => operation.kind !== currentConflict.kind);
      pendingWorkspaceAssetOperationsRef.current = remainingOperations.length ? remainingOperations : null;
      publishWorkspaceAssetConflicts({ status: 'pending', error: null });
      setWorkspaceAssets(current => ({ ...current, generation: current.generation + 1 }));
      return performWorkspaceAssetSync();
    } catch (error) {
      if (!authenticatedSessionIsCurrent(authToken)) return { ok: false, reason: 'stale-session' };
      const normalized = normalizeError(error);
      setWorkspaceAssetStatus({ status: 'error', error: normalized });
      return { ok: false, reason: normalized.state, error: normalized };
    }
  }, [authenticatedSessionIsCurrent, captureAuthenticatedSession, performWorkspaceAssetSync, publishWorkspaceAssetConflicts, setWorkspaceAssetStatus, workspaceAssets.conflict, workspaceSessionIsCurrent]);


  const resolveConflict = useCallback(async action => {
    const currentConflict = conflict;
    if (!currentConflict) return { ok: false, reason: 'no-conflict' };
    // An Art Owner can edit the assigned draft but cannot create a second
    // online project. Keep an independent browser record for that action
    // and before replacing anyone's unsent edits with the online version.
    if (action === 'open-latest' || (action === 'save-copy' && sessionRef.current.role === 'customer')) {
      const auth = captureAuthenticatedSession();
      const operation = ++openOperationRef.current;
      const marker = markerKey(projectMarker(lifecycleRef.current));
      const current = () => authenticatedSessionIsCurrent(auth) && conflictRef.current === currentConflict
        && operation === openOperationRef.current && activeRemoteRef.current?.id === currentConflict.remoteId;
      const unchanged = () => markerKey(projectMarker(lifecycleRef.current)) === marker;
      const changed = () => ({ ok: false, error: new CloudLibraryError('edits_changed',
        'Your edits changed while Studio was working. Review them before opening the online version.') });
      const failed = () => ({ ok: false, error: new CloudLibraryError('copy_failed',
        'Studio could not save a browser copy. Your edits are still open. Check browser storage and try again.') });
      let latest;
      if (action === 'open-latest') {
        try {
          latest = await client.readProject(currentConflict.remoteId);
        } catch (error) {
          return current() ? { ok: false, error: handleLibraryError(error) } : { ok: false, reason: 'superseded' };
        }
        if (latest?.id !== currentConflict.remoteId) return { ok: false, reason: 'superseded' };
      }
      if (!current()) return { ok: false, reason: 'superseded' };
      if (!unchanged()) return changed();
      try {
        return await navigator.locks.request(PROJECT_LIBRARY_SAVE_LOCK, { mode: 'exclusive', ifAvailable: true }, lock => {
          if (!current()) return { ok: false, reason: 'superseded' };
          if (!unchanged()) return changed();
          if (!lock || isProjectLibrarySaveBlocked()) return failed();
          // This copy must never take over the active browser save target.
          // Reuse a previous copy only after checking its entire saved record.
          let copy = conflictCopyRef.current;
          if (copy?.marker !== marker || !sameProjectLibraryRecordSnapshot(copy.snapshot,
            readProjectLibraryRecordSnapshot(copy.snapshot.recordId))) {
            const records = listProjectLibraryRecords();
            if (records.length >= PROJECT_LIBRARY_LIMIT) {
              return { ok: false, error: new CloudLibraryError('library_full',
                'The browser library is full. Your edits are still open. Make room for a copy before opening the online version.') };
            }
            const local = structuredClone(documentRef.current);
            local.id = createProjectId();
            local.name = `${local.name || 'Untitled Project'} copy`;
            const record = createProjectLibraryRecord(local);
            if (records.some(item => item.id === record.id)) return failed();
            saveProjectLibraryRecord(record);
            const snapshot = readProjectLibraryRecordSnapshot(record.id);
            if (!sameProjectLibraryRecordSnapshot({ recordId: record.id, record: JSON.parse(JSON.stringify(record)) }, snapshot)) return failed();
            copy = { marker, snapshot };
            conflictCopyRef.current = copy;
          }
          if (!latest) return { ok: true, copyName: copy.snapshot.record.name };
          return associateOpenedProject(latest, { force: true, canApply: () => current() && unchanged() });
        });
      } catch {
        return failed();
      }
    }
    if (action === 'save-copy') {
      const authToken = captureAuthenticatedSession();
      if (!authToken) return { ok: false, reason: 'stale-session' };
      const capturedMarker = projectMarker(lifecycleRef.current);
      try {
        const localDocument = structuredClone(documentRef.current || currentConflict.localDocument);
        localDocument.id = createProjectId();
        localDocument.name = `${localDocument.name || projectName || 'Untitled Project'} copy`;
        const created = await client.createProject(
          { title: localDocument.name, project: localDocument },
          { requestId: mutationRequestId(), isCurrent: () => authenticatedSessionIsCurrent(authToken) },
        );
        if (!authenticatedSessionIsCurrent(authToken)) return { ok: false, reason: 'stale-session' };
        setCurrentConflict(null);
        await refreshProjects();
        if (markerKey(projectMarker(lifecycleRef.current)) === markerKey(capturedMarker)) {
          await associateOpenedProject({ ...created, document: localDocument }, { force: true });
        }
        return { ok: true, project: created };
      } catch (error) {
        if (!authenticatedSessionIsCurrent(authToken)) return { ok: false, reason: 'stale-session' };
        const normalized = handleLibraryError(error);
        return { ok: false, error: normalized };
      }
    }
    return { ok: false, reason: 'unknown-action' };
  }, [associateOpenedProject, authenticatedSessionIsCurrent, captureAuthenticatedSession, client, conflict, handleLibraryError, projectName, refreshProjects, setCurrentConflict]);

  // Preload the device list once for the quick switcher and card tabs. Keep
  // account-specific filtering separate from this browser's full list.
  const browserEpoch = authEpochRef.current;
  const readRecentBrowserProjects = useMemo(() => createRecentProjectReader(() =>
    mountedRef.current && sessionRef.current === session && authEpochRef.current === browserEpoch), [session, browserEpoch]);
  const recentBrowserProjects = readRecentBrowserProjects();
  const claims = JSON.stringify([...readClaimedBrowserProjectIds()]);
  const browserProjects = useMemo(() => {
    const claimed = new Set(JSON.parse(claims));
    return recentBrowserProjects.filter(record => !claimed.has(record.id));
  }, [recentBrowserProjects, claims]);
  const login = useCallback(async credentials => {
    const loginEpoch = beginAuthTransition();
    try {
      const identity = await client.login(credentials);
      if (!authEpochIsCurrent(loginEpoch)) return { ok: false, reason: 'stale-session' };
      beginAuthTransition();
      const next = {
        status: identity.mustChangePassword ? 'password-change' : 'loading',
        ...identity,
        error: null,
      };
      sessionRef.current = next;
      setSession(next);
      if (!identity.mustChangePassword) await loadSession();
      return { ok: true, session: identity };
    } catch (error) {
      if (!authEpochIsCurrent(loginEpoch)) return { ok: false, reason: 'stale-session' };
      const normalized = normalizeError(error);
      if (isAuthenticationError(normalized) && sessionRef.current.status === 'authenticated') demoteSession(normalized);
      return { ok: false, error: normalized };
    }
  }, [authEpochIsCurrent, beginAuthTransition, client, demoteSession, loadSession]);

  const bootstrapOwner = useCallback(async input => {
    let authEpoch = beginAuthTransition();
    try {
      await client.bootstrapOwner(input);
      if (!authEpochIsCurrent(authEpoch)) return { ok: false, reason: 'stale-session' };
      const identity = await client.login({ username: input.username, password: input.temporaryPassword });
      if (!authEpochIsCurrent(authEpoch)) return { ok: false, reason: 'stale-session' };
      authEpoch = beginAuthTransition();
      const next = { status: 'password-change', ...identity, error: null };
      sessionRef.current = next;
      setSession(next);
      return { ok: true, session: identity };
    } catch (error) {
      if (!authEpochIsCurrent(authEpoch)) return { ok: false, reason: 'stale-session' };
      return { ok: false, error: normalizeError(error) };
    }
  }, [authEpochIsCurrent, beginAuthTransition, client]);

  const changePassword = useCallback(async password => {
    let authEpoch = beginAuthTransition();
    try {
      await client.changePassword(password);
      if (!authEpochIsCurrent(authEpoch)) return { ok: false, reason: 'stale-session' };
      authEpoch = beginAuthTransition();
      await loadSession();
      return { ok: true };
    } catch (error) {
      if (!authEpochIsCurrent(authEpoch)) return { ok: false, reason: 'stale-session' };
      const normalized = normalizeError(error);
      if (isAuthenticationError(normalized)) demoteSession(normalized);
      return { ok: false, error: normalized };
    }
  }, [authEpochIsCurrent, beginAuthTransition, client, demoteSession, loadSession]);

  const logout = useCallback(async ({ all = false } = {}) => {
    const logoutEpoch = beginAuthTransition();
    try {
      await client.logout({ all });
    } catch (error) {
      if (!authEpochIsCurrent(logoutEpoch)) return { ok: false, reason: 'stale-session' };
      // A gateway can return a sign-in page without clearing our cookies.
      // Only the explicit loggedOut receipt confirms a successful sign out.
      pauseChangedAccount(sessionRef.current.username, 'sign-out');
      announceAccountChange();
      return { ok: false, error: normalizeError(error) };
    }
    if (!authEpochIsCurrent(logoutEpoch)) return { ok: false, reason: 'stale-session' };
    stopAccountSync();
    const signedOut = { status: 'unauthenticated', username: '', displayName: '', role: null, error: null };
    sessionRef.current = signedOut;
    setSession(signedOut);
    announceAccountChange();
    return { ok: true };
  }, [authEpochIsCurrent, beginAuthTransition, client, pauseChangedAccount, stopAccountSync]);

  const prepareAccountChange = useCallback(() => {
    if (restoringOnlineProject || inFlightRef.current || firstSaveRef.current?.pending
      || workspaceAssetInFlightRef.current || !window.dispatchEvent(new Event(BEFORE_ACCOUNT_CHANGE, { cancelable: true }))) {
      throw new CloudLibraryError('unsafe_to_switch', 'Finish the current save or card operation before switching accounts.');
    }
    if (saveBeforeStudioReload() !== true) {
      throw new CloudLibraryError('unsafe_to_switch', 'Studio could not save a safety copy. Keep this tab open and check for a newer draft or full browser storage.');
    }
    protectLocalDraft();
  }, [protectLocalDraft, restoringOnlineProject, saveBeforeStudioReload]);

  // Finishing project restoration changes the switch guard. It does not
  // change the saved accounts or warrant a second read during sign-out.
  const listSavedAccounts = useCallback(() => client.listSavedAccounts(), [client]);
  const savedAccounts = useMemo(() => ({
    list: listSavedAccounts,
    verifyFailed(expected) {
      pauseChangedAccount(expected === '-' ? '' : expected, 'sign-in');
      announceAccountChange();
    },
    forget: username => client.forgetSavedAccount(username),
    async remember() {
      prepareAccountChange();
      await client.rememberAccount();
    },
    async activate(username) {
      prepareAccountChange();
      const epoch = beginAuthTransition();
      try {
        await client.switchAccount(username);
      } catch (error) {
        if (authEpochIsCurrent(epoch)) {
          // An interrupted switch might have set the cookie before the
          // connection failed. Pause until the operator checks the account.
          if (error.code === 'network_error' || error.code === 'invalid_response' || error.status >= 500) {
            pauseChangedAccount(sessionRef.current.username, 'switch');
            announceAccountChange();
          } else setLibrarySettled(true);
        }
        throw error;
      }
      if (!authEpochIsCurrent(epoch)) return;
      stopAccountSync();
      announceAccountChange();
      await loadSession({ expectedUsername: username });
    },
    async afterSignIn(result) {
      stopAccountSync();
      await loadSession(result);
    },
  }), [authEpochIsCurrent, beginAuthTransition, client, listSavedAccounts, loadSession, pauseChangedAccount, prepareAccountChange, stopAccountSync]);

  const accountAction = useCallback(async action => {
    const authToken = captureAuthenticatedSession();
    if (!authToken) return { ok: false, reason: 'stale-session' };
    try {
      const value = await action();
      if (!authenticatedSessionIsCurrent(authToken)) return { ok: false, reason: 'stale-session' };
      return { ok: true, value };
    } catch (error) {
      if (!authenticatedSessionIsCurrent(authToken)) return { ok: false, reason: 'stale-session' };
      const normalized = normalizeError(error);
      if (isAuthenticationError(normalized)) demoteSession(normalized);
      return { ok: false, error: normalized };
    }
  }, [authenticatedSessionIsCurrent, captureAuthenticatedSession, demoteSession]);

  const artworkState = useArtworks({ client, session, run: accountAction });
  const listAccounts = useCallback(() => accountAction(() => client.listAccounts()), [accountAction, client]);
  const listAccessRequests = useCallback(() => accountAction(() => client.listAccessRequests()), [accountAction, client]);
  const listAccessLinks = useCallback(() => accountAction(() => client.listAccessLinks()), [accountAction, client]);
  const createAccessLink = useCallback(() => accountAction(() => client.createAccessLink()), [accountAction, client]);
  const cancelAccessLink = useCallback(id => accountAction(() => client.cancelAccessLink(id)), [accountAction, client]);
  const decideAccessRequest = useCallback((id, decision) => accountAction(() => client.decideAccessRequest(id, decision)), [accountAction, client]);
  const createAccount = useCallback(input => accountAction(() => client.createAccount(input)), [accountAction, client]);
  const resetAccountPassword = useCallback((id, password) => accountAction(() => client.resetAccountPassword(id, password)), [accountAction, client]);
  const setAccountStatus = useCallback((id, status) => accountAction(() => client.setAccountStatus(id, status)), [accountAction, client]);
  const setAccountRole = useCallback((id, role) => accountAction(() => client.setAccountRole(id, role)), [accountAction, client]);
  const listAssignments = useCallback(id => accountAction(() => client.listAssignments(id)), [accountAction, client]);
  const assignProject = useCallback((id, projectId) => accountAction(() => client.assignProject(id, projectId)), [accountAction, client]);
  const unassignProject = useCallback((id, projectId) => accountAction(() => client.unassignProject(id, projectId)), [accountAction, client]);
  const listProjectDrafts = useCallback(async project => {
    return accountAction(async () => {
      const drafts = await client.listProjectDrafts(project.id);
      // A Studio Admin can review projects without reading the account directory.
      // Older deployments do not include reviewer labels with their drafts.
      const missingNames = drafts.some(draft => !draft.customerDisplayName);
      const accounts = missingNames && sessionRef.current.role === 'owner' ? await client.listAccounts() : [];
      const byId = new Map(accounts.map(account => [account.id, account]));
      return drafts.map(draft => ({
        ...draft,
        customer: draft.customerDisplayName
          ? { displayName: draft.customerDisplayName }
          : byId.get(draft.draftOwnerAccountId) || null,
      }));
    });
  }, [accountAction, client]);
  const promoteDraft = useCallback(async (official, draft) => {
    const result = await accountAction(() => client.promoteDraft(draft.id, {
      officialBaseRevision: official.revision,
      draftBaseRevision: draft.revision,
    }));
    if (result.ok) await refreshProjects();
    return result;
  }, [accountAction, client, refreshProjects]);

  const createProjectShare = useCallback(project => accountAction(() => client.createProjectShare(project.id)), [accountAction, client]);
  const revokeProjectShare = useCallback((project, shareId) => accountAction(() => client.revokeProjectShare(project.id, shareId)), [accountAction, client]);
  // Opens the recipient's own copy of a shared project. The share link never
  // reaches the original: the copy is a separate project the visitor owns.
  const redeemShare = useCallback(async token => {
    const result = await accountAction(() => client.redeemShare(token));
    if (!result.ok) return result;
    await refreshProjects();
    const opened = await openProject(result.value.project.id);
    return opened.ok
      ? { ok: true, project: result.value.project, created: result.value.created }
      : { ok: false, reason: opened.reason || 'open-failed', error: opened.error, project: result.value.project };
  }, [accountAction, client, openProject, refreshProjects]);

  // /api/library/login only finishes the secure-library step for an owner who is
  // already signed in (status 'access-required'); a signed-out owner got a bare
  // 401 there. Anyone else starts at Google sign-in, which creates the session.
  const signIn = useCallback(() => {
    if (session.status !== 'access-required') return beginStudioGoogleSignIn(flushProjectAutosave, '');
    flushProjectAutosave();
    // Home is not part of where to come back to: the screen underneath is.
    const returnTo = `${window.location.pathname}${window.location.search}${withoutHome(window.location.hash)}`;
    window.location.assign(`/api/library/login?returnTo=${encodeURIComponent(returnTo)}`);
    return true;
  }, [flushProjectAutosave, session.status]);
  const syncState = useMemo(() => ({
    status: syncStatus,
    label: syncLabel(syncStatus),
    error: syncError,
    conflict,
    online,
  }), [conflict, online, syncError, syncStatus]);

  const stageOnlineHandoffAssociation = useCallback(projectId => {
    try {
      const remote = activeRemoteRef.current;
      const session = sessionRef.current;
      const saved = readActiveRemoteAssociation();
      const acknowledged = acknowledgedMarkerRef.current;
      const currentMarker = projectMarker(lifecycleRef.current);
      const sameWorkspace = remote?.document?.id === projectId || (
        !remote?.document && acknowledged?.generation === currentMarker.generation && documentRef.current?.id === projectId
      );
      const association = session.status === 'authenticated' && remote?.id && sameWorkspace
        ? {
          id: remote.id,
          revision: remote.revision,
          projectId,
          principal: authenticatedPrincipal(session),
          syncedDigests: [...new Set([
            ...(saved?.id === remote.id ? saved.syncedDigests : []),
            ...(remote.document ? [documentDigest(remote.document)] : []),
          ])].slice(-SYNCED_DIGEST_LIMIT),
        }
        : (session.status === 'unauthenticated' && saved?.signedOut && saved.principal && saved.projectId === projectId ? saved : null);
      const text = association ? JSON.stringify(association) : null;
      if (text) sessionStorage.setItem(HANDOFF_REMOTE_KEY, text);
      else sessionStorage.removeItem(HANDOFF_REMOTE_KEY);
      return sessionStorage.getItem(HANDOFF_REMOTE_KEY) === text;
    } catch {
      return false;
    }
  }, []);

  const value = useMemo(() => ({
    stageOnlineHandoffAssociation,
    session,
    sessionCheckFailed: session.status === 'error' && libraryReadUnavailable(session.error),
    projects: [...listedProjects.active, ...listedProjects.archived],
    activeProjects: listedProjects.active,
    archivedProjects: listedProjects.archived,
    librarySettled,
    activeRemoteProject,
    restoringOnlineProject,
    differentDraftAccount,
    firstSave,
    pauseAutoCreate,
    syncState,
    workspaceAssets,
    browserProjects,
    recentBrowserProjects,
    readRecentBrowserProjects,
    ...artworkState,
    cards: accountCardList,
    cardsLoaded,
    saveCard: saveAccountCard,
    forgetCard: forgetAccountCard,
    renameCard: renameAccountCard,
    login,
    logout,
    savedAccounts,
    bootstrapOwner,
    changePassword,
    listAccounts,
    listAccessRequests,
    listAccessLinks,
    createAccessLink,
    cancelAccessLink,
    decideAccessRequest,
    createAccount,
    resetAccountPassword,
    setAccountStatus,
    setAccountRole,
    listAssignments,
    assignProject,
    unassignProject,
    listProjectDrafts,
    promoteDraft,
    createProjectShare,
    revokeProjectShare,
    redeemShare,
    signIn,
    retrySession: loadSession,
    refreshProjects,
    createProject,
    openProject,
    readCardProjectCandidate,
    openMatchingCardProject,
    saveNow,
    capturePatternInstall,
    settleOnlineSave,
    openArtworkReadOnly,
    readArtworkPicture,
    readArtworkProject,
    detachProject,
    renameProject,
    duplicateProject,
    archiveProject,
    unarchiveProject,
    deleteProject,
    listHistory,
    restoreHistory,
    exportProject,
    importProject,
    exportMaster,
    restoreMaster,
    listDeletedProjects,
    changeDeletedProject,
    resolveWorkspaceAssetConflict,
    claimBrowserProjects,
    resolveConflict,
  }), [
    accountAction, accountCardList, cardsLoaded, activeRemoteProject, artworkState, archiveProject, assignProject, bootstrapOwner, browserProjects,
    recentBrowserProjects, readRecentBrowserProjects,
    changePassword, claimBrowserProjects, createAccount, createProject, deleteProject, duplicateProject,
    exportMaster, listDeletedProjects, changeDeletedProject, exportProject, importProject, listAccounts, listAccessRequests, decideAccessRequest, listAssignments, listHistory, listProjectDrafts, login, logout, savedAccounts,
    listAccessLinks, createAccessLink, cancelAccessLink,
    detachProject, loadSession, openMatchingCardProject, openProject, listedProjects, readCardProjectCandidate, refreshProjects, renameProject, resolveConflict,
    promoteDraft, createProjectShare, revokeProjectShare, redeemShare, resetAccountPassword, resolveWorkspaceAssetConflict, restoreHistory, restoreMaster,
    differentDraftAccount, firstSave, pauseAutoCreate, librarySettled, restoringOnlineProject, saveNow, capturePatternInstall, settleOnlineSave, openArtworkReadOnly, readArtworkPicture, readArtworkProject, saveAccountCard, forgetAccountCard, renameAccountCard,
    session, setAccountRole, setAccountStatus, signIn, stageOnlineHandoffAssociation, syncState, unarchiveProject, unassignProject, workspaceAssets,
  ]);

  return <CloudLibraryContext.Provider value={value}>{children}</CloudLibraryContext.Provider>;
}

export function useCloudLibrary() {
  const value = useContext(CloudLibraryContext);
  if (!value) throw new Error('useCloudLibrary must be used inside CloudLibraryProvider.');
  return value;
}

/** Like useCloudLibrary, but null outside the provider (small panels and tests render without it). */
export function useOptionalCloudLibrary() {
  return useContext(CloudLibraryContext);
}
