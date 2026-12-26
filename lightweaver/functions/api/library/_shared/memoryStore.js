import { canManageStudio } from '../../../../src/lib/studioAccess.js';
import { publicOwnerSet } from './ownerSets.js';
import { isOwnCheckId, OWN_CHECKS_MAX, publicCheckResult } from './pieceChecks.js';
import { projectSummary, readProjectSummary } from '../../../../src/lib/projectSummary.js';
import { createLibraryBackup } from './backup.js';
import { createDailyChecks } from './dailyCheckService.js';
import { createProjectId } from '../../../../src/lib/projectModel.js';
import {
  SHARE_ACTIVE_LIMIT,
  SHARE_LIFETIME_MS,
  SHARE_REDEEM_LIMIT,
  SHARE_REDEEM_WINDOW_MS,
  copyDocumentForShare,
  hashShareToken,
  newShareToken,
  publicShare,
} from './projectShares.js';
import {
  compareArtworks,
  compareByName,
  publicArtworkFromRow,
  publicArtworkGrantFromRow,
  publicPlaceFromRow,
  nextPlaceLinkPayload,
  placeLinkRefusal,
  publicPlaceLink,
  publicSceneFromRow,
  SCENES_PER_PLACE,
  sceneForViewer,
  sceneNameKey,
  REGISTRY_CODE,
} from './artworks.js';
import { publicLinkFromRow } from './artworkLinks.js';
import {
  ACCOUNT_CARD_LIMIT,
  accountKeyOf,
  validateAccountCardId,
} from './accountCards.js';
import {
  DEFAULT_MAX_BACKUP_BYTES,
  boundCardIdOf,
  boundCardRevisionOf,
  validateBaseRevision,
  validateMasterBackup,
  validatePortableProject,
  restoredProjectTitle,
  validateProjectTitle,
  validateWorkspaceAsset,
} from './validation.js';

const DEFAULT_MAX_BYTES = 2 * 1024 * 1024;

export class LibraryStoreError extends Error {
  constructor(code, message, status) {
    super(message);
    this.name = 'LibraryStoreError';
    this.code = code;
    this.status = status;
  }
}

function clone(value) {
  return structuredClone(value);
}

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

async function contentDetails(value) {
  const text = canonicalJson(value);
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const hash = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
  return { hash, bytes: bytes.byteLength };
}

function editor(actor) {
  return typeof actor?.email === 'string' ? actor.email : 'unknown';
}

function publicMetadata(record, { redactAudit = false } = {}) {
  const head = record.revisions?.find(item => item.revision === record.revision)?.document;
  const metadata = {
    id: record.id,
    embeddedProjectId: record.embeddedProjectId,
    title: record.title,
    archived: record.archived,
    revision: record.revision,
    hash: record.hash,
    bytes: record.bytes,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    boundCardId: boundCardIdOf(head),
    boundCardRevision: boundCardRevisionOf(head),
    summary: head ? readProjectSummary(projectSummary(head)) : null,
  };
  if (!redactAudit) {
    metadata.createdBy = record.createdBy;
    metadata.lastEditor = record.lastEditor;
  }
  if (record.draftOfProjectId) {
    metadata.draftOfProjectId = record.draftOfProjectId;
    metadata.draftOwnerAccountId = record.draftOwnerAccountId;
    metadata.officialTitle = record.officialTitle;
  }
  return metadata;
}

function publicRevision(revision, { redactAudit = false } = {}) {
  const result = {
    revision: revision.revision,
    archived: revision.archived,
    hash: revision.hash,
    bytes: revision.bytes,
    createdAt: revision.createdAt,
  };
  if (!redactAudit) result.editor = revision.editor;
  return result;
}

export function createMemoryLibraryStore(seed = {}) {
  const projects = new Map();
  const assets = new Map();
  const assignments = new Map();
  const accountCards = new Map();
  const shares = new Map();
  const places = new Map();
  const artworks = new Map();
  const artworkGrants = new Map();
  const artworkLinks = new Map();
  const ownChecks = new Map();
  const artworkChecks = new Map();
  const ownerSets = new Map();
  const placeScenes = new Map();
  const placeLinks = new Map();
  const dailyChecks = new Map();
  const builds = new Map();
  const placeRounds = new Map();
  const shareRedeems = new Map();
  const usedIdempotencyKeys = new Set(seed.idempotencyKeys || []);
  let mutationTail = Promise.resolve();
  const maxBytes = seed.maxBytes || DEFAULT_MAX_BYTES;
  const now = typeof seed.now === 'function' ? seed.now : () => new Date().toISOString();

  function timestamp() {
    const value = now();
    return typeof value === 'string' ? value : new Date(value).toISOString();
  }

  function requireProject(id) {
    const record = projects.get(id);
    if (!record) throw new LibraryStoreError('not_found', 'The requested project was not found.', 404);
    return record;
  }

  function assignmentKey(customerId, projectId) {
    return `${customerId}\u0000${projectId}`;
  }

  function role(identity) {
    return identity?.role;
  }

  function requireSharedRole(identity) {
    if (role(identity) !== 'owner' && role(identity) !== 'worker') {
      throw new LibraryStoreError('forbidden', 'This library operation is not allowed.', 403);
    }
  }

  // A worker may add places and artworks. Changing or removing them stays owner only.
  function requireCanAdd(identity) {
    if (role(identity) !== 'owner' && role(identity) !== 'worker') {
      throw new LibraryStoreError('forbidden', 'Only an owner or a worker may add places and artworks.', 403);
    }
  }

  function requireStudioManager(identity) {
    if (!canManageStudio(identity)) {
      throw new LibraryStoreError('forbidden', 'Only an Owner or Studio Admin may perform this operation.', 403);
    }
  }

  function protectAccess(actor, protectedRecord) {
    if (actor.role !== 'owner' && protectedRecord) {
      throw new LibraryStoreError('owner_access_required', 'Only an Owner may change access.', 403);
    }
  }

  function requireOwner(identity, { native = false } = {}) {
    if (role(identity) !== 'owner' || (native && typeof identity?.accountId !== 'string')) {
      throw new LibraryStoreError('forbidden', 'Only a native owner may perform this operation.', 403);
    }
  }

  function customerCanRead(record, identity) {
    return role(identity) === 'customer'
      && record.draftOwnerAccountId === identity.accountId
      && assignments.has(assignmentKey(identity.accountId, record.draftOfProjectId));
  }

  function requireVisibleProject(id, identity, capability = 'read') {
    const record = requireProject(id);
    if (record.hidden) throw new LibraryStoreError('not_found', 'The requested project was not found.', 404);
    if (!record.draftOfProjectId) {
      if (role(identity) === 'owner' || role(identity) === 'worker') return record;
      throw new LibraryStoreError('not_found', 'The requested project was not found.', 404);
    }
    if (canManageStudio(identity) && (capability === 'read' || capability === 'history' || capability === 'delete')) {
      return record;
    }
    if (customerCanRead(record, identity)
      && (capability === 'read' || capability === 'history' || capability === 'update')) {
      return record;
    }
    if (canManageStudio(identity) || customerCanRead(record, identity)) {
      throw new LibraryStoreError('forbidden', 'This project operation is not allowed.', 403);
    }
    throw new LibraryStoreError('not_found', 'The requested project was not found.', 404);
  }

  function requireUnusedKey(idempotencyKey) {
    if (typeof idempotencyKey !== 'string' || !idempotencyKey) {
      throw new LibraryStoreError('invalid_request', 'An idempotency key is required.', 400);
    }
    if (usedIdempotencyKeys.has(idempotencyKey)) {
      throw new LibraryStoreError('idempotency_conflict', 'The idempotency key was already accepted.', 409);
    }
  }

  function acceptKey(idempotencyKey) {
    usedIdempotencyKeys.add(idempotencyKey);
  }

  function requireHead(record, baseRevision) {
    validateBaseRevision(baseRevision);
    if (record.revision !== baseRevision) {
      throw new LibraryStoreError('revision_conflict', 'The project changed since it was opened.', 409);
    }
  }

  function uniqueRestoredTitle(title) {
    const occupied = new Set([...projects.values()].map(record => record.title.toLocaleLowerCase()));
    if (!occupied.has(title.toLocaleLowerCase())) return title;
    let index = 1;
    while (true) {
      const suffix = index === 1 ? ' (restored)' : ` (restored ${index})`;
      const candidate = `${title.slice(0, Math.max(1, 160 - suffix.length))}${suffix}`;
      if (!occupied.has(candidate.toLocaleLowerCase())) return candidate;
      index += 1;
    }
  }

  function serializeMutation(operation) {
    const result = mutationTail.then(operation, operation);
    mutationTail = result.then(() => undefined, () => undefined);
    return result;
  }

  async function makeRevision(revision, document, actor, {
    createdAt = timestamp(),
    archived = false,
  } = {}) {
    const normalized = validatePortableProject(document, { maxBytes });
    const details = await contentDetails(normalized);
    return {
      revision,
      archived,
      document: normalized,
      ...details,
      createdAt,
      editor: editor(actor),
    };
  }

  async function listProjects({ state = 'active', identity } = {}) {
    const archived = state === 'archived';
    return [...projects.values()]
      .filter(record => {
        if (record.archived !== archived || record.hidden) return false;
        if (role(identity) === 'customer') return customerCanRead(record, identity);
        if (role(identity) === 'owner' || role(identity) === 'worker') return !record.draftOfProjectId;
        return false;
      })
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt) || left.id.localeCompare(right.id))
      .map(record => publicMetadata(record, { redactAudit: role(identity) === 'customer' }));
  }

  async function createProject({ title, project, actor, idempotencyKey }) {
    requireSharedRole(actor);
    requireUnusedKey(idempotencyKey);
    const cleanTitle = validateProjectTitle(title);
    const document = validatePortableProject(project, { maxBytes });
    const id = crypto.randomUUID();
    const createdAt = timestamp();
    const revision = await makeRevision(1, document, actor, { createdAt });
    const record = {
      id,
      embeddedProjectId: revision.document.id,
      title: cleanTitle,
      archived: false,
      revision: 1,
      hash: revision.hash,
      bytes: revision.bytes,
      createdAt,
      updatedAt: createdAt,
      createdBy: editor(actor),
      lastEditor: editor(actor),
      revisions: [revision],
    };
    projects.set(id, record);
    acceptKey(idempotencyKey);
    return publicMetadata(record);
  }

  async function readProject({ id, identity }) {
    const record = requireVisibleProject(id, identity);
    const head = record.revisions.find(item => item.revision === record.revision);
    return {
      ...publicMetadata(record, { redactAudit: role(identity) === 'customer' }),
      document: clone(head.document),
    };
  }

  async function updateProject({ id, title, project, baseRevision, actor, idempotencyKey }) {
    requireUnusedKey(idempotencyKey);
    const record = requireVisibleProject(id, actor, 'update');
    requireHead(record, baseRevision);
    const cleanTitle = title === undefined ? record.title : validateProjectTitle(title);
    const document = validatePortableProject(project, { maxBytes });
    if (document.id !== record.embeddedProjectId) {
      throw new LibraryStoreError('invalid_project', 'An update cannot change the embedded project identity.', 400);
    }
    const nextRevision = record.revision + 1;
    const revision = await makeRevision(nextRevision, document, actor, { archived: record.archived });
    record.revisions.push(revision);
    record.title = cleanTitle;
    record.revision = nextRevision;
    record.hash = revision.hash;
    record.bytes = revision.bytes;
    record.updatedAt = revision.createdAt;
    record.lastEditor = editor(actor);
    acceptKey(idempotencyKey);
    return publicMetadata(record, { redactAudit: role(actor) === 'customer' });
  }

  async function duplicateProject({ id, title, actor, idempotencyKey }) {
    requireSharedRole(actor);
    requireUnusedKey(idempotencyKey);
    const source = requireVisibleProject(id, actor);
    if (source.draftOfProjectId) {
      throw new LibraryStoreError('forbidden', 'Customer drafts cannot be duplicated.', 403);
    }
    const cleanTitle = validateProjectTitle(title || `${source.title} Copy`);
    const head = source.revisions.find(item => item.revision === source.revision);
    const document = clone(head.document);
    document.id = `lwproj-${crypto.randomUUID()}`;
    document.name = cleanTitle;
    delete document.cardBinding; // a copy is not on the card yet
    const remoteId = crypto.randomUUID();
    const createdAt = timestamp();
    const revision = await makeRevision(1, document, actor, { createdAt });
    const record = {
      id: remoteId,
      embeddedProjectId: revision.document.id,
      title: cleanTitle,
      archived: false,
      revision: 1,
      hash: revision.hash,
      bytes: revision.bytes,
      createdAt,
      updatedAt: createdAt,
      createdBy: editor(actor),
      lastEditor: editor(actor),
      revisions: [revision],
    };
    projects.set(remoteId, record);
    acceptKey(idempotencyKey);
    return publicMetadata(record);
  }

  async function setArchived({ id, archived, baseRevision, actor, idempotencyKey }) {
    requireSharedRole(actor);
    requireUnusedKey(idempotencyKey);
    const record = requireVisibleProject(id, actor, 'update');
    requireHead(record, baseRevision);
    const nextArchived = archived === true;
    const head = record.revisions.find(item => item.revision === record.revision);
    const revision = await makeRevision(record.revision + 1, head.document, actor, {
      archived: nextArchived,
    });
    record.revisions.push(revision);
    record.archived = nextArchived;
    record.revision = revision.revision;
    record.hash = revision.hash;
    record.bytes = revision.bytes;
    record.updatedAt = revision.createdAt;
    record.lastEditor = editor(actor);
    acceptKey(idempotencyKey);
    return publicMetadata(record);
  }

  async function deleteProject({ id, baseRevision, actor, idempotencyKey }) {
    requireStudioManager(actor);
    requireUnusedKey(idempotencyKey);
    const record = requireVisibleProject(id, actor, 'delete');
    requireHead(record, baseRevision);
    protectAccess(actor, record.draftOfProjectId
      || [...projects.values()].some(draft => draft.draftOfProjectId === id)
      || [...shares.values()].some(share => share.projectId === id && !share.revokedAt && share.expiresAt > timestamp()));
    if ([...artworks.values()].some(artwork => artwork.projectId === id)) {
      throw new LibraryStoreError('project_in_use', 'An artwork still uses this project.', 409);
    }
    if (record.draftOfProjectId) {
      assignments.delete(assignmentKey(record.draftOwnerAccountId, record.draftOfProjectId));
      projects.delete(id);
    } else {
      const kept = new Set();
      for (const draft of [...projects.values()]) {
        if (draft.draftOfProjectId !== id) continue;
        if (draft.shareId) kept.add(draft.draftOwnerAccountId);
        else projects.delete(draft.id);
      }
      for (const key of [...assignments.keys()]) {
        if (key.endsWith(`\u0000${id}`) && !kept.has(key.split('\u0000')[0])) assignments.delete(key);
      }
      for (const share of [...shares.values()]) {
        if (share.projectId === id) shares.delete(share.id);
      }
      // Copies made from a share link belong to their owners. The original stays hidden.
      if (kept.size) record.hidden = true;
      else projects.delete(id);
    }
    acceptKey(idempotencyKey);
    return { deleted: true };
  }

  async function listRevisions({ id, identity }) {
    return requireVisibleProject(id, identity, 'history').revisions
      .slice()
      .sort((left, right) => right.revision - left.revision)
      .map(revision => publicRevision(revision, { redactAudit: role(identity) === 'customer' }));
  }

  async function restoreRevision({ id, revision, baseRevision, actor, idempotencyKey }) {
    requireUnusedKey(idempotencyKey);
    const record = requireVisibleProject(id, actor, 'update');
    requireHead(record, baseRevision);
    const source = record.revisions.find(item => item.revision === revision);
    if (!source) throw new LibraryStoreError('revision_not_found', 'The requested revision was not found.', 404);
    const next = await makeRevision(record.revision + 1, source.document, actor, {
      archived: record.archived,
    });
    record.revisions.push(next);
    record.title = restoredProjectTitle(source.document, record.title);
    record.revision = next.revision;
    record.hash = next.hash;
    record.bytes = next.bytes;
    record.updatedAt = next.createdAt;
    record.lastEditor = editor(actor);
    acceptKey(idempotencyKey);
    return publicMetadata(record, { redactAudit: role(actor) === 'customer' });
  }

  async function readAsset({ kind, identity }) {
    requireSharedRole(identity);
    const record = assets.get(kind);
    if (!record) throw new LibraryStoreError('not_found', 'The requested workspace asset was not found.', 404);
    const head = record.revisions.find(item => item.revision === record.revision);
    return {
      kind,
      revision: record.revision,
      hash: head.hash,
      bytes: head.bytes,
      updatedAt: head.createdAt,
      lastEditor: head.editor,
      value: clone(head.value),
    };
  }

  async function writeAsset({ kind, value, baseRevision, actor, idempotencyKey }) {
    requireSharedRole(actor);
    requireUnusedKey(idempotencyKey);
    validateBaseRevision(baseRevision);
    const normalized = validateWorkspaceAsset(kind, value, { maxBytes });
    const record = assets.get(kind);
    const currentRevision = record?.revision || 0;
    if (baseRevision !== currentRevision) {
      throw new LibraryStoreError('revision_conflict', 'The workspace asset changed since it was opened.', 409);
    }
    const details = await contentDetails(normalized);
    const next = {
      revision: currentRevision + 1,
      value: normalized,
      ...details,
      createdAt: timestamp(),
      editor: editor(actor),
    };
    if (record) {
      record.revision = next.revision;
      record.revisions.push(next);
    } else {
      assets.set(kind, { kind, revision: 1, revisions: [next] });
    }
    acceptKey(idempotencyKey);
    return readAsset({ kind, identity: actor });
  }

  async function exportBackup({ exportedAt = timestamp(), identity } = {}) {
    requireSharedRole(identity);
    const backedUpProjects = [...projects.values()].filter(record => !record.draftOfProjectId).map(record => ({
      id: record.id,
      title: record.title,
      archived: record.archived,
      currentRevision: record.revision,
      revisions: record.revisions.map(revision => ({
        revision: revision.revision,
        archived: revision.archived,
        createdAt: revision.createdAt,
        document: clone(revision.document),
      })),
    }));
    const workspaceAssets = [...assets.values()].map(record => ({
      kind: record.kind,
      currentRevision: record.revision,
      revisions: record.revisions.map(revision => ({
        revision: revision.revision,
        createdAt: revision.createdAt,
        value: clone(revision.value),
      })),
    }));
    return createLibraryBackup({ exportedAt, projects: backedUpProjects, workspaceAssets });
  }

  async function importBackup({ backup, actor, idempotencyKey }) {
    requireSharedRole(actor);
    requireUnusedKey(idempotencyKey);
    const normalized = validateMasterBackup(backup, {
      maxBackupBytes: DEFAULT_MAX_BACKUP_BYTES,
      maxEntryBytes: maxBytes,
    });
    const occupiedRemoteIds = new Set(projects.keys());
    const occupiedEmbeddedIds = new Set([...projects.values()].map(record => record.embeddedProjectId));
    const plans = [];

    for (const project of normalized.projects) {
      const remoteCollision = occupiedRemoteIds.has(project.id);
      const sourceHead = project.revisions.find(item => item.revision === project.currentRevision);
      const embeddedCollision = occupiedEmbeddedIds.has(sourceHead.document.id);
      const id = remoteCollision ? crypto.randomUUID() : project.id;
      const embeddedProjectId = embeddedCollision ? `lwproj-${crypto.randomUUID()}` : sourceHead.document.id;
      const title = remoteCollision || embeddedCollision
        ? uniqueRestoredTitle(project.title)
        : validateProjectTitle(project.title);
      const importedRevisions = [];
      for (const sourceRevision of project.revisions.slice().sort((a, b) => a.revision - b.revision)) {
        const document = clone(sourceRevision.document);
        document.id = embeddedProjectId;
        const importedRevision = await makeRevision(
          sourceRevision.revision,
          document,
          actor,
          {
            createdAt: sourceRevision.createdAt || timestamp(),
            archived: sourceRevision.archived,
          },
        );
        importedRevisions.push(importedRevision);
      }
      const head = importedRevisions.find(item => item.revision === project.currentRevision);
      plans.push({
        id,
        embeddedProjectId,
        title,
        archived: project.archived,
        revision: project.currentRevision,
        hash: head.hash,
        bytes: head.bytes,
        createdAt: importedRevisions[0].createdAt,
        updatedAt: head.createdAt,
        createdBy: editor(actor),
        lastEditor: editor(actor),
        revisions: importedRevisions,
      });
      occupiedRemoteIds.add(id);
      occupiedEmbeddedIds.add(embeddedProjectId);
    }

    const assetPlans = [];
    for (const source of normalized.workspaceAssets) {
      const existing = assets.get(source.kind);
      const offset = existing?.revision || 0;
      const revisions = [];
      for (const sourceRevision of source.revisions.slice().sort((a, b) => a.revision - b.revision)) {
        const value = validateWorkspaceAsset(source.kind, sourceRevision.value, { maxBytes });
        revisions.push({
          revision: offset + revisions.length + 1,
          value,
          ...(await contentDetails(value)),
          createdAt: sourceRevision.createdAt || timestamp(),
          editor: editor(actor),
        });
      }
      assetPlans.push({ kind: source.kind, existing, revisions });
    }

    for (const record of plans) projects.set(record.id, record);
    for (const plan of assetPlans) {
      if (plan.existing) {
        plan.existing.revisions.push(...plan.revisions);
        plan.existing.revision = plan.revisions.at(-1).revision;
      } else {
        assets.set(plan.kind, {
          kind: plan.kind,
          revision: plan.revisions.at(-1).revision,
          revisions: plan.revisions,
        });
      }
    }
    acceptKey(idempotencyKey);
    return { projectsCreated: plans.length, assetsCreated: assetPlans.length };
  }

  function requireCustomerAccount(account) {
    if (!account || account.role !== 'customer' || account.status !== 'active') {
      throw new LibraryStoreError('invalid_assignment', 'Assignments require an active customer account.', 400);
    }
    return account;
  }

  function requireAccountReference(account) {
    if (!account || typeof account.id !== 'string' || !account.id) {
      throw new LibraryStoreError('invalid_assignment', 'An existing account is required.', 400);
    }
    return account;
  }

  function draftFor(customerId, officialId) {
    return [...projects.values()].find(record => (
      record.draftOfProjectId === officialId
      && record.draftOwnerAccountId === customerId
    ));
  }

  function publicAssignment(customerId, official, draft) {
    draft.officialTitle = official.title;
    return {
      customerId,
      projectId: official.id,
      draftProjectId: draft.id,
      assignedAt: assignments.get(assignmentKey(customerId, official.id)).createdAt,
      project: publicMetadata(draft),
    };
  }

  async function assignCustomerProject({ targetAccount, projectId, actor, idempotencyKey }) {
    requireOwner(actor, { native: true });
    requireUnusedKey(idempotencyKey);
    const customer = requireCustomerAccount(targetAccount);
    const official = requireProject(projectId);
    if (official.draftOfProjectId) {
      throw new LibraryStoreError('not_found', 'The requested project was not found.', 404);
    }
    let draft = draftFor(customer.id, official.id);
    const created = !draft;
    if (!draft) {
      const head = official.revisions.find(item => item.revision === official.revision);
      const createdAt = timestamp();
      const revision = await makeRevision(1, head.document, actor, { createdAt });
      draft = {
        id: crypto.randomUUID(),
        embeddedProjectId: revision.document.id,
        title: official.title,
        archived: false,
        revision: 1,
        hash: revision.hash,
        bytes: revision.bytes,
        createdAt,
        updatedAt: createdAt,
        createdBy: editor(actor),
        lastEditor: editor(actor),
        draftOfProjectId: official.id,
        draftOwnerAccountId: customer.id,
        officialTitle: official.title,
        revisions: [revision],
      };
      projects.set(draft.id, draft);
    }
    const key = assignmentKey(customer.id, official.id);
    if (!assignments.has(key)) assignments.set(key, { createdAt: timestamp() });
    acceptKey(idempotencyKey);
    return { assignment: publicAssignment(customer.id, official, draft), created };
  }

  async function unassignCustomerProject({ targetAccount, projectId, actor, idempotencyKey }) {
    requireOwner(actor, { native: true });
    requireUnusedKey(idempotencyKey);
    const customer = requireAccountReference(targetAccount);
    const official = requireProject(projectId);
    if (official.draftOfProjectId) {
      throw new LibraryStoreError('not_found', 'The requested project was not found.', 404);
    }
    assignments.delete(assignmentKey(customer.id, official.id));
    acceptKey(idempotencyKey);
    return { unassigned: true };
  }

  async function listCustomerAssignments({ targetAccount, identity }) {
    requireOwner(identity, { native: true });
    const customer = requireAccountReference(targetAccount);
    const results = [];
    for (const [key] of assignments) {
      const [customerId, projectId] = key.split('\u0000');
      if (customerId !== customer.id) continue;
      const official = projects.get(projectId);
      const draft = draftFor(customer.id, projectId);
      if (official && draft) results.push(publicAssignment(customer.id, official, draft));
    }
    return results.sort((left, right) => left.projectId.localeCompare(right.projectId));
  }

  async function listProjectDrafts({ officialId, identity }) {
    requireStudioManager(identity);
    const official = requireProject(officialId);
    if (official.draftOfProjectId) {
      throw new LibraryStoreError('not_found', 'The requested project was not found.', 404);
    }
    return [...projects.values()]
      .filter(record => record.draftOfProjectId === official.id && !record.shareId)
      .map(record => {
        record.officialTitle = official.title;
        return publicMetadata(record);
      })
      .sort((left, right) => left.id.localeCompare(right.id));
  }

  async function promoteDraft({
    draftId,
    officialBaseRevision,
    draftBaseRevision,
    actor,
    idempotencyKey,
  }) {
    requireStudioManager(actor);
    requireUnusedKey(idempotencyKey);
    const draft = requireProject(draftId);
    if (!draft.draftOfProjectId) {
      throw new LibraryStoreError('not_found', 'The requested project was not found.', 404);
    }
    if (draft.shareId) {
      throw new LibraryStoreError('forbidden', 'A copy made from a share link never flows back into the original.', 403);
    }
    requireHead(draft, draftBaseRevision);
    const official = requireProject(draft.draftOfProjectId);
    requireHead(official, officialBaseRevision);
    const draftHead = draft.revisions.find(item => item.revision === draft.revision);
    const document = clone(draftHead.document);
    document.id = official.embeddedProjectId;
    document.name = official.title;
    return updateProject({
      id: official.id,
      title: official.title,
      project: document,
      baseRevision: officialBaseRevision,
      actor,
      idempotencyKey,
    });
  }

  function officialForShare(id) {
    const record = requireProject(id);
    if (record.draftOfProjectId) {
      throw new LibraryStoreError('not_found', 'The requested project was not found.', 404);
    }
    return record;
  }

  async function createProjectShare({ id, actor }) {
    requireSharedRole(actor);
    const official = officialForShare(id);
    const token = newShareToken();
    const createdAt = timestamp();
    const activeLinks = [...shares.values()].filter(item => (
      item.projectId === official.id && !item.revokedAt && item.expiresAt > createdAt
    )).length;
    if (activeLinks >= SHARE_ACTIVE_LIMIT) {
      throw new LibraryStoreError('share_limit', 'This project already has 20 active share links. Turn one off first.', 409);
    }
    const share = {
      id: crypto.randomUUID(),
      tokenHash: await hashShareToken(token),
      projectId: official.id,
      revision: official.revision,
      createdBy: editor(actor),
      createdAt,
      expiresAt: new Date(Date.parse(createdAt) + SHARE_LIFETIME_MS).toISOString(),
      revokedAt: null,
      redeemCount: 0,
    };
    shares.set(share.id, share);
    return { token, share: publicShare(share, createdAt) };
  }

  async function listProjectShares({ id, identity }) {
    requireSharedRole(identity);
    const official = officialForShare(id);
    const nowIso = timestamp();
    return [...shares.values()]
      .filter(share => share.projectId === official.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id))
      .map(share => publicShare(share, nowIso));
  }

  async function revokeProjectShare({ id, shareId, identity }) {
    requireSharedRole(identity);
    const official = officialForShare(id);
    const share = shares.get(shareId);
    if (!share || share.projectId !== official.id) {
      throw new LibraryStoreError('not_found', 'The requested share link was not found.', 404);
    }
    const revokedAt = timestamp();
    if (!share.revokedAt) share.revokedAt = revokedAt;
    return publicShare(share, revokedAt);
  }

  function publicShareCopy(record) {
    const copy = publicMetadata(record, { redactAudit: true });
    delete copy.draftOfProjectId;
    delete copy.draftOwnerAccountId;
    delete copy.officialTitle;
    return copy;
  }

  async function redeemProjectShare({ token, identity, actor }) {
    if (role(identity) !== 'customer' || typeof identity.accountId !== 'string') {
      throw new LibraryStoreError('forbidden', 'Sign in with your own Google account to open a shared copy.', 403);
    }
    const nowMs = Date.parse(timestamp());
    const bucket = shareRedeems.get(identity.accountId);
    if (!bucket || bucket.resetsAt <= nowMs) {
      shareRedeems.set(identity.accountId, { count: 1, resetsAt: nowMs + SHARE_REDEEM_WINDOW_MS });
    } else if (bucket.count >= SHARE_REDEEM_LIMIT) {
      throw new LibraryStoreError('rate_limited', 'Too many share link attempts. Try again in a few minutes.', 429);
    } else {
      bucket.count += 1;
    }
    const unavailable = () => new LibraryStoreError('share_unavailable', 'This share link is not available.', 404);
    const tokenHash = await hashShareToken(token);
    const redeemedAt = timestamp();
    const share = [...shares.values()].find(item => item.tokenHash === tokenHash);
    const official = share && projects.get(share.projectId);
    if (!share || share.revokedAt || share.expiresAt <= redeemedAt
      || !official || official.draftOfProjectId) throw unavailable();
    const existing = draftFor(identity.accountId, official.id);
    if (existing) return { project: publicShareCopy(existing), created: false };
    const source = official.revisions.find(item => item.revision === share.revision);
    if (!source) throw unavailable();
    const revision = await makeRevision(
      1,
      copyDocumentForShare(source.document, createProjectId()),
      actor,
      { createdAt: redeemedAt },
    );
    const draft = {
      id: crypto.randomUUID(),
      embeddedProjectId: revision.document.id,
      title: official.title,
      archived: false,
      revision: 1,
      hash: revision.hash,
      bytes: revision.bytes,
      createdAt: redeemedAt,
      updatedAt: redeemedAt,
      createdBy: editor(actor),
      lastEditor: editor(actor),
      draftOfProjectId: official.id,
      draftOwnerAccountId: identity.accountId,
      officialTitle: official.title,
      shareId: share.id,
      revisions: [revision],
    };
    projects.set(draft.id, draft);
    assignments.set(assignmentKey(identity.accountId, official.id), { createdAt: redeemedAt });
    share.redeemCount += 1;
    return { project: publicShareCopy(draft), created: true };
  }

  function requireAccountKey(identity) {
    const key = accountKeyOf(identity);
    if (!key) throw new LibraryStoreError('forbidden', 'This library operation is not allowed.', 403);
    return key;
  }

  function accountCardRows(accountKey) {
    return [...(accountCards.get(accountKey)?.values() || [])]
      .sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt) || a.cardId.localeCompare(b.cardId));
  }

  async function listAccountCards({ identity }) {
    return clone(accountCardRows(requireAccountKey(identity)).slice(0, ACCOUNT_CARD_LIMIT));
  }

  async function saveAccountCard({ identity, cardId, card }) {
    const accountKey = requireAccountKey(identity);
    validateAccountCardId(cardId);
    const seenAt = timestamp();
    if (!accountCards.has(accountKey)) accountCards.set(accountKey, new Map());
    const own = accountCards.get(accountKey);
    own.set(cardId, { cardId, ...card, lastSeenAt: seenAt, createdAt: own.get(cardId)?.createdAt || seenAt });
    for (const stale of accountCardRows(accountKey).slice(ACCOUNT_CARD_LIMIT)) own.delete(stale.cardId);
    return own.has(cardId) ? clone(own.get(cardId)) : null;
  }

  async function forgetAccountCard({ identity, cardId }) {
    const accountKey = requireAccountKey(identity);
    validateAccountCardId(cardId);
    accountCards.get(accountKey)?.delete(cardId);
    return { forgotten: true };
  }

  // ---- Places, artworks and who may see them ------------------------------

  function storeError(code, message, status) {
    return new LibraryStoreError(code, message, status);
  }

  function notFound() {
    return storeError('not_found', 'The requested library record was not found.', 404);
  }

  function grantCovers(grant, artwork) {
    return grant.artworkId === artwork.id || grant.placeId === artwork.placeId;
  }

  function keepsPlate(artwork, identity) {
    return Boolean(artwork.registryCode)
      && Array.isArray(identity?.keptPlateCodes)
      && identity.keptPlateCodes.some(code => REGISTRY_CODE.test(code) && code === artwork.registryCode);
  }

  function canSeeArtwork(artwork, identity) {
    if (role(identity) === 'owner' || role(identity) === 'worker') return true;
    if (role(identity) !== 'customer' || typeof identity?.accountId !== 'string' || !identity.accountId) return false;
    if (keepsPlate(artwork, identity)) return true;
    return [...artworkGrants.values()].some(grant => grant.accountId === identity.accountId && grantCovers(grant, artwork));
  }

  function canSeePlace(place, identity) {
    if (role(identity) === 'owner' || role(identity) === 'worker') return true;
    if (role(identity) !== 'customer' || typeof identity?.accountId !== 'string' || !identity.accountId) return false;
    if ([...artworks.values()].some(artwork => artwork.placeId === place.id && keepsPlate(artwork, identity))) return true;
    return [...artworkGrants.values()].some(grant => grant.accountId === identity.accountId && (
      grant.placeId === place.id
      || (grant.artworkId && artworks.get(grant.artworkId)?.placeId === place.id)
    ));
  }

  function visibleArtwork(id, identity) {
    const artwork = artworks.get(id);
    if (!artwork || !canSeeArtwork(artwork, identity)) throw notFound();
    return artwork;
  }

  function visiblePlace(id, identity) {
    const place = places.get(id);
    if (!place || !canSeePlace(place, identity)) throw notFound();
    return place;
  }

  function requireOfficialProject(id) {
    const record = projects.get(id);
    if (!record || record.hidden || record.draftOfProjectId) throw notFound();
    return record;
  }

  function requireCardFree(cardId, exceptArtworkId = null) {
    if (!cardId) return;
    for (const artwork of artworks.values()) {
      if (artwork.cardId === cardId && artwork.id !== exceptArtworkId) {
        throw storeError('card_in_use', 'That card already belongs to another artwork.', 409);
      }
    }
  }

  function requirePlateFree(registryCode, exceptArtworkId = null) {
    if (!registryCode) return;
    for (const artwork of artworks.values()) {
      if (artwork.registryCode === registryCode && artwork.id !== exceptArtworkId) {
        throw storeError('plate_in_use', 'That plate already belongs to another artwork.', 409);
      }
    }
  }

  function artworkRow(artwork) {
    const project = projects.get(artwork.projectId);
    const check = dailyChecks.get(artwork.id) || {};
    const build = builds.get(artwork.id) || {};
    return {
      id: artwork.id,
      name: artwork.name,
      place_id: artwork.placeId,
      position: artwork.position,
      project_id: artwork.projectId,
      project_title: project?.title,
      card_id: artwork.cardId,
      registry_code: artwork.registryCode,
      published_revision: artwork.publishedRevision,
      published_at: artwork.publishedAt,
      published_by: artwork.publishedBy,
      installed_revision: artwork.installedRevision,
      installed_at: artwork.installedAt,
      firmware_version: artwork.firmwareVersion,
      build_number: artwork.buildNumber,
      card_hostname: artwork.cardHostname,
      card_address: artwork.cardAddress,
      plug_note: artwork.plugNote,
      seen_at: artwork.seenAt,
      latest_revision: project?.revision,
      resume: artwork.resume,
      token_hash: check.tokenHash,
      token_card_id: check.cardId,
      turned_on_at: check.turnedOnAt,
      software: check.software,
      daily_state: check.state,
      owner_set_version: ownerSets.get(artwork.id)?.version || 0,
      build_project_id: build.projectId,
      build_revision: build.revision,
      build_owner_set_version: build.ownerSetVersion,
      build_evidence_key: build.evidenceKey,
      build_document_id: build.documentId,
      build_fingerprint: build.fingerprint,
      build_wiring: build.wiring,
      build_problem: build.problem,
      linked_payload: placeLinks.get(artwork.placeId)?.payload,
      round_payload: placeRounds.get(artwork.placeId),
    };
  }

  const daily = createDailyChecks({
    fail: (code, message, status) => { throw storeError(code, message, status); },
    nowMs: () => Date.parse(timestamp()),
    async rowsOfPlace({ tokenHash, id }) {
      const own = [...artworks.values()].find(item => (tokenHash ? dailyChecks.get(item.id)?.tokenHash === tokenHash : item.id === id));
      return own ? [...artworks.values()].filter(item => item.placeId === own.placeId).map(artworkRow) : [];
    },
    readBuild: async id => builds.get(id) || null,
    readEvidence: async id => JSON.parse(dailyChecks.get(id)?.evidence || 'null'),
    async saveCheck({ id, tokenHash, state, evidence, seen }) {
      const check = dailyChecks.get(id);
      if (check?.tokenHash === tokenHash) Object.assign(check, { state: JSON.stringify(state), evidence: JSON.stringify(evidence) });
      noteReport(artworks.get(id), seen);
    },
    async saveRound({ placeId, before, payload }) {
      if ((placeRounds.get(placeId) ?? null) !== before) return false;
      placeRounds.set(placeId, payload);
      return true;
    },
    async saveBuild({ id, projectId, build }) { builds.set(id, { ...build, projectId }); },
    async saveToken({ id, cardId, tokenHash, idempotencyKey }) {
      requireUnusedKey(idempotencyKey);
      dailyChecks.set(id, { tokenHash, cardId, turnedOnAt: timestamp(), state: '{}', evidence: null, software: dailyChecks.get(id)?.software });
      acceptKey(idempotencyKey);
    },
    async clearToken({ id, idempotencyKey }) {
      requireUnusedKey(idempotencyKey);
      dailyChecks.delete(id);
      acceptKey(idempotencyKey);
    },
    async saveSoftware({ id, software, idempotencyKey }) {
      requireUnusedKey(idempotencyKey);
      if (dailyChecks.has(id)) dailyChecks.get(id).software = software ? JSON.stringify(software) : null;
      acceptKey(idempotencyKey);
    },
  });

  async function publicArtworks(list, identity) {
    const isCustomer = role(identity) === 'customer';
    const rows = list.map(artworkRow);
    const views = await daily.views(rows, { isCustomer });
    return rows.map(row => publicArtworkFromRow(row, { redactAudit: isCustomer, dailyCheck: views[row.id] }));
  }

  const artworkAnswer = async (artwork, identity) => (await publicArtworks([artwork], identity))[0];

  async function readDailyCheck({ id, identity }) {
    visibleArtwork(id, identity);
    return daily.readDailyCheck({ id });
  }

  async function saveDailyBuild({ id, build, identity }) {
    visibleArtwork(id, identity);
    return daily.saveDailyBuild({ id, build, identity });
  }

  async function turnOnDailyCheck({ actor, ...args }) {
    const record = visibleArtwork(args.id, actor);
    requireSharedRole(actor);
    await daily.turnOnDailyCheck({ actor, ...args });
    return artworkAnswer(record, actor);
  }

  async function turnOffDailyCheck({ actor, ...args }) {
    const record = visibleArtwork(args.id, actor);
    requireSharedRole(actor);
    await daily.turnOffDailyCheck({ actor, ...args });
    return artworkAnswer(record, actor);
  }

  async function chooseDailySoftware({ actor, ...args }) {
    const record = visibleArtwork(args.id, actor);
    requireOwner(actor);
    await daily.chooseDailySoftware({ actor, ...args });
    return artworkAnswer(record, actor);
  }

  function compareArtworksInPlaces(left, right) {
    const a = places.get(left.placeId);
    const b = places.get(right.placeId);
    if (a && b && a.id !== b.id) return compareByName(a, b);
    return compareArtworks(left, right);
  }

  async function listArtworks({ identity }) {
    const visibleArtworks = [...artworks.values()].filter(artwork => canSeeArtwork(artwork, identity));
    const visiblePlaces = [...places.values()].filter(place => canSeePlace(place, identity));
    return {
      places: visiblePlaces.sort(compareByName).map(publicPlaceFromRow),
      artworks: await publicArtworks(visibleArtworks.sort(compareArtworksInPlaces), identity),
    };
  }

  async function createPlace({ place, actor, idempotencyKey }) {
    requireCanAdd(actor);
    requireUnusedKey(idempotencyKey);
    const at = timestamp();
    const record = { id: crypto.randomUUID(), name: place.name, createdAt: at, updatedAt: at };
    places.set(record.id, record);
    acceptKey(idempotencyKey);
    return publicPlaceFromRow(record);
  }

  async function updatePlace({ id, place, actor, idempotencyKey }) {
    const record = visiblePlace(id, actor);
    requireStudioManager(actor);
    requireUnusedKey(idempotencyKey);
    record.name = place.name;
    record.updatedAt = timestamp();
    acceptKey(idempotencyKey);
    return publicPlaceFromRow(record);
  }

  async function deletePlace({ id, actor, idempotencyKey }) {
    visiblePlace(id, actor);
    requireStudioManager(actor);
    requireUnusedKey(idempotencyKey);
    if ([...artworks.values()].some(artwork => artwork.placeId === id)) {
      throw storeError('place_not_empty', 'This place still holds artworks.', 409);
    }
    protectAccess(actor, [...artworkGrants.values()].some(grant => grant.placeId === id));
    for (const [grantId, grant] of [...artworkGrants]) {
      if (grant.placeId === id) artworkGrants.delete(grantId);
    }
    for (const [sceneId, scene] of [...placeScenes]) {
      if (scene.placeId === id) placeScenes.delete(sceneId);
    }
    placeLinks.delete(id);
    placeRounds.delete(id);
    places.delete(id);
    acceptKey(idempotencyKey);
    return { deleted: true };
  }

  async function createArtwork({ artwork, actor, idempotencyKey }) {
    requireCanAdd(actor);
    // A plate decides who sees a piece (its registry keeper does), and who sees
    // stays an owner's decision, so a worker adds pieces without one.
    if (artwork.registryCode && actor?.role !== 'owner') {
      throw new LibraryStoreError('forbidden', 'Only an owner may set a plate code. Add the piece without one, and the owner can add it.', 403);
    }
    requireUnusedKey(idempotencyKey);
    if (!places.has(artwork.placeId)) throw notFound();
    requireOfficialProject(artwork.projectId);
    requireCardFree(artwork.cardId);
    requirePlateFree(artwork.registryCode ?? null);
    const at = timestamp();
    const record = {
      id: crypto.randomUUID(),
      name: artwork.name,
      placeId: artwork.placeId,
      projectId: artwork.projectId,
      cardId: artwork.cardId,
      registryCode: artwork.registryCode ?? null,
      plugNote: artwork.plugNote ?? null,
      position: artwork.position ?? 0,
      publishedRevision: null,
      publishedAt: null,
      publishedBy: null,
      installedRevision: null,
      installedAt: null,
      firmwareVersion: null,
      buildNumber: null,
      cardHostname: artwork.cardId ? artwork.cardHostname ?? null : null,
      cardAddress: artwork.cardId ? artwork.cardAddress ?? null : null,
      seenAt: null,
      createdAt: at,
      updatedAt: at,
    };
    artworks.set(record.id, record);
    acceptKey(idempotencyKey);
    return artworkAnswer(record, actor);
  }

  async function updateArtwork({ id, changes, actor, idempotencyKey }) {
    const record = visibleArtwork(id, actor);
    requireStudioManager(actor);
    requireUnusedKey(idempotencyKey);
    const next = {
      name: changes.name ?? record.name,
      placeId: changes.placeId ?? record.placeId,
      projectId: changes.projectId ?? record.projectId,
      cardId: changes.cardId === undefined ? record.cardId : changes.cardId,
      position: changes.position ?? record.position,
      registryCode: changes.registryCode === undefined ? record.registryCode ?? null : changes.registryCode,
      plugNote: changes.plugNote === undefined ? record.plugNote ?? null : changes.plugNote,
    };
    protectAccess(actor, next.registryCode !== (record.registryCode ?? null)
      || (next.placeId !== record.placeId && [...artworkGrants.values()].some(grant =>
        grant.placeId === record.placeId || grant.placeId === next.placeId)));
    if (next.placeId !== record.placeId && !places.has(next.placeId)) throw notFound();
    if (next.projectId !== record.projectId) requireOfficialProject(next.projectId);
    if (next.cardId !== record.cardId) requireCardFree(next.cardId, id);
    if (next.registryCode !== (record.registryCode ?? null)) requirePlateFree(next.registryCode, id);
    if (next.projectId !== record.projectId) {
      record.publishedRevision = null;
      record.publishedAt = null;
      record.publishedBy = null;
      record.installedRevision = null;
      record.installedAt = null;
      record.resume = null;
      builds.delete(id);
    }
    if (next.cardId !== record.cardId) {
      record.cardHostname = null;
      record.cardAddress = null;
      // A different card holds nothing yet, whatever the card before it held.
      for (const field of ['installedRevision', 'installedAt', 'firmwareVersion', 'buildNumber', 'seenAt']) record[field] = null;
      dailyChecks.delete(id);
      builds.delete(id);
    }
    // Where the card was seen, sent with the change, is kept after the clear above.
    if (next.cardId && changes.cardHostname !== undefined) record.cardHostname = changes.cardHostname;
    if (next.cardId && changes.cardAddress !== undefined) record.cardAddress = changes.cardAddress;
    Object.assign(record, next, { updatedAt: timestamp() });
    acceptKey(idempotencyKey);
    return artworkAnswer(record, actor);
  }

  async function deleteArtwork({ id, actor, idempotencyKey }) {
    const artwork = visibleArtwork(id, actor);
    requireStudioManager(actor);
    requireUnusedKey(idempotencyKey);
    protectAccess(actor, artwork.registryCode || [...artworkGrants.values()].some(grant => grantCovers(grant, artwork))
      || [...artworkLinks.values()].some(link => link.artworkId === id && !link.revokedAt));
    for (const [grantId, grant] of [...artworkGrants]) {
      if (grant.artworkId === id) artworkGrants.delete(grantId);
    }
    for (const [linkId, link] of [...artworkLinks]) {
      if (link.artworkId === id) artworkLinks.delete(linkId);
    }
    artworkChecks.delete(id);
    ownerSets.delete(id);
    dailyChecks.delete(id);
    builds.delete(id);
    artworks.delete(id);
    acceptKey(idempotencyKey);
    return { deleted: true };
  }

  async function publishArtwork({ id, revision, actor, idempotencyKey }) {
    const record = visibleArtwork(id, actor);
    requireSharedRole(actor);
    requireUnusedKey(idempotencyKey);
    const project = projects.get(record.projectId);
    if (!project?.revisions.some(item => item.revision === revision)) {
      throw storeError('revision_unavailable', 'The project has no such version.', 409);
    }
    record.publishedRevision = revision;
    record.publishedAt = timestamp();
    record.publishedBy = editor(actor);
    record.updatedAt = record.publishedAt;
    acceptKey(idempotencyKey);
    return artworkAnswer(record, actor);
  }

  async function readPublishedArtwork({ id, identity }) {
    return readPublishedArtworkRecord(visibleArtwork(id, identity), identity);
  }

  async function readPublishedArtworkRecord(record, identity) {
    if (record.publishedRevision === null) {
      throw storeError('nothing_published', 'No version has been sent for this artwork yet.', 409);
    }
    const source = projects.get(record.projectId)?.revisions.find(item => item.revision === record.publishedRevision);
    if (!source) throw storeError('revision_unavailable', 'The project has no such version.', 409);
    return { artwork: await artworkAnswer(record, identity), project: clone(source.document) };
  }

  async function reportArtwork({ id, report, identity }) {
    return applyReport(visibleArtwork(id, identity), report, identity);
  }

  function applyReport(record, report, identity) {
    noteReport(record, report);
    return artworkAnswer(record, identity);
  }

  function noteReport(record, report) {
    const seenAt = timestamp();
    record.seenAt = seenAt;
    if (report.installedRevision !== undefined) {
      record.installedRevision = report.installedRevision;
      record.installedAt = seenAt;
    }
    if (report.firmwareVersion !== undefined) record.firmwareVersion = report.firmwareVersion;
    if (report.buildNumber !== undefined) record.buildNumber = report.buildNumber;
    if (report.hostname !== undefined) record.cardHostname = report.hostname;
    if (report.address !== undefined) record.cardAddress = report.address;
    if (report.resume !== undefined) record.resume = JSON.stringify(report.resume);
  }

  // Build, test and hand over checks. Not audited, like reports.
  async function listPieceChecks({ identity }) {
    requireSharedRole(identity);
    return {
      own: [...ownChecks.values()].map(clone),
      results: Object.fromEntries([...artworkChecks].map(([id, results]) => [id, Object.fromEntries([...results].map(([key, value]) => [key, clone(value)]))])),
      plates: [...artworks.values()].filter(artwork => artwork.registryCode)
        .map(artwork => ({ artworkId: artwork.id, code: artwork.registryCode })),
    };
  }

  async function addOwnCheck({ label, identity }) {
    requireSharedRole(identity);
    const known = [...ownChecks.values()].find(check => check.label.toLowerCase() === label.toLowerCase());
    if (known) return clone(known);
    if (ownChecks.size >= OWN_CHECKS_MAX) throw storeError('too_many_checks', 'A piece can have 24 checks of your own.', 409);
    const check = { id: `own-${crypto.randomUUID()}`, label };
    ownChecks.set(check.id, check);
    return clone(check);
  }

  async function removeOwnCheck({ id, identity }) {
    requireStudioManager(identity);
    ownChecks.delete(id);
    for (const results of artworkChecks.values()) results.delete(id);
    return { deleted: true };
  }

  async function recordCheck({ id, checkId, result, identity }) {
    requireSharedRole(identity);
    visibleArtwork(id, identity);
    if (isOwnCheckId(checkId) && !ownChecks.has(checkId)) throw notFound();
    if (!artworkChecks.has(id)) artworkChecks.set(id, new Map());
    const saved = publicCheckResult({ ...clone(result), updatedAt: timestamp() });
    artworkChecks.get(id).set(checkId, saved);
    return clone(saved);
  }

  async function readOwnerSet({ id, identity }) {
    visibleArtwork(id, identity);
    return publicOwnerSet(ownerSets.get(id));
  }

  async function saveOwnerSet({ id, set, baseVersion, identity }) {
    visibleArtwork(id, identity);
    const version = ownerSets.get(id)?.version || 0;
    if (version !== baseVersion) throw storeError('set_changed', 'These looks were changed on another device.', 409);
    ownerSets.set(id, { owner_set: JSON.stringify(set), version: version + 1, updated_at: timestamp() });
    return publicOwnerSet(ownerSets.get(id));
  }

  function sortedGrants(accountId) {
    return [...artworkGrants.values()]
      .filter(grant => grant.accountId === accountId)
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt) || (left.id < right.id ? -1 : 1));
  }

  async function listArtworkGrants({ targetAccount, identity }) {
    requireOwner(identity, { native: true });
    return sortedGrants(targetAccount?.id).map(grant => publicArtworkGrantFromRow({
      id: grant.id,
      place_id: grant.placeId,
      artwork_id: grant.artworkId,
      created_at: grant.createdAt,
    }));
  }

  async function grantArtworkAccess({ targetAccount, placeId, artworkId, actor, idempotencyKey }) {
    requireOwner(actor, { native: true });
    requireUnusedKey(idempotencyKey);
    if (!targetAccount || targetAccount.role !== 'customer' || typeof targetAccount.id !== 'string') {
      throw storeError('invalid_assignment', 'Grants need a customer account.', 400);
    }
    if (placeId && !places.has(placeId)) throw notFound();
    if (artworkId && !artworks.has(artworkId)) throw notFound();
    let grant = sortedGrants(targetAccount.id).find(item => (
      placeId ? item.placeId === placeId : item.artworkId === artworkId
    ));
    const created = !grant;
    if (!grant) {
      grant = {
        id: crypto.randomUUID(),
        accountId: targetAccount.id,
        placeId: placeId ?? null,
        artworkId: artworkId ?? null,
        createdBy: editor(actor),
        createdAt: timestamp(),
      };
      artworkGrants.set(grant.id, grant);
    }
    acceptKey(idempotencyKey);
    return {
      grant: publicArtworkGrantFromRow({
        id: grant.id,
        place_id: grant.placeId,
        artwork_id: grant.artworkId,
        created_at: grant.createdAt,
      }),
      created,
    };
  }

  async function revokeArtworkAccess({ targetAccount, grantId, actor, idempotencyKey }) {
    requireOwner(actor, { native: true });
    requireUnusedKey(idempotencyKey);
    const grant = artworkGrants.get(grantId);
    if (!grant || grant.accountId !== targetAccount?.id) throw notFound();
    artworkGrants.delete(grantId);
    acceptKey(idempotencyKey);
    return { deleted: true };
  }

  // ---- Private links for the phone player ---------------------------------

  function liveLinkOf(artworkId) {
    return [...artworkLinks.values()].find(link => link.artworkId === artworkId && link.revokedAt === null) || null;
  }

  function linkAnswer(artworkId) {
    const live = liveLinkOf(artworkId);
    return { link: publicLinkFromRow(live ? { created_at: live.createdAt } : null) };
  }

  async function readArtworkLink({ id, identity }) {
    visibleArtwork(id, identity);
    requireSharedRole(identity);
    return linkAnswer(id);
  }

  // A new link turns the old one off. The caller makes the token and passes its hash.
  async function createArtworkLink({ id, tokenHash, actor, idempotencyKey }) {
    visibleArtwork(id, actor);
    requireSharedRole(actor);
    requireUnusedKey(idempotencyKey);
    const madeAt = timestamp();
    for (const link of artworkLinks.values()) {
      if (link.artworkId === id && link.revokedAt === null) link.revokedAt = madeAt;
    }
    const record = {
      id: crypto.randomUUID(), artworkId: id, tokenHash, createdBy: editor(actor), createdAt: madeAt, revokedAt: null,
    };
    artworkLinks.set(record.id, record);
    acceptKey(idempotencyKey);
    return linkAnswer(id);
  }

  async function revokeArtworkLink({ id, actor, idempotencyKey }) {
    visibleArtwork(id, actor);
    requireSharedRole(actor);
    requireUnusedKey(idempotencyKey);
    const revokedAt = timestamp();
    for (const link of artworkLinks.values()) {
      if (link.artworkId === id && link.revokedAt === null) link.revokedAt = revokedAt;
    }
    acceptKey(idempotencyKey);
    return linkAnswer(id);
  }

  // The artwork a live link opens. Unknown, malformed and turned-off links
  // are the same answer. Hashes are compared, never tokens.
  function pieceFromLink(tokenHash) {
    const link = typeof tokenHash === 'string'
      ? [...artworkLinks.values()].find(item => item.revokedAt === null && item.tokenHash === tokenHash)
      : null;
    const record = link ? artworks.get(link.artworkId) : null;
    if (!record) throw notFound();
    return record;
  }

  const PIECE_VIEWER = { role: 'customer' };

  async function readPieceVersion({ tokenHash }) {
    const record = pieceFromLink(tokenHash);
    if (record.publishedRevision === null) {
      throw storeError('nothing_published', 'No version has been sent for this artwork yet.', 409);
    }
    return {
      artwork: {
        artworkId: record.id,
        registryCode: record.registryCode ?? null,
        name: record.name,
        publishedRevision: record.publishedRevision,
        publishedAt: record.publishedAt,
        installedRevision: record.installedRevision,
      },
    };
  }

  async function readPiecePublished({ tokenHash }) {
    const record = pieceFromLink(tokenHash);
    return readPublishedArtworkRecord(record, PIECE_VIEWER);
  }

  async function reportPiece({ tokenHash, report }) {
    const record = pieceFromLink(tokenHash);
    return applyReport(record, report, PIECE_VIEWER);
  }

  // ---- Scenes of a place --------------------------------------------------

  function sceneRow(scene) {
    return {
      id: scene.id,
      place_id: scene.placeId,
      name: scene.name,
      payload: scene.payload,
      updated_at: scene.updatedAt,
    };
  }

  function scenesOf(placeId) {
    return [...placeScenes.values()]
      .filter(scene => scene.placeId === placeId)
      .sort((a, b) => compareByName(a, b));
  }

  function checkScene(placeId, { name, payload, exceptSceneId = null }) {
    if (payload) {
      const inPlace = new Set([...artworks.values()].filter(item => item.placeId === placeId).map(item => item.id));
      if (payload.pieces.some(piece => !inPlace.has(piece.artworkId))) {
        throw storeError('scene_piece_unknown', 'Every piece in a mood must be an artwork of this place.', 400);
      }
    }
    if (name !== undefined) {
      const key = sceneNameKey(name);
      if (scenesOf(placeId).some(scene => scene.id !== exceptSceneId && sceneNameKey(scene.name) === key)) {
        throw storeError('scene_name_in_use', 'This place already has a mood with that name.', 409);
      }
    }
  }

  // ---- Which pieces of a place play together ------------------------------

  function placeLinkFacts(placeId, identity) {
    const here = [...artworks.values()].filter(item => item.placeId === placeId);
    return {
      payload: placeLinks.get(placeId)?.payload ?? null,
      inPlace: new Set(here.map(item => item.id)),
      visible: new Set(here.filter(item => canSeeArtwork(item, identity)).map(item => item.id)),
      isMaker: role(identity) === 'owner' || role(identity) === 'worker',
    };
  }

  async function readPlaceLink({ placeId, identity }) {
    visiblePlace(placeId, identity);
    return publicPlaceLink(placeLinkFacts(placeId, identity));
  }

  async function savePlaceLink({ placeId, change, actor, idempotencyKey }) {
    visiblePlace(placeId, actor);
    requireUnusedKey(idempotencyKey);
    const facts = placeLinkFacts(placeId, actor);
    const refused = placeLinkRefusal({ linked: change.linked || Object.keys(change.playing?.own || {}), ...facts });
    if (refused === 'not_found') throw notFound();
    if (refused) throw storeError(refused, 'Every linked piece must be an artwork of this place.', 400);
    const payload = nextPlaceLinkPayload({ change, ...facts });
    placeLinks.set(placeId, { payload, updatedAt: timestamp() });
    acceptKey(idempotencyKey);
    return publicPlaceLink({ ...facts, payload });
  }

  async function listPlaceScenes({ placeId, identity }) {
    visiblePlace(placeId, identity);
    const scenes = scenesOf(placeId).map(scene => publicSceneFromRow(sceneRow(scene)));
    if (role(identity) === 'owner' || role(identity) === 'worker') return { scenes };
    const visible = new Set([...artworks.values()]
      .filter(item => item.placeId === placeId && canSeeArtwork(item, identity))
      .map(item => item.id));
    return { scenes: scenes.map(scene => sceneForViewer(scene, visible)).filter(Boolean) };
  }

  async function createPlaceScene({ placeId, scene, actor, idempotencyKey }) {
    visiblePlace(placeId, actor);
    requireSharedRole(actor);
    requireUnusedKey(idempotencyKey);
    if (scenesOf(placeId).length >= SCENES_PER_PLACE) {
      throw storeError('too_many_scenes', 'A place can hold 24 moods.', 409);
    }
    checkScene(placeId, scene);
    const at = timestamp();
    const record = {
      id: crypto.randomUUID(), placeId, name: scene.name, payload: JSON.stringify(scene.payload), createdAt: at, updatedAt: at,
    };
    placeScenes.set(record.id, record);
    acceptKey(idempotencyKey);
    return publicSceneFromRow(sceneRow(record));
  }

  async function updatePlaceScene({ placeId, sceneId, changes, actor, idempotencyKey }) {
    visiblePlace(placeId, actor);
    requireSharedRole(actor);
    requireUnusedKey(idempotencyKey);
    const record = placeScenes.get(sceneId);
    if (!record || record.placeId !== placeId) throw notFound();
    checkScene(placeId, { ...changes, exceptSceneId: sceneId });
    if (changes.name !== undefined) record.name = changes.name;
    if (changes.payload) record.payload = JSON.stringify(changes.payload);
    record.updatedAt = timestamp();
    acceptKey(idempotencyKey);
    return publicSceneFromRow(sceneRow(record));
  }

  async function deletePlaceScene({ placeId, sceneId, actor, idempotencyKey }) {
    visiblePlace(placeId, actor);
    requireSharedRole(actor);
    requireUnusedKey(idempotencyKey);
    const record = placeScenes.get(sceneId);
    if (!record || record.placeId !== placeId) throw notFound();
    placeScenes.delete(sceneId);
    acceptKey(idempotencyKey);
    return { deleted: true };
  }

  return {
    listProjects,
    createProject: args => serializeMutation(() => createProject(args)),
    readProject,
    updateProject: args => serializeMutation(() => updateProject(args)),
    duplicateProject: args => serializeMutation(() => duplicateProject(args)),
    setArchived: args => serializeMutation(() => setArchived(args)),
    deleteProject: args => serializeMutation(() => deleteProject(args)),
    listRevisions,
    restoreRevision: args => serializeMutation(() => restoreRevision(args)),
    readAsset,
    writeAsset: args => serializeMutation(() => writeAsset(args)),
    exportBackup,
    importBackup: args => serializeMutation(() => importBackup(args)),
    assignCustomerProject: args => serializeMutation(() => assignCustomerProject(args)),
    unassignCustomerProject: args => serializeMutation(() => unassignCustomerProject(args)),
    listCustomerAssignments,
    listProjectDrafts,
    promoteDraft: args => serializeMutation(() => promoteDraft(args)),
    listAccountCards,
    saveAccountCard: args => serializeMutation(() => saveAccountCard(args)),
    forgetAccountCard: args => serializeMutation(() => forgetAccountCard(args)),
    listArtworks,
    createPlace: args => serializeMutation(() => createPlace(args)),
    updatePlace: args => serializeMutation(() => updatePlace(args)),
    deletePlace: args => serializeMutation(() => deletePlace(args)),
    createArtwork: args => serializeMutation(() => createArtwork(args)),
    updateArtwork: args => serializeMutation(() => updateArtwork(args)),
    deleteArtwork: args => serializeMutation(() => deleteArtwork(args)),
    publishArtwork: args => serializeMutation(() => publishArtwork(args)),
    readPublishedArtwork,
    reportArtwork: args => serializeMutation(() => reportArtwork(args)),
    listPieceChecks,
    addOwnCheck: args => serializeMutation(() => addOwnCheck(args)),
    removeOwnCheck: args => serializeMutation(() => removeOwnCheck(args)),
    recordCheck: args => serializeMutation(() => recordCheck(args)),
    readOwnerSet,
    saveOwnerSet: args => serializeMutation(() => saveOwnerSet(args)),
    readArtworkLink,
    createArtworkLink: args => serializeMutation(() => createArtworkLink(args)),
    revokeArtworkLink: args => serializeMutation(() => revokeArtworkLink(args)),
    readPieceVersion,
    readPiecePublished,
    reportPiece: args => serializeMutation(() => reportPiece(args)),
    readDailyCheck,
    saveDailyBuild: args => serializeMutation(() => saveDailyBuild(args)),
    turnOnDailyCheck: args => serializeMutation(() => turnOnDailyCheck(args)),
    turnOffDailyCheck: args => serializeMutation(() => turnOffDailyCheck(args)),
    chooseDailySoftware: args => serializeMutation(() => chooseDailySoftware(args)),
    checkIn: args => serializeMutation(() => daily.checkIn(args)),
    readOffer: daily.readOffer,
    listArtworkGrants,
    grantArtworkAccess: args => serializeMutation(() => grantArtworkAccess(args)),
    revokeArtworkAccess: args => serializeMutation(() => revokeArtworkAccess(args)),
    readPlaceLink,
    savePlaceLink: args => serializeMutation(() => savePlaceLink(args)),
    listPlaceScenes,
    createPlaceScene: args => serializeMutation(() => createPlaceScene(args)),
    updatePlaceScene: args => serializeMutation(() => updatePlaceScene(args)),
    deletePlaceScene: args => serializeMutation(() => deletePlaceScene(args)),
    createProjectShare: args => serializeMutation(() => createProjectShare(args)),
    listProjectShares,
    revokeProjectShare: args => serializeMutation(() => revokeProjectShare(args)),
    redeemProjectShare: args => serializeMutation(() => redeemProjectShare(args)),
  };
}
