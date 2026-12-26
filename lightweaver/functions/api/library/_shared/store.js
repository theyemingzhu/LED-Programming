import { canManageStudio } from '../../../../src/lib/studioAccess.js';
import { publicOwnerSet } from './ownerSets.js';
import { isOwnCheckId, OWN_CHECKS_MAX, publicCheckResult } from './pieceChecks.js';
import { createLibraryBackup } from './backup.js';
import { contentDetails } from './content.js';
import { createDailyChecks } from './dailyCheckService.js';
import { createRecovery } from './recovery.js';
import { publicLinkFromRow } from './artworkLinks.js';
import {
  ACCOUNT_CARD_LIMIT,
  accountKeyOf,
  publicAccountCardFromRow,
  validateAccountCardId,
} from './accountCards.js';
import {
  publicArtworkFromRow,
  publicArtworkGrantFromRow,
  publicPlaceFromRow,
  nextPlaceLinkPayload,
  placeLinkRefusal,
  publicPlaceLink,
  publicSceneFromRow,
  REGISTRY_CODE,
  SCENES_PER_PLACE,
  sceneForViewer,
  sceneNameKey,
} from './artworks.js';
import { readProjectSummary } from '../../../../src/lib/projectSummary.js';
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
  boundCardIdOf,
  boundCardRevisionOf,
  projectSummaryJsonOf,
  DEFAULT_MAX_BACKUP_BYTES,
  validateBaseRevision,
  validateMasterBackup,
  validatePortableProject,
  restoredProjectTitle,
  validateProjectTitle,
  validateWorkspaceAsset,
} from './validation.js';

const DEFAULT_MAX_BYTES = 2 * 1024 * 1024;
const DEFAULT_MAX_BACKUP_REVISIONS = 10_000;

export class LibraryStoreError extends Error {
  constructor(code, message, status) {
    super(message);
    this.name = 'LibraryStoreError';
    this.code = code;
    this.status = status;
  }
}

function fail(code, message, status) {
  throw new LibraryStoreError(code, message, status);
}

function publicProject(row, { redactAudit = false } = {}) {
  const project = {
    id: row.id,
    embeddedProjectId: row.embedded_project_id,
    title: row.title,
    archived: row.archived === 1,
    revision: row.current_revision,
    hash: row.current_hash,
    bytes: row.current_bytes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    boundCardId: row.bound_card_id || null,
    boundCardRevision: row.bound_card_id ? (row.bound_card_revision ?? 0) : null,
    summary: readProjectSummary(row.summary_json),
  };
  if (!redactAudit) {
    project.createdBy = row.created_by;
    project.lastEditor = row.last_editor;
  }
  if (row.draft_of_project_id) {
    project.draftOfProjectId = row.draft_of_project_id;
    project.draftOwnerAccountId = row.draft_owner_account_id;
    if (row.official_title) project.officialTitle = row.official_title;
  }
  return project;
}

function publicRevision(row, { redactAudit = false } = {}) {
  const revision = {
    revision: row.revision,
    archived: row.archived === 1,
    hash: row.content_hash,
    bytes: row.byte_length,
    createdAt: row.created_at,
  };
  if (!redactAudit) revision.editor = row.editor;
  return revision;
}

function actorEmail(actor) {
  return typeof actor?.email === 'string' && actor.email ? actor.email : 'unknown';
}

function mutationStatement(db, {
  actor,
  attemptId,
  conditionSql = '1',
  conditionValues = [],
  idempotencyKey,
  kind,
  timestamp,
}) {
  return db.prepare(`
    INSERT INTO library_mutations (idempotency_key, attempt_id, mutation_kind, actor, created_at)
    SELECT CASE WHEN (${conditionSql}) THEN ? ELSE NULL END, ?, ?, ?, ?
  `).bind(...conditionValues, idempotencyKey, attemptId, kind, actorEmail(actor), timestamp);
}

export function createD1R2LibraryStore(env, options = {}) {
  if (!env?.PROJECTS_DB || !env?.PROJECT_BLOBS) return null;
  const db = env.PROJECTS_DB;
  const bucket = env.PROJECT_BLOBS;
  const maxBytes = Number.isFinite(options.maxBytes) && options.maxBytes > 0
    ? options.maxBytes
    : DEFAULT_MAX_BYTES;
  const maxBackupBytes = Number.isFinite(options.maxBackupBytes) && options.maxBackupBytes > 0
    ? options.maxBackupBytes
    : DEFAULT_MAX_BACKUP_BYTES;
  const maxBackupRevisions = Number.isInteger(options.maxBackupRevisions) && options.maxBackupRevisions > 0
    ? options.maxBackupRevisions
    : DEFAULT_MAX_BACKUP_REVISIONS;
  const now = typeof options.now === 'function' ? options.now : () => new Date().toISOString();

  function timestamp() {
    const value = now();
    return typeof value === 'string' ? value : new Date(value).toISOString();
  }

  function requireSharedRole(identity) {
    if (identity?.role !== 'owner' && identity?.role !== 'worker') {
      fail('forbidden', 'This library operation is not allowed.', 403);
    }
  }

  // A worker may add places and artworks. Changing or removing them stays owner only.
  function requireCanAdd(identity) {
    if (identity?.role !== 'owner' && identity?.role !== 'worker') {
      fail('forbidden', 'Only an owner or a worker may add places and artworks.', 403);
    }
  }

  function requireStudioManager(identity) {
    if (!canManageStudio(identity)) {
      fail('forbidden', 'Only an Owner or Studio Admin may perform this operation.', 403);
    }
  }

  // Removing or moving a shared record can also revoke an assignment. Check
  // before the operation and again inside the atomic mutation, in case the
  // Owner granted access between the read and the write.
  async function protectAccess(actor, condition, values) {
    if (actor.role === 'owner') return { sql: '', values: [] };
    const allowed = await db.prepare(`SELECT 1 WHERE ${condition}`).bind(...values).first();
    if (!allowed) fail('owner_access_required', 'Only an Owner may change access.', 403);
    return { sql: ` AND (${condition})`, values };
  }

  function requireOwner(identity, { native = false } = {}) {
    if (identity?.role !== 'owner' || (native && typeof identity?.accountId !== 'string')) {
      fail('forbidden', 'Only a native owner may perform this operation.', 403);
    }
  }

  async function unusedKey(idempotencyKey) {
    if (typeof idempotencyKey !== 'string' || !idempotencyKey) {
      fail('invalid_request', 'An idempotency key is required.', 400);
    }
    const accepted = await db.prepare(
      'SELECT idempotency_key FROM library_mutations WHERE idempotency_key = ?',
    ).bind(idempotencyKey).first();
    if (accepted) fail('idempotency_conflict', 'The idempotency key was already accepted.', 409);
  }

  async function acceptedMutation(idempotencyKey) {
    return db.prepare(
      'SELECT * FROM library_mutations WHERE idempotency_key = ?',
    ).bind(idempotencyKey).first();
  }

  async function acceptedKey(idempotencyKey) {
    return Boolean(await acceptedMutation(idempotencyKey));
  }

  async function cleanupObjects(keys) {
    if (!keys.length) return;
    for (let index = 0; index < keys.length; index += 1000) {
      const chunk = keys.slice(index, index + 1000);
      try {
        await bucket.delete(chunk.length === 1 ? chunk[0] : chunk);
      } catch {
        // Orphans are private and unreachable. A later maintenance pass may remove them.
      }
    }
  }

  async function cleanupUnreferencedObjects(keys) {
    if (!keys.length) return;
    const referenced = new Set();
    for (let index = 0; index < keys.length; index += 25) {
      const chunk = keys.slice(index, index + 25);
      const placeholders = chunk.map(() => '?').join(', ');
      const { results } = await db.prepare(`
        SELECT current_object_key AS object_key FROM projects
          WHERE current_object_key IN (${placeholders})
        UNION SELECT object_key FROM project_revisions
          WHERE object_key IN (${placeholders})
        UNION SELECT current_object_key AS object_key FROM asset_heads
          WHERE current_object_key IN (${placeholders})
        UNION SELECT object_key FROM asset_revisions
          WHERE object_key IN (${placeholders})
      `).bind(...chunk, ...chunk, ...chunk, ...chunk).all();
      for (const row of results) referenced.add(row.object_key);
    }
    await cleanupObjects(keys.filter(key => !referenced.has(key)));
  }

  async function guardedBatch(statements, {
    attemptId,
    cleanup = [],
    idempotencyKey,
    onConflict,
  }) {
    try {
      return await db.batch(statements);
    } catch (error) {
      const accepted = await acceptedMutation(idempotencyKey);
      await cleanupUnreferencedObjects(cleanup);
      if (accepted?.attempt_id === attemptId) {
        return [];
      }
      if (accepted) {
        fail('idempotency_conflict', 'The idempotency key was already accepted.', 409);
      }
      if (onConflict && await onConflict()) {
        fail('revision_conflict', 'The record changed since it was opened.', 409);
      }
      throw error;
    }
  }

  async function putBody(key, details) {
    const result = await bucket.put(key, details.text, {
      httpMetadata: { contentType: 'application/json; charset=utf-8' },
      onlyIf: { etagDoesNotMatch: '*' },
      sha256: details.hash,
    });
    if (!result) throw new Error('The immutable object already exists.');
  }

  async function readBody(key, expectedHash) {
    const object = await bucket.get(key);
    if (!object) fail('not_found', 'The stored library body was not found.', 404);
    const text = await object.text();
    const parsed = JSON.parse(text);
    const details = await contentDetails(parsed);
    if (details.hash !== expectedHash) throw new Error('Stored library body integrity check failed.');
    return parsed;
  }

  async function rawProjectRow(id, { includeDeleted = false } = {}) {
    const row = await db.prepare(`
      SELECT * FROM projects WHERE id = ? ${includeDeleted ? '' : 'AND deleted_at IS NULL'}
    `).bind(id).first();
    if (!row) fail('not_found', 'The requested project was not found.', 404);
    return row;
  }

  async function customerHasAssignment(row, identity) {
    if (identity?.role !== 'customer'
      || typeof identity.accountId !== 'string'
      || row.draft_owner_account_id !== identity.accountId
      || !row.draft_of_project_id) return false;
    return Boolean(await db.prepare(`
      SELECT id FROM project_assignments
      WHERE customer_account_id = ? AND project_id = ?
    `).bind(identity.accountId, row.draft_of_project_id).first());
  }

  async function projectRow(id, identity, capability = 'read') {
    const row = await rawProjectRow(id);
    if (!row.draft_of_project_id) {
      if (identity?.role === 'owner' || identity?.role === 'worker') return row;
      fail('not_found', 'The requested project was not found.', 404);
    }
    if (canManageStudio(identity)
      && (capability === 'read' || capability === 'history' || capability === 'delete')) return row;
    const assigned = await customerHasAssignment(row, identity);
    if (assigned && (capability === 'read' || capability === 'history' || capability === 'update')) {
      return row;
    }
    if (canManageStudio(identity) || assigned) {
      fail('forbidden', 'This project operation is not allowed.', 403);
    }
    fail('not_found', 'The requested project was not found.', 404);
  }

  async function anyProjectRow(id) {
    return db.prepare('SELECT * FROM projects WHERE id = ?').bind(id).first();
  }

  async function requireProjectHead(id, baseRevision, identity, capability = 'update') {
    validateBaseRevision(baseRevision);
    const row = await projectRow(id, identity, capability);
    if (row.current_revision !== baseRevision) {
      fail('revision_conflict', 'The project changed since it was opened.', 409);
    }
    return row;
  }

  async function listProjects({ state = 'active', identity } = {}) {
    const archived = state === 'archived' ? 1 : 0;
    if (identity?.role !== 'owner' && identity?.role !== 'worker' && identity?.role !== 'customer') {
      fail('forbidden', 'This library operation is not allowed.', 403);
    }
    const visibility = identity.role === 'customer'
      ? `p.draft_owner_account_id = ? AND p.draft_of_project_id IS NOT NULL
          AND EXISTS (
            SELECT 1 FROM project_assignments a
            WHERE a.customer_account_id = ? AND a.project_id = p.draft_of_project_id
          )`
      : 'p.draft_of_project_id IS NULL';
    const visibilityValues = identity.role === 'customer'
      ? [identity.accountId, identity.accountId]
      : [];
    const { results } = await db.prepare(`
      SELECT p.*, official.title AS official_title FROM projects p
      LEFT JOIN projects official ON official.id = p.draft_of_project_id
      WHERE p.archived = ? AND p.deleted_at IS NULL AND ${visibility}
      ORDER BY p.updated_at DESC, p.id ASC
    `).bind(archived, ...visibilityValues).all();
    return results.map(row => publicProject(row, { redactAudit: identity.role === 'customer' }));
  }

  async function createProject({ title, project, actor, idempotencyKey }) {
    requireSharedRole(actor);
    await unusedKey(idempotencyKey);
    const cleanTitle = validateProjectTitle(title);
    const document = validatePortableProject(project, { maxBytes });
    const details = await contentDetails(document);
    const id = crypto.randomUUID();
    const createdAt = timestamp();
    const attemptId = crypto.randomUUID();
    const objectKey = `projects/${id}/revisions/1-${crypto.randomUUID()}.lw.json`;
    await putBody(objectKey, details);

    const statements = [
      db.prepare(`
        INSERT INTO projects (
          id, embedded_project_id, title, archived, current_revision, current_object_key,
          current_hash, current_bytes, created_at, updated_at, created_by, last_editor,
          bound_card_id, bound_card_revision, summary_json
        ) VALUES (?, ?, ?, 0, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(
        id, document.id, cleanTitle, objectKey, details.hash, details.bytes,
        createdAt, createdAt, actorEmail(actor), actorEmail(actor), boundCardIdOf(document),
        boundCardRevisionOf(document), projectSummaryJsonOf(document),
      ),
      db.prepare(`
        INSERT INTO project_revisions (
          project_id, revision, archived, object_key, content_hash, byte_length,
          project_version, created_at, editor
        ) VALUES (?, 1, 0, ?, ?, ?, ?, ?, ?)
      `).bind(
        id, objectKey, details.hash, details.bytes, document.version, createdAt, actorEmail(actor),
      ),
      mutationStatement(db, {
        actor,
        attemptId,
        conditionSql: 'EXISTS (SELECT 1 FROM projects WHERE id = ? AND current_object_key = ?)',
        conditionValues: [id, objectKey],
        idempotencyKey,
        kind: 'create-project',
        timestamp: createdAt,
      }),
    ];
    await guardedBatch(statements, {
      attemptId,
      cleanup: [objectKey],
      idempotencyKey,
    });
    return publicProject(await rawProjectRow(id));
  }

  async function readProject({ id, identity }) {
    const row = await projectRow(id, identity);
    const document = validatePortableProject(
      await readBody(row.current_object_key, row.current_hash),
      { maxBytes },
    );
    return {
      ...publicProject(row, { redactAudit: identity?.role === 'customer' }),
      document,
    };
  }

  async function updateProject({
    id,
    title,
    project,
    baseRevision,
    actor,
    idempotencyKey,
    reviewedDraft,
  }) {
    await unusedKey(idempotencyKey);
    const head = await requireProjectHead(id, baseRevision, actor, 'update');
    const cleanTitle = title === undefined ? head.title : validateProjectTitle(title);
    const document = validatePortableProject(project, { maxBytes });
    if (document.id !== head.embedded_project_id) {
      fail('invalid_project', 'An update cannot change the embedded project identity.', 400);
    }
    const revision = baseRevision + 1;
    const details = await contentDetails(document);
    const updatedAt = timestamp();
    const attemptId = crypto.randomUUID();
    const objectKey = `projects/${id}/revisions/${revision}-${crypto.randomUUID()}.lw.json`;
    const reviewCondition = reviewedDraft
      ? `AND EXISTS (
          SELECT 1 FROM projects reviewed
          WHERE reviewed.id = ? AND reviewed.current_revision = ? AND reviewed.deleted_at IS NULL
        )`
      : '';
    const reviewValues = reviewedDraft ? [reviewedDraft.id, reviewedDraft.revision] : [];
    await putBody(objectKey, details);

    const statements = [
      db.prepare(`
        INSERT INTO project_revisions (
          project_id, revision, archived, object_key, content_hash, byte_length,
          project_version, created_at, editor
        )
        SELECT id, ?, archived, ?, ?, ?, ?, ?, ? FROM projects
        WHERE id = ? AND current_revision = ? AND deleted_at IS NULL ${reviewCondition}
      `).bind(
        revision, objectKey, details.hash, details.bytes, document.version,
        updatedAt, actorEmail(actor), id, baseRevision, ...reviewValues,
      ),
      db.prepare(`
        UPDATE projects SET
          title = ?, current_revision = ?, current_object_key = ?, current_hash = ?,
          current_bytes = ?, updated_at = ?, last_editor = ?, bound_card_id = ?, bound_card_revision = ?,
          summary_json = ?
        WHERE id = ? AND current_revision = ? AND deleted_at IS NULL ${reviewCondition}
      `).bind(
        cleanTitle, revision, objectKey, details.hash, details.bytes, updatedAt,
        actorEmail(actor), boundCardIdOf(document), boundCardRevisionOf(document), projectSummaryJsonOf(document),
        id, baseRevision, ...reviewValues,
      ),
      mutationStatement(db, {
        actor,
        attemptId,
        conditionSql: `EXISTS (
          SELECT 1 FROM projects WHERE id = ? AND current_revision = ? AND current_object_key = ?
        )${reviewedDraft ? ` AND EXISTS (
          SELECT 1 FROM projects reviewed
          WHERE reviewed.id = ? AND reviewed.current_revision = ? AND reviewed.deleted_at IS NULL
        )` : ''}`,
        conditionValues: [id, revision, objectKey, ...reviewValues],
        idempotencyKey,
        kind: 'update-project',
        timestamp: updatedAt,
      }),
    ];
    await guardedBatch(statements, {
      attemptId,
      cleanup: [objectKey],
      idempotencyKey,
      onConflict: async () => {
        if ((await rawProjectRow(id)).current_revision !== baseRevision) return true;
        if (!reviewedDraft) return false;
        const reviewed = await anyProjectRow(reviewedDraft.id);
        return !reviewed
          || reviewed.deleted_at
          || reviewed.current_revision !== reviewedDraft.revision;
      },
    });
    return publicProject(await rawProjectRow(id), { redactAudit: actor?.role === 'customer' });
  }

  async function duplicateProject({ id, title, actor, idempotencyKey }) {
    requireSharedRole(actor);
    await unusedKey(idempotencyKey);
    const source = await readProject({ id, identity: actor });
    if (source.draftOfProjectId) fail('forbidden', 'Customer drafts cannot be duplicated.', 403);
    const cleanTitle = validateProjectTitle(title || `${source.title} Copy`);
    const document = structuredClone(source.document);
    document.id = `lwproj-${crypto.randomUUID()}`;
    document.name = cleanTitle;
    delete document.cardBinding; // a copy is not on the card yet
    return createProject({ title: cleanTitle, project: document, actor, idempotencyKey });
  }

  async function setArchived({ id, archived, baseRevision, actor, idempotencyKey }) {
    requireSharedRole(actor);
    await unusedKey(idempotencyKey);
    await requireProjectHead(id, baseRevision, actor);
    const nextArchived = archived === true ? 1 : 0;
    const revision = baseRevision + 1;
    const updatedAt = timestamp();
    const attemptId = crypto.randomUUID();
    const statements = [
      db.prepare(`
        INSERT INTO project_revisions (
          project_id, revision, archived, object_key, content_hash, byte_length,
          project_version, created_at, editor
        )
        SELECT p.id, ?, ?, p.current_object_key, p.current_hash, p.current_bytes,
          r.project_version, ?, ?
        FROM projects p
        JOIN project_revisions r
          ON r.project_id = p.id AND r.revision = p.current_revision
        WHERE p.id = ? AND p.current_revision = ? AND p.deleted_at IS NULL
      `).bind(revision, nextArchived, updatedAt, actorEmail(actor), id, baseRevision),
      db.prepare(`
        UPDATE projects SET archived = ?, current_revision = ?, updated_at = ?, last_editor = ?
        WHERE id = ? AND current_revision = ? AND deleted_at IS NULL
      `).bind(nextArchived, revision, updatedAt, actorEmail(actor), id, baseRevision),
      mutationStatement(db, {
        actor,
        attemptId,
        conditionSql: 'EXISTS (SELECT 1 FROM projects WHERE id = ? AND current_revision = ? AND archived = ?)',
        conditionValues: [id, revision, nextArchived],
        idempotencyKey,
        kind: nextArchived ? 'archive-project' : 'unarchive-project',
        timestamp: updatedAt,
      }),
    ];
    await guardedBatch(statements, {
      attemptId,
      idempotencyKey,
      onConflict: async () => (await rawProjectRow(id)).current_revision !== baseRevision,
    });
    return publicProject(await rawProjectRow(id));
  }

  async function deleteProject({ id, baseRevision, actor, idempotencyKey }) {
    requireStudioManager(actor);
    validateBaseRevision(baseRevision);
    if (typeof idempotencyKey !== 'string' || !idempotencyKey) {
      fail('invalid_request', 'An idempotency key is required.', 400);
    }
    let deletion = await anyProjectRow(id);
    if (!deletion) {
      if (await acceptedKey(idempotencyKey)) {
        fail('idempotency_conflict', 'The idempotency key was already accepted.', 409);
      }
      fail('not_found', 'The requested project was not found.', 404);
    }
    if (deletion.deleted_at) {
      if (deletion.deletion_idempotency_key !== idempotencyKey
        || deletion.current_revision !== baseRevision) {
        fail('revision_conflict', 'The project deletion is already in progress.', 409);
      }
    } else {
      await unusedKey(idempotencyKey);
      if (deletion.current_revision !== baseRevision) {
        fail('revision_conflict', 'The project changed since it was opened.', 409);
      }
      if (await db.prepare('SELECT 1 AS found FROM artworks WHERE project_id = ?').bind(id).first()) {
        fail('project_in_use', 'An artwork still uses this project.', 409);
      }
      const deletedAt = timestamp();
      const guard = await protectAccess(actor, `
        NOT EXISTS (SELECT 1 FROM projects WHERE (id = ? AND draft_of_project_id IS NOT NULL) OR draft_of_project_id = ?)
        AND NOT EXISTS (SELECT 1 FROM project_assignments WHERE project_id = ?)
        AND NOT EXISTS (SELECT 1 FROM project_shares WHERE project_id = ? AND revoked_at IS NULL AND expires_at > ?)
      `, [id, id, id, id, deletedAt]);
      const attemptId = crypto.randomUUID();
      const tombstone = [
        mutationStatement(db, {
          actor,
          attemptId,
          conditionSql: 'EXISTS (SELECT 1 FROM projects WHERE id = ? AND current_revision = ? AND deleted_at IS NULL)' + guard.sql,
          conditionValues: [id, baseRevision, ...guard.values],
          idempotencyKey,
          kind: 'delete-project',
          timestamp: deletedAt,
        }),
        db.prepare(`
          UPDATE projects SET
            deleted_at = ?, deletion_idempotency_key = ?, updated_at = ?, last_editor = ?
          WHERE id = ? AND current_revision = ? AND deleted_at IS NULL
        `).bind(
          deletedAt, idempotencyKey, deletedAt, actorEmail(actor), id, baseRevision,
        ),
      ];
      if (!deletion.draft_of_project_id) {
        tombstone.push(db.prepare(`
          UPDATE projects SET deleted_at = ?, updated_at = ?, last_editor = ?
          WHERE draft_of_project_id = ? AND deleted_at IS NULL AND share_id IS NULL
        `).bind(deletedAt, deletedAt, actorEmail(actor), id));
      }
      try {
        await db.batch(tombstone);
      } catch (error) {
        deletion = await anyProjectRow(id);
        if (deletion?.deleted_at
          && deletion.deletion_idempotency_key === idempotencyKey
          && deletion.current_revision === baseRevision) {
          // A concurrent retry with this same key won the tombstone CAS; resume cleanup.
        } else if (await acceptedKey(idempotencyKey)) {
          fail('idempotency_conflict', 'The idempotency key was already accepted.', 409);
        } else if (!deletion
          || deletion.deleted_at
          || deletion.current_revision !== baseRevision) {
          fail('revision_conflict', 'The project changed since it was opened.', 409);
        } else {
          throw error;
        }
      }
      deletion = await anyProjectRow(id);
      if (!deletion?.deleted_at || deletion.deletion_idempotency_key !== idempotencyKey) {
        throw new Error('The project deletion tombstone was not committed.');
      }
    }

    const deletingOfficial = !deletion.draft_of_project_id;
    // Copies people made from a share link are theirs. The original stays as a
    // hidden tombstone row so those copies keep their history and stay visible.
    const keepsSharedCopies = deletingOfficial && Boolean(await db.prepare(`
      SELECT 1 AS found FROM projects WHERE draft_of_project_id = ? AND share_id IS NOT NULL
    `).bind(id).first());
    // The rows go, the documents stay for 30 days, and a note of both lets the
    // project be put back. docs/recovery.md
    const { results: removed } = await db.prepare(deletingOfficial
      ? 'SELECT id FROM projects WHERE id = ?1 OR (draft_of_project_id = ?1 AND share_id IS NULL)'
      : 'SELECT id FROM projects WHERE id = ?1').bind(id).all();
    await recovery.keepDeleted({
      id, title: deletion.title, deletedAt: deletion.deleted_at, projectIds: removed.map(row => row.id),
    });
    if (keepsSharedCopies) {
      await db.batch([
        db.prepare(`
          DELETE FROM project_assignments WHERE project_id = ? AND customer_account_id NOT IN (
            SELECT draft_owner_account_id FROM projects
            WHERE draft_of_project_id = ? AND share_id IS NOT NULL
          )
        `).bind(id, id),
        db.prepare(`
          DELETE FROM project_revisions WHERE project_id IN (
            SELECT id FROM projects WHERE draft_of_project_id = ? AND share_id IS NULL
          )
        `).bind(id),
        db.prepare('DELETE FROM projects WHERE draft_of_project_id = ? AND share_id IS NULL').bind(id),
        db.prepare('DELETE FROM project_shares WHERE project_id = ?').bind(id),
      ]);
      return { deleted: true };
    }
    const statements = deletingOfficial ? [
      db.prepare('DELETE FROM project_assignments WHERE project_id = ?').bind(id),
      db.prepare('DELETE FROM project_shares WHERE project_id = ?').bind(id),
      db.prepare(`
        DELETE FROM project_revisions
        WHERE project_id = ? OR project_id IN (
          SELECT id FROM projects WHERE draft_of_project_id = ?
        )
      `).bind(id, id),
      db.prepare('DELETE FROM projects WHERE draft_of_project_id = ?').bind(id),
      db.prepare(`
        DELETE FROM projects
        WHERE id = ? AND current_revision = ? AND deletion_idempotency_key = ?
      `).bind(id, baseRevision, idempotencyKey),
    ] : [
      db.prepare(`
        DELETE FROM project_assignments
        WHERE (customer_account_id, project_id) IN (
          SELECT draft_owner_account_id, draft_of_project_id FROM projects WHERE id = ?
        )
      `).bind(id),
      db.prepare(`
        DELETE FROM project_revisions
        WHERE project_id = ?
          AND EXISTS (
            SELECT 1 FROM projects
            WHERE id = ? AND current_revision = ? AND deletion_idempotency_key = ?
          )
      `).bind(id, id, baseRevision, idempotencyKey),
      db.prepare(`
        DELETE FROM projects
        WHERE id = ? AND current_revision = ? AND deletion_idempotency_key = ?
      `).bind(id, baseRevision, idempotencyKey),
    ];
    const results = await db.batch(statements);
    if ((results.at(-1)?.meta?.changes || 0) === 0 && await anyProjectRow(id)) {
      throw new Error('The project deletion could not be finalized.');
    }
    return { deleted: true };
  }

  async function listRevisions({ id, identity }) {
    await projectRow(id, identity, 'history');
    const { results } = await db.prepare(`
      SELECT revision, archived, content_hash, byte_length, created_at, editor
      FROM project_revisions WHERE project_id = ? ORDER BY revision DESC
    `).bind(id).all();
    return results.map(row => publicRevision(row, { redactAudit: identity?.role === 'customer' }));
  }

  async function restoreRevision({ id, revision: sourceRevision, baseRevision, actor, idempotencyKey }) {
    await unusedKey(idempotencyKey);
    const head = await requireProjectHead(id, baseRevision, actor, 'update');
    const source = await db.prepare(`
      SELECT * FROM project_revisions WHERE project_id = ? AND revision = ?
    `).bind(id, sourceRevision).first();
    if (!source) fail('revision_not_found', 'The requested revision was not found.', 404);
    const document = validatePortableProject(
      await readBody(source.object_key, source.content_hash),
      { maxBytes },
    );
    const nextRevision = baseRevision + 1;
    const details = await contentDetails(document);
    const updatedAt = timestamp();
    const attemptId = crypto.randomUUID();
    const objectKey = `projects/${id}/revisions/${nextRevision}-${crypto.randomUUID()}.lw.json`;
    const isCustomer = actor?.role === 'customer';
    const title = restoredProjectTitle(document, head.title);
    // Assignment can be removed while the revision body is read from R2.
    const assignmentCondition = isCustomer ? `AND draft_owner_account_id = ? AND EXISTS (
      SELECT 1 FROM project_assignments a
      WHERE a.customer_account_id = projects.draft_owner_account_id
        AND a.project_id = projects.draft_of_project_id
    )` : '';
    const assignmentValues = isCustomer ? [actor.accountId] : [];
    await putBody(objectKey, details);
    const statements = [
      db.prepare(`
        INSERT INTO project_revisions (
          project_id, revision, archived, object_key, content_hash, byte_length,
          project_version, created_at, editor
        )
        SELECT id, ?, archived, ?, ?, ?, ?, ?, ? FROM projects
        WHERE id = ? AND current_revision = ? AND deleted_at IS NULL ${assignmentCondition}
      `).bind(
        nextRevision, objectKey, details.hash, details.bytes, document.version,
        updatedAt, actorEmail(actor), id, baseRevision, ...assignmentValues,
      ),
      db.prepare(`
        UPDATE projects SET title = ?, current_revision = ?, current_object_key = ?, current_hash = ?,
          current_bytes = ?, updated_at = ?, last_editor = ?, bound_card_id = ?, bound_card_revision = ?,
          summary_json = ?
        WHERE id = ? AND current_revision = ? AND deleted_at IS NULL ${assignmentCondition}
      `).bind(
        title, nextRevision, objectKey, details.hash, details.bytes, updatedAt,
        actorEmail(actor), boundCardIdOf(document), boundCardRevisionOf(document), projectSummaryJsonOf(document),
        id, baseRevision, ...assignmentValues,
      ),
      mutationStatement(db, {
        actor,
        attemptId,
        conditionSql: 'EXISTS (SELECT 1 FROM projects WHERE id = ? AND current_revision = ? AND current_object_key = ?)',
        conditionValues: [id, nextRevision, objectKey],
        idempotencyKey,
        kind: 'restore-project-revision',
        timestamp: updatedAt,
      }),
    ];
    await guardedBatch(statements, {
      attemptId,
      cleanup: [objectKey],
      idempotencyKey,
      onConflict: async () => (await projectRow(id, actor, 'update')).current_revision !== baseRevision,
    });
    return publicProject(await rawProjectRow(id), { redactAudit: isCustomer });
  }

  async function assetRow(kind) {
    return db.prepare('SELECT * FROM asset_heads WHERE asset_kind = ?').bind(kind).first();
  }

  async function readAsset({ kind, identity }) {
    requireSharedRole(identity);
    const row = await assetRow(kind);
    if (!row) fail('not_found', 'The requested workspace asset was not found.', 404);
    const value = validateWorkspaceAsset(
      kind,
      await readBody(row.current_object_key, row.current_hash),
      { maxBytes },
    );
    return {
      kind,
      revision: row.current_revision,
      hash: row.current_hash,
      bytes: row.current_bytes,
      updatedAt: row.updated_at,
      lastEditor: row.last_editor,
      value,
    };
  }

  async function writeAsset({ kind, value, baseRevision, actor, idempotencyKey }) {
    requireSharedRole(actor);
    await unusedKey(idempotencyKey);
    validateBaseRevision(baseRevision);
    const current = await assetRow(kind);
    const currentRevision = current?.current_revision || 0;
    if (currentRevision !== baseRevision) {
      fail('revision_conflict', 'The workspace asset changed since it was opened.', 409);
    }
    const normalized = validateWorkspaceAsset(kind, value, { maxBytes });
    const revision = baseRevision + 1;
    const details = await contentDetails(normalized);
    const updatedAt = timestamp();
    const attemptId = crypto.randomUUID();
    const objectKey = `workspace-assets/${encodeURIComponent(kind)}/revisions/${revision}-${crypto.randomUUID()}.json`;
    await putBody(objectKey, details);

    const statements = current ? [
      db.prepare(`
        INSERT INTO asset_revisions (
          asset_kind, revision, object_key, content_hash, byte_length, created_at, editor
        )
        SELECT asset_kind, ?, ?, ?, ?, ?, ? FROM asset_heads
        WHERE asset_kind = ? AND current_revision = ?
      `).bind(
        revision, objectKey, details.hash, details.bytes, updatedAt,
        actorEmail(actor), kind, baseRevision,
      ),
      db.prepare(`
        UPDATE asset_heads SET current_revision = ?, current_object_key = ?, current_hash = ?,
          current_bytes = ?, updated_at = ?, last_editor = ?
        WHERE asset_kind = ? AND current_revision = ?
      `).bind(
        revision, objectKey, details.hash, details.bytes, updatedAt,
        actorEmail(actor), kind, baseRevision,
      ),
    ] : [
      db.prepare(`
        INSERT INTO asset_heads (
          asset_kind, current_revision, current_object_key, current_hash,
          current_bytes, updated_at, last_editor
        )
        SELECT ?, 1, ?, ?, ?, ?, ?
        WHERE NOT EXISTS (SELECT 1 FROM asset_heads WHERE asset_kind = ?)
      `).bind(
        kind, objectKey, details.hash, details.bytes, updatedAt,
        actorEmail(actor), kind,
      ),
      db.prepare(`
        INSERT INTO asset_revisions (
          asset_kind, revision, object_key, content_hash, byte_length, created_at, editor
        )
        SELECT asset_kind, 1, ?, ?, ?, ?, ? FROM asset_heads
        WHERE asset_kind = ? AND current_revision = 1 AND current_object_key = ?
      `).bind(
        objectKey, details.hash, details.bytes, updatedAt,
        actorEmail(actor), kind, objectKey,
      ),
    ];
    statements.push(mutationStatement(db, {
      actor,
      attemptId,
      conditionSql: 'EXISTS (SELECT 1 FROM asset_heads WHERE asset_kind = ? AND current_revision = ? AND current_object_key = ?)',
      conditionValues: [kind, revision, objectKey],
      idempotencyKey,
      kind: 'write-workspace-asset',
      timestamp: updatedAt,
    }));
    await guardedBatch(statements, {
      attemptId,
      cleanup: [objectKey],
      idempotencyKey,
      onConflict: async () => (await assetRow(kind))?.current_revision !== baseRevision,
    });
    return readAsset({ kind, identity: actor });
  }

  async function exportBackup({ exportedAt = timestamp(), identity } = {}) {
    requireSharedRole(identity);
    const projectStats = await db.prepare(`
      SELECT COUNT(DISTINCT p.id) AS entry_count,
        COUNT(r.id) AS revision_count,
        COALESCE(SUM(r.byte_length), 0) AS body_bytes
      FROM projects p
      LEFT JOIN project_revisions r ON r.project_id = p.id
      WHERE p.deleted_at IS NULL AND p.draft_of_project_id IS NULL
    `).first();
    const assetStats = await db.prepare(`
      SELECT COUNT(DISTINCT h.asset_kind) AS entry_count,
        COUNT(r.id) AS revision_count,
        COALESCE(SUM(r.byte_length), 0) AS body_bytes
      FROM asset_heads h
      LEFT JOIN asset_revisions r ON r.asset_kind = h.asset_kind
    `).first();
    const revisionCount = Number(projectStats.revision_count) + Number(assetStats.revision_count);
    const estimatedBytes = Number(projectStats.body_bytes)
      + Number(assetStats.body_bytes)
      + revisionCount * 256
      + Number(projectStats.entry_count) * 384
      + Number(assetStats.entry_count) * 256
      + 1024;
    if (revisionCount > maxBackupRevisions || estimatedBytes > maxBackupBytes) {
      fail('backup_too_large', 'The project library is too large for one backup response.', 413);
    }

    const { results: projects } = await db.prepare(`
      SELECT * FROM projects
      WHERE deleted_at IS NULL AND draft_of_project_id IS NULL
      ORDER BY created_at, id
    `).all();
    const backedUpProjects = [];
    for (const project of projects) {
      const { results: revisions } = await db.prepare(`
        SELECT * FROM project_revisions WHERE project_id = ? ORDER BY revision
      `).bind(project.id).all();
      const exportedRevisions = [];
      for (const revision of revisions) {
        exportedRevisions.push({
          revision: revision.revision,
          archived: revision.archived === 1,
          createdAt: revision.created_at,
          document: validatePortableProject(
            await readBody(revision.object_key, revision.content_hash),
            { maxBytes },
          ),
        });
      }
      backedUpProjects.push({
        id: project.id,
        title: project.title,
        archived: project.archived === 1,
        currentRevision: project.current_revision,
        revisions: exportedRevisions,
      });
    }

    const { results: assets } = await db.prepare('SELECT * FROM asset_heads ORDER BY asset_kind').all();
    const workspaceAssets = [];
    for (const asset of assets) {
      const { results: revisions } = await db.prepare(`
        SELECT * FROM asset_revisions WHERE asset_kind = ? ORDER BY revision
      `).bind(asset.asset_kind).all();
      const exportedRevisions = [];
      for (const revision of revisions) {
        exportedRevisions.push({
          revision: revision.revision,
          createdAt: revision.created_at,
          value: validateWorkspaceAsset(
            asset.asset_kind,
            await readBody(revision.object_key, revision.content_hash),
            { maxBytes },
          ),
        });
      }
      workspaceAssets.push({
        kind: asset.asset_kind,
        currentRevision: asset.current_revision,
        revisions: exportedRevisions,
      });
    }
    return createLibraryBackup({ exportedAt, projects: backedUpProjects, workspaceAssets });
  }

  function uniqueRestoredTitle(title, occupied) {
    if (!occupied.has(title.toLocaleLowerCase())) return title;
    let index = 1;
    while (true) {
      const suffix = index === 1 ? ' (restored)' : ` (restored ${index})`;
      const candidate = `${title.slice(0, Math.max(1, 160 - suffix.length))}${suffix}`;
      if (!occupied.has(candidate.toLocaleLowerCase())) return candidate;
      index += 1;
    }
  }

  async function importBackup({ backup, actor, idempotencyKey }) {
    requireSharedRole(actor);
    await unusedKey(idempotencyKey);
    const normalized = validateMasterBackup(backup, {
      maxBackupBytes,
      maxEntryBytes: maxBytes,
    });
    const { results: existingProjects } = await db.prepare(`
      SELECT id, embedded_project_id, title FROM projects
      WHERE deleted_at IS NULL
    `).all();
    const occupiedIds = new Set(existingProjects.map(row => row.id));
    const occupiedEmbeddedIds = new Set(existingProjects.map(row => row.embedded_project_id));
    const occupiedTitles = new Set(existingProjects.map(row => row.title.toLocaleLowerCase()));
    const statements = [];
    const objectKeys = [];
    const conditions = [];
    const conditionValues = [];
    const importedAt = timestamp();
    const attemptId = crypto.randomUUID();

    try {
      for (const source of normalized.projects) {
      const sourceHead = source.revisions.find(revision => revision.revision === source.currentRevision);
      const unsafeId = !/^[a-zA-Z0-9_-]{1,128}$/.test(source.id);
      const remoteCollision = unsafeId || occupiedIds.has(source.id);
      const embeddedCollision = occupiedEmbeddedIds.has(sourceHead.document.id);
      const id = remoteCollision ? crypto.randomUUID() : source.id;
      const embeddedProjectId = embeddedCollision ? `lwproj-${crypto.randomUUID()}` : sourceHead.document.id;
      const title = remoteCollision || embeddedCollision
        ? uniqueRestoredTitle(source.title, occupiedTitles)
        : validateProjectTitle(source.title);
      const planned = [];
      for (const revision of source.revisions.slice().sort((left, right) => left.revision - right.revision)) {
        const document = structuredClone(revision.document);
        document.id = embeddedProjectId;
        const normalizedDocument = validatePortableProject(document, { maxBytes });
        const details = await contentDetails(normalizedDocument);
        const createdAt = revision.createdAt && Number.isFinite(Date.parse(revision.createdAt))
          ? revision.createdAt
          : importedAt;
        const objectKey = `projects/${id}/revisions/${revision.revision}-${crypto.randomUUID()}.lw.json`;
        await putBody(objectKey, details);
        objectKeys.push(objectKey);
        planned.push({
          archived: revision.archived ? 1 : 0,
          createdAt,
          details,
          document: normalizedDocument,
          objectKey,
          revision: revision.revision,
        });
      }
      const head = planned.find(revision => revision.revision === source.currentRevision);
      statements.push(db.prepare(`
        INSERT INTO projects (
          id, embedded_project_id, title, archived, current_revision, current_object_key,
          current_hash, current_bytes, created_at, updated_at, created_by, last_editor,
          bound_card_id, bound_card_revision, summary_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(
        id, embeddedProjectId, title, source.archived ? 1 : 0, source.currentRevision,
        head.objectKey, head.details.hash, head.details.bytes, planned[0].createdAt,
        head.createdAt, actorEmail(actor), actorEmail(actor), boundCardIdOf(head.document),
        boundCardRevisionOf(head.document), projectSummaryJsonOf(head.document),
      ));
      for (const revision of planned) {
        statements.push(db.prepare(`
          INSERT INTO project_revisions (
            project_id, revision, archived, object_key, content_hash, byte_length,
            project_version, created_at, editor
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).bind(
          id, revision.revision, revision.archived, revision.objectKey,
          revision.details.hash, revision.details.bytes, revision.document.version,
          revision.createdAt, actorEmail(actor),
        ));
      }
      conditions.push('EXISTS (SELECT 1 FROM projects WHERE id = ? AND current_object_key = ?)');
      conditionValues.push(id, head.objectKey);
      occupiedIds.add(id);
      occupiedEmbeddedIds.add(embeddedProjectId);
      occupiedTitles.add(title.toLocaleLowerCase());
      }

      for (const source of normalized.workspaceAssets) {
      const existing = await assetRow(source.kind);
      const offset = existing?.current_revision || 0;
      const planned = [];
      for (const sourceRevision of source.revisions.slice().sort((left, right) => left.revision - right.revision)) {
        const value = validateWorkspaceAsset(source.kind, sourceRevision.value, { maxBytes });
        const details = await contentDetails(value);
        const revision = offset + planned.length + 1;
        const createdAt = sourceRevision.createdAt && Number.isFinite(Date.parse(sourceRevision.createdAt))
          ? sourceRevision.createdAt
          : importedAt;
        const objectKey = `workspace-assets/${encodeURIComponent(source.kind)}/revisions/${revision}-${crypto.randomUUID()}.json`;
        await putBody(objectKey, details);
        objectKeys.push(objectKey);
        planned.push({ createdAt, details, objectKey, revision });
      }
      const head = planned.at(-1);
      if (existing) {
        for (const revision of planned) {
          statements.push(db.prepare(`
            INSERT INTO asset_revisions (
              asset_kind, revision, object_key, content_hash, byte_length, created_at, editor
            ) VALUES (?, ?, ?, ?, ?, ?, ?)
          `).bind(
            source.kind, revision.revision, revision.objectKey, revision.details.hash,
            revision.details.bytes, revision.createdAt, actorEmail(actor),
          ));
        }
        statements.push(db.prepare(`
          UPDATE asset_heads SET current_revision = ?, current_object_key = ?, current_hash = ?,
            current_bytes = ?, updated_at = ?, last_editor = ?
          WHERE asset_kind = ? AND current_revision = ?
        `).bind(
          head.revision, head.objectKey, head.details.hash, head.details.bytes,
          head.createdAt, actorEmail(actor), source.kind, offset,
        ));
      } else {
        statements.push(db.prepare(`
          INSERT INTO asset_heads (
            asset_kind, current_revision, current_object_key, current_hash,
            current_bytes, updated_at, last_editor
          ) VALUES (?, ?, ?, ?, ?, ?, ?)
        `).bind(
          source.kind, head.revision, head.objectKey, head.details.hash,
          head.details.bytes, head.createdAt, actorEmail(actor),
        ));
        for (const revision of planned) {
          statements.push(db.prepare(`
            INSERT INTO asset_revisions (
              asset_kind, revision, object_key, content_hash, byte_length, created_at, editor
            ) VALUES (?, ?, ?, ?, ?, ?, ?)
          `).bind(
            source.kind, revision.revision, revision.objectKey, revision.details.hash,
            revision.details.bytes, revision.createdAt, actorEmail(actor),
          ));
        }
      }
      conditions.push('EXISTS (SELECT 1 FROM asset_heads WHERE asset_kind = ? AND current_object_key = ?)');
      conditionValues.push(source.kind, head.objectKey);
      }
    } catch (error) {
      await cleanupObjects(objectKeys);
      throw error;
    }

    statements.push(mutationStatement(db, {
      actor,
      attemptId,
      conditionSql: conditions.length ? conditions.join(' AND ') : '1',
      conditionValues,
      idempotencyKey,
      kind: 'import-library-backup',
      timestamp: importedAt,
    }));
    statements.push(db.prepare(`
      INSERT INTO library_imports (
        idempotency_key, actor, created_at, projects_created, assets_created
      ) VALUES (?, ?, ?, ?, ?)
    `).bind(
      idempotencyKey, actorEmail(actor), importedAt,
      normalized.projects.length, normalized.workspaceAssets.length,
    ));
    await guardedBatch(statements, {
      attemptId,
      cleanup: objectKeys,
      idempotencyKey,
      onConflict: async () => true,
    });
    return {
      projectsCreated: normalized.projects.length,
      assetsCreated: normalized.workspaceAssets.length,
    };
  }

  const recovery = createRecovery({ db, bucket, maxBytes, timestamp, readBody, readAsset, writeAsset });

  async function activeCustomerAccount(id) {
    const account = typeof id === 'string' && id
      ? await db.prepare(`
          SELECT id, role, status FROM accounts
          WHERE id = ? AND role = 'customer' AND status = 'active'
        `).bind(id).first()
      : null;
    if (!account) fail('invalid_assignment', 'Assignments require an active customer account.', 400);
    return account;
  }

  async function knownAccount(id) {
    const account = typeof id === 'string' && id
      ? await db.prepare('SELECT id, role, status FROM accounts WHERE id = ?').bind(id).first()
      : null;
    if (!account) fail('invalid_assignment', 'An existing account is required.', 400);
    return account;
  }

  async function customerDraftRow(customerId, officialId) {
    return db.prepare(`
      SELECT draft.*, official.title AS official_title
      FROM projects draft
      JOIN projects official ON official.id = draft.draft_of_project_id
      WHERE draft.draft_owner_account_id = ? AND draft.draft_of_project_id = ?
        AND draft.deleted_at IS NULL AND official.deleted_at IS NULL
    `).bind(customerId, officialId).first();
  }

  async function assignmentResult(customerId, officialId) {
    const row = await db.prepare(`
      SELECT a.created_at AS assigned_at, draft.*, official.title AS official_title
      FROM project_assignments a
      JOIN projects official ON official.id = a.project_id AND official.deleted_at IS NULL
      JOIN projects draft ON draft.draft_of_project_id = official.id
        AND draft.draft_owner_account_id = a.customer_account_id
        AND draft.deleted_at IS NULL
      WHERE a.customer_account_id = ? AND a.project_id = ?
    `).bind(customerId, officialId).first();
    if (!row) throw new Error('The customer assignment was not committed.');
    return {
      customerId,
      projectId: officialId,
      draftProjectId: row.id,
      assignedAt: row.assigned_at,
      project: publicProject(row),
    };
  }

  async function assignCustomerProject({ targetAccount, projectId, actor, idempotencyKey }) {
    requireOwner(actor, { native: true });
    await unusedKey(idempotencyKey);
    const customer = await activeCustomerAccount(targetAccount?.id);
    const official = await rawProjectRow(projectId);
    if (official.draft_of_project_id) fail('not_found', 'The requested project was not found.', 404);
    const existing = await customerDraftRow(customer.id, official.id);
    const assignedAt = timestamp();
    const attemptId = crypto.randomUUID();
    let objectKey;
    let details;
    if (!existing) {
      const document = validatePortableProject(
        await readBody(official.current_object_key, official.current_hash),
        { maxBytes },
      );
      details = await contentDetails(document);
      objectKey = `projects/${crypto.randomUUID()}/assignment-${crypto.randomUUID()}.lw.json`;
      await putBody(objectKey, details);
    }
    const draftId = existing?.id || crypto.randomUUID();
    const statements = [];
    if (!existing) {
      statements.push(db.prepare(`
        INSERT INTO projects (
          id, embedded_project_id, title, archived, current_revision, current_object_key,
          current_hash, current_bytes, created_at, updated_at, created_by, last_editor,
          draft_of_project_id, draft_owner_account_id, bound_card_id, bound_card_revision, summary_json
        )
        SELECT ?, embedded_project_id, title, 0, 1, ?, ?, ?, ?, ?, ?, ?, id, ?, bound_card_id, bound_card_revision, summary_json
        FROM projects
        WHERE id = ? AND deleted_at IS NULL AND draft_of_project_id IS NULL
          AND NOT EXISTS (
            SELECT 1 FROM projects draft
            WHERE draft.draft_of_project_id = ? AND draft.draft_owner_account_id = ?
              AND draft.deleted_at IS NULL
          )
      `).bind(
        draftId, objectKey, details.hash, details.bytes, assignedAt, assignedAt,
        actorEmail(actor), actorEmail(actor), customer.id, official.id, official.id, customer.id,
      ));
      statements.push(db.prepare(`
        INSERT INTO project_revisions (
          project_id, revision, archived, object_key, content_hash, byte_length,
          project_version, created_at, editor
        )
        SELECT id, 1, 0, ?, ?, ?, ?, ?, ? FROM projects
        WHERE draft_of_project_id = ? AND draft_owner_account_id = ?
          AND current_object_key = ? AND deleted_at IS NULL
      `).bind(
        objectKey, details.hash, details.bytes,
        JSON.parse(details.text).version, assignedAt, actorEmail(actor),
        official.id, customer.id, objectKey,
      ));
    }
    statements.push(db.prepare(`
      INSERT OR IGNORE INTO project_assignments (
        customer_account_id, project_id, assigned_by_account_id, created_at
      )
      SELECT ?, ?, ?, ?
      WHERE EXISTS (
        SELECT 1 FROM projects
        WHERE draft_of_project_id = ? AND draft_owner_account_id = ? AND deleted_at IS NULL
      )
    `).bind(customer.id, official.id, actor.accountId, assignedAt, official.id, customer.id));
    statements.push(mutationStatement(db, {
      actor,
      attemptId,
      conditionSql: `EXISTS (
        SELECT 1 FROM project_assignments
        WHERE customer_account_id = ? AND project_id = ?
      )`,
      conditionValues: [customer.id, official.id],
      idempotencyKey,
      kind: 'assign-customer-project',
      timestamp: assignedAt,
    }));
    await guardedBatch(statements, {
      attemptId,
      cleanup: objectKey ? [objectKey] : [],
      idempotencyKey,
    });
    if (objectKey) await cleanupUnreferencedObjects([objectKey]);
    const assignment = await assignmentResult(customer.id, official.id);
    return { assignment, created: !existing && assignment.project.id === draftId };
  }

  async function unassignCustomerProject({ targetAccount, projectId, actor, idempotencyKey }) {
    requireOwner(actor, { native: true });
    await unusedKey(idempotencyKey);
    const customer = await knownAccount(targetAccount?.id);
    const official = await rawProjectRow(projectId);
    if (official.draft_of_project_id) fail('not_found', 'The requested project was not found.', 404);
    const removedAt = timestamp();
    const attemptId = crypto.randomUUID();
    await guardedBatch([
      db.prepare(`
        DELETE FROM project_assignments WHERE customer_account_id = ? AND project_id = ?
      `).bind(customer.id, official.id),
      mutationStatement(db, {
        actor,
        attemptId,
        idempotencyKey,
        kind: 'unassign-customer-project',
        timestamp: removedAt,
      }),
    ], { attemptId, idempotencyKey });
    return { unassigned: true };
  }

  async function listCustomerAssignments({ targetAccount, identity }) {
    requireOwner(identity, { native: true });
    const customer = await knownAccount(targetAccount?.id);
    const { results } = await db.prepare(`
      SELECT a.project_id FROM project_assignments a
      JOIN projects official ON official.id = a.project_id AND official.deleted_at IS NULL
      WHERE a.customer_account_id = ? ORDER BY a.created_at, a.project_id
    `).bind(customer.id).all();
    const assignments = [];
    for (const row of results) assignments.push(await assignmentResult(customer.id, row.project_id));
    return assignments;
  }

  async function listProjectDrafts({ officialId, identity }) {
    requireStudioManager(identity);
    const official = await rawProjectRow(officialId);
    if (official.draft_of_project_id) fail('not_found', 'The requested project was not found.', 404);
    const { results } = await db.prepare(`
      SELECT draft.*, official.title AS official_title, customer.display_name AS customer_display_name
      FROM projects draft JOIN projects official ON official.id = draft.draft_of_project_id
      LEFT JOIN accounts customer ON customer.id = draft.draft_owner_account_id
      WHERE draft.draft_of_project_id = ? AND draft.deleted_at IS NULL AND draft.share_id IS NULL
      ORDER BY draft.created_at, draft.id
    `).bind(official.id).all();
    // Managers need a name to distinguish drafts, never a directory of users.
    return results.map(row => ({
      ...publicProject(row),
      ...(row.customer_display_name ? { customerDisplayName: row.customer_display_name } : {}),
    }));
  }

  async function promoteDraft({
    draftId,
    officialBaseRevision,
    draftBaseRevision,
    actor,
    idempotencyKey,
  }) {
    requireStudioManager(actor);
    await unusedKey(idempotencyKey);
    validateBaseRevision(officialBaseRevision);
    validateBaseRevision(draftBaseRevision);
    const draft = await rawProjectRow(draftId);
    if (!draft.draft_of_project_id || !draft.draft_owner_account_id) {
      fail('not_found', 'The requested project was not found.', 404);
    }
    if (draft.share_id) {
      fail('forbidden', 'A copy made from a share link never flows back into the original.', 403);
    }
    if (draft.current_revision !== draftBaseRevision) {
      fail('revision_conflict', 'The project changed since it was reviewed.', 409);
    }
    const official = await rawProjectRow(draft.draft_of_project_id);
    if (official.current_revision !== officialBaseRevision) {
      fail('revision_conflict', 'The project changed since it was opened.', 409);
    }
    const document = validatePortableProject(
      await readBody(draft.current_object_key, draft.current_hash),
      { maxBytes },
    );
    document.id = official.embedded_project_id;
    document.name = official.title;
    return updateProject({
      id: official.id,
      title: official.title,
      project: document,
      baseRevision: officialBaseRevision,
      actor,
      idempotencyKey,
      reviewedDraft: { id: draft.id, revision: draftBaseRevision },
    });
  }

  function shareFromRow(row) {
    return {
      id: row.id,
      projectId: row.project_id,
      revision: row.revision,
      createdBy: row.created_by,
      createdAt: row.created_at,
      expiresAt: row.expires_at,
      revokedAt: row.revoked_at,
      redeemCount: row.redeem_count,
    };
  }

  async function officialForShare(id) {
    const official = await rawProjectRow(id);
    if (official.draft_of_project_id) fail('not_found', 'The requested project was not found.', 404);
    return official;
  }

  async function createProjectShare({ id, actor }) {
    requireSharedRole(actor);
    const official = await officialForShare(id);
    const token = newShareToken();
    const createdAt = timestamp();
    const active = await db.prepare(`
      SELECT COUNT(*) AS count FROM project_shares
      WHERE project_id = ? AND revoked_at IS NULL AND expires_at > ?
    `).bind(official.id, createdAt).first();
    if (active.count >= SHARE_ACTIVE_LIMIT) {
      fail('share_limit', 'This project already has 20 active share links. Turn one off first.', 409);
    }
    const row = {
      id: crypto.randomUUID(),
      project_id: official.id,
      revision: official.current_revision,
      created_by: actorEmail(actor),
      created_at: createdAt,
      expires_at: new Date(Date.parse(createdAt) + SHARE_LIFETIME_MS).toISOString(),
      revoked_at: null,
      redeem_count: 0,
    };
    await db.prepare(`
      INSERT INTO project_shares (
        id, token_hash, project_id, revision, created_by, created_at, expires_at, redeem_count
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 0)
    `).bind(
      row.id, await hashShareToken(token), row.project_id, row.revision,
      row.created_by, row.created_at, row.expires_at,
    ).run();
    return { token, share: publicShare(shareFromRow(row), createdAt) };
  }

  async function listProjectShares({ id, identity }) {
    requireSharedRole(identity);
    const official = await officialForShare(id);
    const { results } = await db.prepare(`
      SELECT * FROM project_shares WHERE project_id = ?
      ORDER BY created_at DESC, id ASC LIMIT 100
    `).bind(official.id).all();
    const nowIso = timestamp();
    return results.map(row => publicShare(shareFromRow(row), nowIso));
  }

  async function revokeProjectShare({ id, shareId, identity }) {
    requireSharedRole(identity);
    const official = await officialForShare(id);
    const existing = await db.prepare(
      'SELECT * FROM project_shares WHERE id = ? AND project_id = ?',
    ).bind(shareId, official.id).first();
    if (!existing) fail('not_found', 'The requested share link was not found.', 404);
    const revokedAt = timestamp();
    await db.prepare(`
      UPDATE project_shares SET revoked_at = ? WHERE id = ? AND project_id = ? AND revoked_at IS NULL
    `).bind(revokedAt, shareId, official.id).run();
    const row = await db.prepare('SELECT * FROM project_shares WHERE id = ?').bind(shareId).first();
    return publicShare(shareFromRow(row), revokedAt);
  }

  async function takeShareRedeemSlot(accountId) {
    const current = Date.parse(timestamp());
    const bucket = `redeem:${accountId}`;
    await db.prepare(`
      DELETE FROM project_share_limits WHERE bucket_key IN (
        SELECT bucket_key FROM project_share_limits WHERE resets_at <= ? LIMIT 64
      )
    `).bind(current).run();
    const allowed = await db.prepare(`
      INSERT INTO project_share_limits (bucket_key, count, resets_at) VALUES (?, 1, ?)
      ON CONFLICT(bucket_key) DO UPDATE SET
        count = CASE WHEN resets_at <= ? THEN 1 ELSE count + 1 END,
        resets_at = CASE WHEN resets_at <= ? THEN excluded.resets_at ELSE resets_at END
      WHERE resets_at <= ? OR count < ?
      RETURNING count
    `).bind(bucket, current + SHARE_REDEEM_WINDOW_MS, current, current, current, SHARE_REDEEM_LIMIT).first();
    if (!allowed) fail('rate_limited', 'Too many share link attempts. Try again in a few minutes.', 429);
  }

  function publicShareCopy(row) {
    const copy = publicProject(row, { redactAudit: true });
    // The recipient's copy is its own project. It does not name the original.
    delete copy.draftOfProjectId;
    delete copy.draftOwnerAccountId;
    delete copy.officialTitle;
    return copy;
  }

  async function redeemProjectShare({ token, identity, actor }) {
    if (identity?.role !== 'customer' || typeof identity.accountId !== 'string') {
      fail('forbidden', 'Sign in with your own Google account to open a shared copy.', 403);
    }
    await takeShareRedeemSlot(identity.accountId);
    const unavailable = () => fail('share_unavailable', 'This share link is not available.', 404);
    const tokenHash = await hashShareToken(token);
    const redeemedAt = timestamp();
    const share = await db.prepare(`
      SELECT s.*, p.title AS project_title, p.deleted_at AS project_deleted_at,
             p.draft_of_project_id AS project_draft_of
      FROM project_shares s JOIN projects p ON p.id = s.project_id
      WHERE s.token_hash = ?
    `).bind(tokenHash).first();
    if (!share || share.revoked_at || share.expires_at <= redeemedAt
      || share.project_deleted_at || share.project_draft_of) unavailable();
    const customer = await activeCustomerAccount(identity.accountId);
    let draft = await customerDraftRow(customer.id, share.project_id);
    if (draft) return { project: publicShareCopy(draft), created: false };

    const revision = await db.prepare(`
      SELECT object_key, content_hash FROM project_revisions WHERE project_id = ? AND revision = ?
    `).bind(share.project_id, share.revision).first();
    if (!revision) unavailable();
    const draftId = crypto.randomUUID();
    const document = validatePortableProject(
      copyDocumentForShare(await readBody(revision.object_key, revision.content_hash), createProjectId()),
      { maxBytes },
    );
    const details = await contentDetails(document);
    const objectKey = `projects/${draftId}/share-${crypto.randomUUID()}.lw.json`;
    await putBody(objectKey, details);
    const editorName = actorEmail(actor);
    try {
      await db.batch([
        db.prepare(`
          INSERT INTO projects (
            id, embedded_project_id, title, archived, current_revision, current_object_key,
            current_hash, current_bytes, created_at, updated_at, created_by, last_editor,
            draft_of_project_id, draft_owner_account_id, bound_card_id, bound_card_revision, summary_json,
            share_id
          )
          SELECT ?, ?, ?, 0, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?
          WHERE EXISTS (
              SELECT 1 FROM project_shares s
              JOIN projects official ON official.id = s.project_id
                AND official.deleted_at IS NULL AND official.draft_of_project_id IS NULL
              WHERE s.token_hash = ? AND s.revoked_at IS NULL AND s.expires_at > ?
            )
            AND NOT EXISTS (
              SELECT 1 FROM projects existing
              WHERE existing.draft_of_project_id = ? AND existing.draft_owner_account_id = ?
                AND existing.deleted_at IS NULL
            )
        `).bind(
          draftId, document.id, share.project_title, objectKey, details.hash, details.bytes,
          redeemedAt, redeemedAt, editorName, editorName, share.project_id, customer.id,
          projectSummaryJsonOf(document), share.id,
          tokenHash, redeemedAt, share.project_id, customer.id,
        ),
        db.prepare(`
          INSERT INTO project_revisions (
            project_id, revision, archived, object_key, content_hash, byte_length,
            project_version, created_at, editor
          )
          SELECT id, 1, 0, ?, ?, ?, ?, ?, ? FROM projects
          WHERE id = ? AND current_object_key = ?
        `).bind(
          objectKey, details.hash, details.bytes, document.version, redeemedAt, editorName,
          draftId, objectKey,
        ),
        db.prepare(`
          INSERT OR IGNORE INTO project_assignments (
            customer_account_id, project_id, assigned_by_account_id, created_at
          )
          SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM projects WHERE id = ? AND current_object_key = ?)
        `).bind(customer.id, share.project_id, customer.id, redeemedAt, draftId, objectKey),
        db.prepare(`
          UPDATE project_shares SET redeem_count = redeem_count + 1
          WHERE token_hash = ?
            AND EXISTS (SELECT 1 FROM projects WHERE id = ? AND current_object_key = ?)
        `).bind(tokenHash, draftId, objectKey),
      ]);
    } catch (error) {
      await cleanupUnreferencedObjects([objectKey]);
      draft = await customerDraftRow(customer.id, share.project_id);
      if (draft) return { project: publicShareCopy(draft), created: false };
      throw error;
    }
    await cleanupUnreferencedObjects([objectKey]);
    draft = await customerDraftRow(customer.id, share.project_id);
    if (!draft) unavailable();
    return { project: publicShareCopy(draft), created: draft.id === draftId };
  }

  function requireAccountKey(identity) {
    const key = accountKeyOf(identity);
    if (!key) fail('forbidden', 'This library operation is not allowed.', 403);
    return key;
  }

  async function listAccountCards({ identity }) {
    const accountKey = requireAccountKey(identity);
    const { results } = await db.prepare(`
      SELECT card_id, name, hostname, address, firmware_version, build_number,
             project_id, project_title, last_seen_at, created_at
      FROM account_cards
      WHERE account_id = ?
      ORDER BY last_seen_at DESC, card_id
      LIMIT ?
    `).bind(accountKey, ACCOUNT_CARD_LIMIT).all();
    return (results || []).map(publicAccountCardFromRow);
  }

  async function saveAccountCard({ identity, cardId, card }) {
    const accountKey = requireAccountKey(identity);
    validateAccountCardId(cardId);
    const seenAt = timestamp();
    await db.batch([
      db.prepare(`
        INSERT INTO account_cards (
          account_id, card_id, name, hostname, address, firmware_version, build_number,
          project_id, project_title, last_seen_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (account_id, card_id) DO UPDATE SET
          name = excluded.name,
          hostname = excluded.hostname,
          address = excluded.address,
          firmware_version = excluded.firmware_version,
          build_number = excluded.build_number,
          project_id = excluded.project_id,
          project_title = excluded.project_title,
          last_seen_at = excluded.last_seen_at
      `).bind(
        accountKey, cardId, card.name, card.hostname, card.address, card.firmwareVersion,
        card.buildNumber, card.projectId, card.projectTitle, seenAt, seenAt,
      ),
      db.prepare(`
        DELETE FROM account_cards
        WHERE account_id = ?
          AND card_id NOT IN (
            SELECT card_id FROM account_cards
            WHERE account_id = ?
            ORDER BY last_seen_at DESC, card_id
            LIMIT ?
          )
      `).bind(accountKey, accountKey, ACCOUNT_CARD_LIMIT),
    ]);
    const row = await db.prepare(`
      SELECT card_id, name, hostname, address, firmware_version, build_number,
             project_id, project_title, last_seen_at, created_at
      FROM account_cards WHERE account_id = ? AND card_id = ?
    `).bind(accountKey, cardId).first();
    return row ? publicAccountCardFromRow(row) : null;
  }

  async function forgetAccountCard({ identity, cardId }) {
    const accountKey = requireAccountKey(identity);
    validateAccountCardId(cardId);
    await db.prepare('DELETE FROM account_cards WHERE account_id = ? AND card_id = ?')
      .bind(accountKey, cardId).run();
    return { forgotten: true };
  }

  // ---- Places, artworks and who may see them ------------------------------

  const ARTWORK_SELECT = `
    SELECT a.*, p.title AS project_title, p.current_revision AS latest_revision,
      dc.token_hash, dc.card_id AS token_card_id, dc.turned_on_at, dc.software, dc.state AS daily_state,
      COALESCE(os.version, 0) AS owner_set_version,
      ab.project_id AS build_project_id, ab.revision AS build_revision, ab.owner_set_version AS build_owner_set_version,
      ab.evidence_key AS build_evidence_key, ab.document_id AS build_document_id, ab.fingerprint AS build_fingerprint,
      ab.wiring AS build_wiring, ab.problem AS build_problem,
      lk.payload AS linked_payload, rd.payload AS round_payload
    FROM artworks a
    JOIN projects p ON p.id = a.project_id
    JOIN places pl ON pl.id = a.place_id
    LEFT JOIN artwork_daily_checks dc ON dc.artwork_id = a.id
    LEFT JOIN artwork_owner_sets os ON os.artwork_id = a.id
    LEFT JOIN artwork_builds ab ON ab.artwork_id = a.id
    LEFT JOIN place_links lk ON lk.place_id = a.place_id
    LEFT JOIN place_rounds rd ON rd.place_id = a.place_id
  `;

  // The plate codes the art registry says this person keeps, as one JSON
  // array parameter. The router resolves them per request.
  function keptCodesJson(identity) {
    const codes = Array.isArray(identity?.keptPlateCodes)
      ? identity.keptPlateCodes.filter(code => typeof code === 'string' && REGISTRY_CODE.test(code))
      : [];
    return JSON.stringify(codes);
  }

  // Owners and workers see everything. A customer sees what a grant covers and
  // the artworks whose plate they keep in the registry. Anyone else sees nothing.
  function artworkScope(identity) {
    if (identity?.role === 'owner' || identity?.role === 'worker') return { sql: '', values: [] };
    if (identity?.role === 'customer' && typeof identity.accountId === 'string' && identity.accountId) {
      return {
        sql: `AND (EXISTS (
          SELECT 1 FROM artwork_access g
          WHERE g.account_id = ? AND (g.artwork_id = a.id OR g.place_id = a.place_id)
        ) OR a.registry_code IN (SELECT value FROM json_each(?)))`,
        values: [identity.accountId, keptCodesJson(identity)],
      };
    }
    return null;
  }

  const KEPT_PLACE_SQL = `EXISTS (
    SELECT 1 FROM artworks k
    WHERE k.place_id = pl.id AND k.registry_code IN (SELECT value FROM json_each(?))
  )`;

  function redactsAudit(identity) {
    return identity?.role === 'customer';
  }

  async function visibleArtworkRow(id, identity) {
    const scope = artworkScope(identity);
    const row = scope
      ? await db.prepare(`${ARTWORK_SELECT} WHERE a.id = ? ${scope.sql}`).bind(id, ...scope.values).first()
      : null;
    if (!row) fail('not_found', 'The requested library record was not found.', 404);
    return row;
  }

  async function visiblePlaceRow(id, identity) {
    let row = null;
    if (identity?.role === 'owner' || identity?.role === 'worker') {
      row = await db.prepare('SELECT * FROM places WHERE id = ?').bind(id).first();
    } else if (identity?.role === 'customer' && typeof identity.accountId === 'string' && identity.accountId) {
      row = await db.prepare(`
        SELECT pl.* FROM places pl
        WHERE pl.id = ? AND (EXISTS (
          SELECT 1 FROM artwork_access g
          WHERE g.account_id = ? AND (
            g.place_id = pl.id
            OR g.artwork_id IN (SELECT id FROM artworks WHERE place_id = pl.id)
          )
        ) OR ${KEPT_PLACE_SQL})
      `).bind(id, identity.accountId, keptCodesJson(identity)).first();
    }
    if (!row) fail('not_found', 'The requested library record was not found.', 404);
    return row;
  }

  async function officialProjectRow(id) {
    const row = await db.prepare(`
      SELECT id FROM projects WHERE id = ? AND deleted_at IS NULL AND draft_of_project_id IS NULL
    `).bind(id).first();
    if (!row) fail('not_found', 'The requested library record was not found.', 404);
    return row;
  }

  async function requirePlaceExists(id) {
    const row = await db.prepare('SELECT id FROM places WHERE id = ?').bind(id).first();
    if (!row) fail('not_found', 'The requested library record was not found.', 404);
  }

  async function requireCardFree(cardId, exceptArtworkId = null) {
    if (!cardId) return;
    const row = await db.prepare('SELECT id FROM artworks WHERE card_id = ?').bind(cardId).first();
    if (row && row.id !== exceptArtworkId) {
      fail('card_in_use', 'That card already belongs to another artwork.', 409);
    }
  }

  async function requirePlateFree(registryCode, exceptArtworkId = null) {
    if (!registryCode) return;
    const row = await db.prepare('SELECT id FROM artworks WHERE registry_code = ?').bind(registryCode).first();
    if (row && row.id !== exceptArtworkId) {
      fail('plate_in_use', 'That plate already belongs to another artwork.', 409);
    }
  }

  async function artworkAnswer(id, identity) {
    const row = await db.prepare(`${ARTWORK_SELECT} WHERE a.id = ?`).bind(id).first();
    return (await publicArtworks([row], identity))[0];
  }

  async function publicArtworks(rows, identity) {
    const isCustomer = redactsAudit(identity);
    const views = await daily.views(rows, { isCustomer, complete: !isCustomer && rows.length > 1 });
    return rows.map(row => publicArtworkFromRow(row, { redactAudit: isCustomer, dailyCheck: views[row.id] }));
  }

  // ---- The daily check ------------------------------------------------------
  // The rules are in dailyCheckService.js. These are its reads and writes.

  const daily = createDailyChecks({
    fail,
    nowMs: () => Date.parse(timestamp()),
    async rowsOfPlace({ tokenHash, id }) {
      const own = tokenHash
        ? ['SELECT x.place_id FROM artwork_daily_checks d JOIN artworks x ON x.id = d.artwork_id WHERE d.token_hash = ?', tokenHash]
        : ['SELECT place_id FROM artworks WHERE id = ?', id];
      return (await db.prepare(`${ARTWORK_SELECT} WHERE a.place_id = (${own[0]})`).bind(own[1]).all()).results || [];
    },
    readBuild: id => db.prepare('SELECT config, files, fingerprint FROM artwork_builds WHERE artwork_id = ?').bind(id).first(),
    async readEvidence(id) {
      const row = await db.prepare('SELECT evidence FROM artwork_daily_checks WHERE artwork_id = ?').bind(id).first();
      return row?.evidence ? JSON.parse(row.evidence) : null;
    },
    async saveCheck({ id, tokenHash, state, evidence, seen }) {
      const at = timestamp();
      await db.batch([
        db.prepare('UPDATE artwork_daily_checks SET state = ?, evidence = ?, updated_at = ? WHERE artwork_id = ? AND token_hash = ?')
          .bind(JSON.stringify(state), JSON.stringify(evidence), at, id, tokenHash),
        reportStatement(id, seen, at),
      ]);
    },
    async saveRound({ placeId, before, payload }) {
      const saved = await db.prepare(`
        INSERT INTO place_rounds (place_id, payload, updated_at) SELECT ?, ?, ?
        WHERE (SELECT payload FROM place_rounds WHERE place_id = ?) IS ?
        ON CONFLICT (place_id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at
        RETURNING place_id
      `).bind(placeId, payload, timestamp(), placeId, before).first();
      return Boolean(saved);
    },
    async saveBuild({ id, projectId, build, identity }) {
      await db.prepare(`
        INSERT INTO artwork_builds (artwork_id, project_id, revision, owner_set_version, evidence_key, document_id, fingerprint,
          wiring, problem, config, files, made_by, made_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (artwork_id) DO UPDATE SET
          project_id = excluded.project_id, revision = excluded.revision, owner_set_version = excluded.owner_set_version,
          evidence_key = excluded.evidence_key, document_id = excluded.document_id, fingerprint = excluded.fingerprint,
          wiring = excluded.wiring, problem = excluded.problem, config = excluded.config, files = excluded.files,
          made_by = excluded.made_by, made_at = excluded.made_at
      `).bind(id, projectId, build.revision, build.ownerSetVersion, build.evidenceKey, build.documentId, build.fingerprint,
        build.wiring, build.problem, build.config, build.files, actorEmail(identity), timestamp()).run();
    },
    // A new token turns the old one off. What the piece told before stays, except
    // its last ask, so a card that was just set up is not told to come back later.
    saveToken: ({ id, cardId, tokenHash, actor, idempotencyKey }) => dailyMutation({ id, actor, idempotencyKey, kind: 'turn-on-daily-check' }, at => db.prepare(`
      INSERT INTO artwork_daily_checks (artwork_id, token_hash, card_id, turned_on_by, turned_on_at, updated_at)
      SELECT id, ?, card_id, ?, ?, ? FROM artworks WHERE id = ? AND card_id = ?
      ON CONFLICT (artwork_id) DO UPDATE SET
        token_hash = excluded.token_hash, card_id = excluded.card_id, state = '{}', evidence = NULL,
        turned_on_by = excluded.turned_on_by, turned_on_at = excluded.turned_on_at, updated_at = excluded.updated_at
    `).bind(tokenHash, actorEmail(actor), at, at, id, cardId)),
    clearToken: ({ id, actor, idempotencyKey }) => dailyMutation({ id, actor, idempotencyKey, kind: 'turn-off-daily-check' }, at => db.prepare(
      'UPDATE artwork_daily_checks SET token_hash = NULL, card_id = NULL, state = \'{}\', evidence = NULL, software = NULL, updated_at = ? WHERE artwork_id = ?',
    ).bind(at, id)),
    saveSoftware: ({ id, software, actor, idempotencyKey }) => dailyMutation({ id, actor, idempotencyKey, kind: 'choose-card-software' }, at => db.prepare(
      'UPDATE artwork_daily_checks SET software = ?, software_by = ?, updated_at = ? WHERE artwork_id = ?',
    ).bind(software ? JSON.stringify(software) : null, actorEmail(actor), at, id)),
  });

  async function dailyMutation({ id, actor, idempotencyKey, kind }, statement) {
    await unusedKey(idempotencyKey);
    const at = timestamp();
    const attemptId = crypto.randomUUID();
    await artworkBatch([
      statement(at),
      mutationStatement(db, {
        actor, attemptId, idempotencyKey, kind, timestamp: at,
        conditionSql: 'EXISTS (SELECT 1 FROM artworks WHERE id = ?)', conditionValues: [id],
      }),
    ], { attemptId, idempotencyKey });
  }

  async function readDailyCheck({ id, identity }) {
    await visibleArtworkRow(id, identity);
    return daily.readDailyCheck({ id });
  }

  async function saveDailyBuild({ id, build, identity }) {
    await visibleArtworkRow(id, identity);
    return daily.saveDailyBuild({ id, build, identity });
  }

  async function turnOnDailyCheck({ id, tokenHash, actor, idempotencyKey }) {
    await visibleArtworkRow(id, actor);
    requireSharedRole(actor);
    await daily.turnOnDailyCheck({ id, tokenHash, actor, idempotencyKey });
    return artworkAnswer(id, actor);
  }

  async function turnOffDailyCheck({ id, actor, idempotencyKey }) {
    await visibleArtworkRow(id, actor);
    requireSharedRole(actor);
    await daily.turnOffDailyCheck({ id, actor, idempotencyKey });
    return artworkAnswer(id, actor);
  }

  async function chooseDailySoftware({ id, build, readPublished, actor, idempotencyKey }) {
    await visibleArtworkRow(id, actor);
    requireOwner(actor);
    await daily.chooseDailySoftware({ id, build, readPublished, actor, idempotencyKey });
    return artworkAnswer(id, actor);
  }

  // Runs one guarded batch. If it throws something unexpected, recheck lets the
  // caller turn a lost race into the same named failure the pre-check would give.
  async function artworkBatch(statements, { attemptId, idempotencyKey, recheck }) {
    try {
      await guardedBatch(statements, { attemptId, idempotencyKey });
    } catch (error) {
      if (error instanceof LibraryStoreError) throw error;
      if (recheck) await recheck();
      throw error;
    }
  }

  async function listArtworks({ identity }) {
    const scope = artworkScope(identity);
    if (!scope) return { places: [], artworks: [] };
    const { results: artworkRows } = await db.prepare(`
      ${ARTWORK_SELECT} WHERE 1 = 1 ${scope.sql}
      ORDER BY pl.name COLLATE NOCASE, a.place_id, a.position, a.name COLLATE NOCASE, a.id
    `).bind(...scope.values).all();
    let placeRows;
    if (!scope.sql) {
      ({ results: placeRows } = await db.prepare(
        'SELECT * FROM places ORDER BY name COLLATE NOCASE, id',
      ).all());
    } else {
      ({ results: placeRows } = await db.prepare(`
        SELECT pl.* FROM places pl
        WHERE (EXISTS (
          SELECT 1 FROM artwork_access g
          WHERE g.account_id = ? AND (
            g.place_id = pl.id
            OR g.artwork_id IN (SELECT id FROM artworks WHERE place_id = pl.id)
          )
        ) OR ${KEPT_PLACE_SQL})
        ORDER BY pl.name COLLATE NOCASE, pl.id
      `).bind(identity.accountId, keptCodesJson(identity)).all());
    }
    return {
      places: (placeRows || []).map(publicPlaceFromRow),
      artworks: await publicArtworks(artworkRows || [], identity),
    };
  }

  async function createPlace({ place, actor, idempotencyKey }) {
    requireCanAdd(actor);
    await unusedKey(idempotencyKey);
    const id = crypto.randomUUID();
    const createdAt = timestamp();
    const attemptId = crypto.randomUUID();
    await artworkBatch([
      db.prepare('INSERT INTO places (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)')
        .bind(id, place.name, createdAt, createdAt),
      mutationStatement(db, {
        actor,
        attemptId,
        conditionSql: 'EXISTS (SELECT 1 FROM places WHERE id = ?)',
        conditionValues: [id],
        idempotencyKey,
        kind: 'create-place',
        timestamp: createdAt,
      }),
    ], { attemptId, idempotencyKey });
    return publicPlaceFromRow(await db.prepare('SELECT * FROM places WHERE id = ?').bind(id).first());
  }

  async function updatePlace({ id, place, actor, idempotencyKey }) {
    await visiblePlaceRow(id, actor);
    requireStudioManager(actor);
    await unusedKey(idempotencyKey);
    const updatedAt = timestamp();
    const attemptId = crypto.randomUUID();
    await artworkBatch([
      db.prepare('UPDATE places SET name = ?, updated_at = ? WHERE id = ?').bind(place.name, updatedAt, id),
      mutationStatement(db, {
        actor,
        attemptId,
        conditionSql: 'EXISTS (SELECT 1 FROM places WHERE id = ?)',
        conditionValues: [id],
        idempotencyKey,
        kind: 'update-place',
        timestamp: updatedAt,
      }),
    ], { attemptId, idempotencyKey });
    return publicPlaceFromRow(await db.prepare('SELECT * FROM places WHERE id = ?').bind(id).first());
  }

  async function deletePlace({ id, actor, idempotencyKey }) {
    await visiblePlaceRow(id, actor);
    requireStudioManager(actor);
    await unusedKey(idempotencyKey);
    const occupied = async () => {
      if (await db.prepare('SELECT 1 AS found FROM artworks WHERE place_id = ?').bind(id).first()) {
        fail('place_not_empty', 'This place still holds artworks.', 409);
      }
    };
    await occupied();
    const guard = await protectAccess(actor, 'NOT EXISTS (SELECT 1 FROM artwork_access WHERE place_id = ?)', [id]);
    const removedAt = timestamp();
    const attemptId = crypto.randomUUID();
    await artworkBatch([
      mutationStatement(db, {
        actor,
        attemptId,
        conditionSql: 'NOT EXISTS (SELECT 1 FROM artworks WHERE place_id = ?)' + guard.sql,
        conditionValues: [id, ...guard.values],
        idempotencyKey,
        kind: 'delete-place',
        timestamp: removedAt,
      }),
      db.prepare('DELETE FROM artwork_access WHERE place_id = ?').bind(id),
      db.prepare('DELETE FROM place_scenes WHERE place_id = ?').bind(id),
      db.prepare('DELETE FROM place_links WHERE place_id = ?').bind(id),
      db.prepare('DELETE FROM place_rounds WHERE place_id = ?').bind(id),
      db.prepare('DELETE FROM places WHERE id = ?').bind(id),
    ], { attemptId, idempotencyKey, recheck: occupied });
    return { deleted: true };
  }

  async function createArtwork({ artwork, actor, idempotencyKey }) {
    requireCanAdd(actor);
    // A plate decides who sees a piece (its registry keeper does), and who sees
    // stays an owner's decision, so a worker adds pieces without one.
    if (artwork.registryCode && actor?.role !== 'owner') {
      fail('forbidden', 'Only an owner may set a plate code. Add the piece without one, and the owner can add it.', 403);
    }
    await unusedKey(idempotencyKey);
    await requirePlaceExists(artwork.placeId);
    await officialProjectRow(artwork.projectId);
    await requireCardFree(artwork.cardId);
    await requirePlateFree(artwork.registryCode ?? null);
    const id = crypto.randomUUID();
    const createdAt = timestamp();
    const attemptId = crypto.randomUUID();
    await artworkBatch([
      db.prepare(`
        INSERT INTO artworks (id, name, place_id, project_id, card_id, position, registry_code, card_hostname, card_address, plug_note, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(
        id, artwork.name, artwork.placeId, artwork.projectId, artwork.cardId, artwork.position ?? 0, artwork.registryCode ?? null,
        artwork.cardId ? artwork.cardHostname ?? null : null, artwork.cardId ? artwork.cardAddress ?? null : null, artwork.plugNote ?? null, createdAt, createdAt,
      ),
      mutationStatement(db, {
        actor,
        attemptId,
        conditionSql: 'EXISTS (SELECT 1 FROM artworks WHERE id = ?)',
        conditionValues: [id],
        idempotencyKey,
        kind: 'create-artwork',
        timestamp: createdAt,
      }),
    ], { attemptId, idempotencyKey, recheck: async () => {
      await requireCardFree(artwork.cardId);
      await requirePlateFree(artwork.registryCode ?? null);
    } });
    return artworkAnswer(id, actor);
  }

  async function updateArtwork({ id, changes, actor, idempotencyKey }) {
    const current = await visibleArtworkRow(id, actor);
    requireStudioManager(actor);
    await unusedKey(idempotencyKey);
    const next = {
      name: changes.name ?? current.name,
      placeId: changes.placeId ?? current.place_id,
      projectId: changes.projectId ?? current.project_id,
      cardId: changes.cardId === undefined ? current.card_id : changes.cardId,
      position: changes.position ?? current.position,
      registryCode: changes.registryCode === undefined ? current.registry_code ?? null : changes.registryCode,
      plugNote: changes.plugNote === undefined ? current.plug_note ?? null : changes.plugNote,
    };
    if (next.registryCode !== (current.registry_code ?? null) && actor.role !== 'owner') {
      fail('owner_access_required', 'Only an Owner may change the plate code.', 403);
    }
    const guard = await protectAccess(actor, `
      EXISTS (SELECT 1 FROM artworks WHERE id = ? AND place_id = ? AND registry_code IS ?)
      AND (? = ? OR NOT EXISTS (SELECT 1 FROM artwork_access WHERE place_id IN (?, ?)))
    `, [id, current.place_id, current.registry_code ?? null, next.placeId, current.place_id, next.placeId, current.place_id]);
    if (next.placeId !== current.place_id) await requirePlaceExists(next.placeId);
    if (next.projectId !== current.project_id) await officialProjectRow(next.projectId);
    if (next.cardId !== current.card_id) await requireCardFree(next.cardId, id);
    if (next.registryCode !== (current.registry_code ?? null)) await requirePlateFree(next.registryCode, id);
    // A different project starts with nothing sent and nothing installed.
    const projectChanged = next.projectId !== current.project_id;
    // A different card holds nothing yet, whatever the card before it held.
    const cardChanged = next.cardId !== current.card_id;
    const nothingInstalled = projectChanged || cardChanged ? 1 : 0;
    const updatedAt = timestamp();
    const attemptId = crypto.randomUUID();
    await artworkBatch([
      mutationStatement(db, {
        actor,
        attemptId,
        conditionSql: 'EXISTS (SELECT 1 FROM artworks WHERE id = ?)' + guard.sql,
        conditionValues: [id, ...guard.values],
        idempotencyKey,
        kind: 'update-artwork',
        timestamp: updatedAt,
      }),
      db.prepare(`
        UPDATE artworks SET
          name = ?, place_id = ?, project_id = ?, card_id = ?, position = ?, registry_code = ?, plug_note = ?,
          card_hostname = COALESCE(?, CASE WHEN ? THEN NULL ELSE card_hostname END),
          card_address = COALESCE(?, CASE WHEN ? THEN NULL ELSE card_address END),
          published_revision = CASE WHEN ? THEN NULL ELSE published_revision END,
          published_at = CASE WHEN ? THEN NULL ELSE published_at END,
          published_by = CASE WHEN ? THEN NULL ELSE published_by END,
          installed_revision = CASE WHEN ? THEN NULL ELSE installed_revision END,
          installed_at = CASE WHEN ? THEN NULL ELSE installed_at END,
          firmware_version = CASE WHEN ? THEN NULL ELSE firmware_version END,
          build_number = CASE WHEN ? THEN NULL ELSE build_number END,
          seen_at = CASE WHEN ? THEN NULL ELSE seen_at END,
          resume = CASE WHEN ? THEN NULL ELSE resume END,
          updated_at = ?
        WHERE id = ?
      `).bind(
        next.name, next.placeId, next.projectId, next.cardId, next.position, next.registryCode, next.plugNote,
        next.cardId ? changes.cardHostname ?? null : null, cardChanged ? 1 : 0,
        next.cardId ? changes.cardAddress ?? null : null, cardChanged ? 1 : 0,
        projectChanged ? 1 : 0, projectChanged ? 1 : 0, projectChanged ? 1 : 0,
        nothingInstalled, nothingInstalled,
        cardChanged ? 1 : 0, cardChanged ? 1 : 0, cardChanged ? 1 : 0,
        // The look of another project is no use. A replaced card takes over from it.
        projectChanged ? 1 : 0,
        updatedAt, id,
      ),
      // The card's token opened this piece for that card only.
      ...(cardChanged ? [db.prepare('DELETE FROM artwork_daily_checks WHERE artwork_id = ?').bind(id)] : []),
      ...(cardChanged || projectChanged ? [db.prepare('DELETE FROM artwork_builds WHERE artwork_id = ?').bind(id)] : []),
    ], { attemptId, idempotencyKey, recheck: async () => {
      await requireCardFree(next.cardId, id);
      await requirePlateFree(next.registryCode, id);
    } });
    return artworkAnswer(id, actor);
  }

  async function deleteArtwork({ id, actor, idempotencyKey }) {
    await visibleArtworkRow(id, actor);
    requireStudioManager(actor);
    await unusedKey(idempotencyKey);
    const guard = await protectAccess(actor, `
      EXISTS (SELECT 1 FROM artworks WHERE id = ? AND registry_code IS NULL
        AND NOT EXISTS (SELECT 1 FROM artwork_access WHERE artwork_id = artworks.id OR place_id = artworks.place_id))
      AND NOT EXISTS (SELECT 1 FROM artwork_links WHERE artwork_id = ? AND revoked_at IS NULL)
    `, [id, id]);
    const removedAt = timestamp();
    const attemptId = crypto.randomUUID();
    const { results: photos } = await db.prepare(
      'SELECT photo_key FROM artwork_reports WHERE artwork_id = ? AND photo_key IS NOT NULL',
    ).bind(id).all();
    await artworkBatch([
      mutationStatement(db, {
        actor,
        attemptId,
        conditionSql: 'EXISTS (SELECT 1 FROM artworks WHERE id = ?)' + guard.sql,
        conditionValues: [id, ...guard.values],
        idempotencyKey,
        kind: 'delete-artwork',
        timestamp: removedAt,
      }),
      db.prepare('DELETE FROM artwork_access WHERE artwork_id = ?').bind(id),
      db.prepare('DELETE FROM artwork_links WHERE artwork_id = ?').bind(id),
      db.prepare('DELETE FROM artwork_checks WHERE artwork_id = ?').bind(id),
      db.prepare('DELETE FROM artwork_owner_sets WHERE artwork_id = ?').bind(id),
      db.prepare('DELETE FROM artwork_daily_checks WHERE artwork_id = ?').bind(id),
      db.prepare('DELETE FROM artwork_builds WHERE artwork_id = ?').bind(id),
      db.prepare('DELETE FROM artwork_reports WHERE artwork_id = ?').bind(id),
      db.prepare('DELETE FROM artworks WHERE id = ?').bind(id),
    ], { attemptId, idempotencyKey });
    await cleanupObjects((photos || []).map(row => row.photo_key));
    return { deleted: true };
  }

  async function publishArtwork({ id, revision, actor, idempotencyKey }) {
    const current = await visibleArtworkRow(id, actor);
    requireSharedRole(actor);
    await unusedKey(idempotencyKey);
    const exists = async () => {
      const found = await db.prepare(
        'SELECT 1 AS found FROM project_revisions WHERE project_id = ? AND revision = ?',
      ).bind(current.project_id, revision).first();
      if (!found) fail('revision_unavailable', 'The project has no such version.', 409);
    };
    await exists();
    const publishedAt = timestamp();
    const attemptId = crypto.randomUUID();
    await artworkBatch([
      db.prepare(`
        UPDATE artworks SET published_revision = ?, published_at = ?, published_by = ?, updated_at = ?
        WHERE id = ?
      `).bind(revision, publishedAt, actorEmail(actor), publishedAt, id),
      mutationStatement(db, {
        actor,
        attemptId,
        conditionSql: `EXISTS (
          SELECT 1 FROM project_revisions WHERE project_id = ? AND revision = ?
        )`,
        conditionValues: [current.project_id, revision],
        idempotencyKey,
        kind: 'publish-artwork',
        timestamp: publishedAt,
      }),
    ], { attemptId, idempotencyKey, recheck: exists });
    return artworkAnswer(id, actor);
  }

  async function readPublishedArtwork({ id, identity }) {
    return readPublishedRow(await visibleArtworkRow(id, identity), identity);
  }

  async function readPublishedRow(current, identity) {
    if (current.published_revision === null || current.published_revision === undefined) {
      fail('nothing_published', 'No version has been sent for this artwork yet.', 409);
    }
    const source = await db.prepare(`
      SELECT * FROM project_revisions WHERE project_id = ? AND revision = ?
    `).bind(current.project_id, current.published_revision).first();
    if (!source) fail('revision_unavailable', 'The project has no such version.', 409);
    const project = validatePortableProject(
      await readBody(source.object_key, source.content_hash),
      { maxBytes },
    );
    return {
      artwork: publicArtworkFromRow(current, { redactAudit: redactsAudit(identity) }),
      project,
    };
  }

  // A browser near the card says what it saw. Always counts as "seen". Fields
  // that are left out keep what they had. Not audited, like account cards.
  async function reportArtwork({ id, report, identity }) {
    await visibleArtworkRow(id, identity);
    return applyReport(id, report, identity);
  }

  async function applyReport(id, report, identity) {
    await reportStatement(id, report, timestamp()).run();
    return artworkAnswer(id, identity);
  }

  function reportStatement(id, report, seenAt) {
    const hasInstalled = report.installedRevision !== undefined;
    return db.prepare(`
      UPDATE artworks SET
        seen_at = ?,
        installed_revision = COALESCE(?, installed_revision),
        installed_at = CASE WHEN ? THEN ? ELSE installed_at END,
        firmware_version = COALESCE(?, firmware_version),
        build_number = COALESCE(?, build_number),
        card_hostname = COALESCE(?, card_hostname),
        card_address = COALESCE(?, card_address),
        resume = COALESCE(?, resume)
      WHERE id = ?
    `).bind(
      seenAt,
      hasInstalled ? report.installedRevision : null,
      hasInstalled ? 1 : 0, seenAt,
      report.firmwareVersion ?? null,
      report.buildNumber ?? null,
      report.hostname ?? null,
      report.address ?? null,
      report.resume ? JSON.stringify(report.resume) : null,
      id,
    );
  }

  // ---- Private links for the phone player ---------------------------------

  async function linkAnswer(artworkId) {
    const row = await db.prepare(
      'SELECT created_at FROM artwork_links WHERE artwork_id = ? AND revoked_at IS NULL',
    ).bind(artworkId).first();
    return { link: publicLinkFromRow(row) };
  }

  async function readArtworkLink({ id, identity }) {
    await visibleArtworkRow(id, identity);
    requireSharedRole(identity);
    return linkAnswer(id);
  }

  // A new link turns the old one off. The caller makes the token and passes its hash.
  async function createArtworkLink({ id, tokenHash, actor, idempotencyKey }) {
    await visibleArtworkRow(id, actor);
    requireSharedRole(actor);
    await unusedKey(idempotencyKey);
    const madeAt = timestamp();
    const attemptId = crypto.randomUUID();
    await artworkBatch([
      db.prepare('UPDATE artwork_links SET revoked_at = ? WHERE artwork_id = ? AND revoked_at IS NULL').bind(madeAt, id),
      db.prepare(`
        INSERT INTO artwork_links (id, artwork_id, token_hash, created_by, created_at)
        VALUES (?, ?, ?, ?, ?)
      `).bind(crypto.randomUUID(), id, tokenHash, actorEmail(actor), madeAt),
      mutationStatement(db, {
        actor,
        attemptId,
        conditionSql: 'EXISTS (SELECT 1 FROM artworks WHERE id = ?)',
        conditionValues: [id],
        idempotencyKey,
        kind: 'create-artwork-link',
        timestamp: madeAt,
      }),
    ], { attemptId, idempotencyKey });
    return linkAnswer(id);
  }

  async function revokeArtworkLink({ id, actor, idempotencyKey }) {
    await visibleArtworkRow(id, actor);
    requireSharedRole(actor);
    await unusedKey(idempotencyKey);
    const revokedAt = timestamp();
    const attemptId = crypto.randomUUID();
    await artworkBatch([
      db.prepare('UPDATE artwork_links SET revoked_at = ? WHERE artwork_id = ? AND revoked_at IS NULL').bind(revokedAt, id),
      mutationStatement(db, {
        actor,
        attemptId,
        conditionSql: 'EXISTS (SELECT 1 FROM artworks WHERE id = ?)',
        conditionValues: [id],
        idempotencyKey,
        kind: 'revoke-artwork-link',
        timestamp: revokedAt,
      }),
    ], { attemptId, idempotencyKey });
    return linkAnswer(id);
  }

  // The artwork a live link opens. Unknown, malformed and turned-off links are
  // the same answer. The lookup is by hash, so no token is ever compared.
  async function pieceRow(tokenHash) {
    const row = typeof tokenHash === 'string' && /^[0-9a-f]{64}$/.test(tokenHash)
      ? await db.prepare(`
        ${ARTWORK_SELECT}
        JOIN artwork_links l ON l.artwork_id = a.id
        WHERE l.token_hash = ? AND l.revoked_at IS NULL
      `).bind(tokenHash).first()
      : null;
    if (!row) fail('not_found', 'The requested library record was not found.', 404);
    return row;
  }

  const PIECE_VIEWER = { role: 'customer' };

  async function readPieceVersion({ tokenHash }) {
    const row = await pieceRow(tokenHash);
    if (row.published_revision === null || row.published_revision === undefined) {
      fail('nothing_published', 'No version has been sent for this artwork yet.', 409);
    }
    return {
      artwork: {
        artworkId: row.id,
        registryCode: row.registry_code ?? null,
        name: row.name,
        publishedRevision: row.published_revision ?? null,
        publishedAt: row.published_at ?? null,
        installedRevision: row.installed_revision ?? null,
      },
    };
  }

  async function readPiecePublished({ tokenHash }) {
    return readPublishedRow(await pieceRow(tokenHash), PIECE_VIEWER);
  }

  async function reportPiece({ tokenHash, report }) {
    const row = await pieceRow(tokenHash);
    return applyReport(row.id, report, PIECE_VIEWER);
  }

  // ---- Build, test and hand over checks ------------------------------------
  // Not audited, like reports: a repeat of the same answer changes nothing.

  async function listPieceChecks({ identity }) {
    requireSharedRole(identity);
    const [own, results, plates] = await db.batch([
      db.prepare('SELECT id, label FROM piece_checks ORDER BY created_at, id'),
      db.prepare('SELECT artwork_id, check_id, done, detail, updated_at FROM artwork_checks'),
      db.prepare('SELECT id AS artworkId, registry_code AS code FROM artworks WHERE registry_code IS NOT NULL'),
    ]);
    const byArtwork = {};
    for (const row of results.results) {
      byArtwork[row.artwork_id] ||= {};
      byArtwork[row.artwork_id][row.check_id] = publicCheckResult({ done: row.done, detail: row.detail, updatedAt: row.updated_at });
    }
    return { own: own.results, results: byArtwork, plates: plates.results };
  }

  async function addOwnCheck({ label, identity }) {
    requireSharedRole(identity);
    const same = () => db.prepare('SELECT id, label FROM piece_checks WHERE lower(label) = lower(?)').bind(label).first();
    const known = await same();
    if (known) return known;
    // The count is part of the write, so two people adding at once cannot pass the limit.
    await db.prepare(`
      INSERT INTO piece_checks (id, label, created_by, created_at)
      SELECT ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM piece_checks) < ?
      ON CONFLICT DO NOTHING
    `).bind(`own-${crypto.randomUUID()}`, label, actorEmail(identity), timestamp(), OWN_CHECKS_MAX).run();
    const added = await same();
    if (!added) fail('too_many_checks', 'A piece can have 24 checks of your own.', 409);
    return added;
  }

  async function removeOwnCheck({ id, identity }) {
    requireStudioManager(identity);
    await db.batch([
      db.prepare('DELETE FROM artwork_checks WHERE check_id = ?').bind(id),
      db.prepare('DELETE FROM piece_checks WHERE id = ?').bind(id),
    ]);
    return { deleted: true };
  }

  async function recordCheck({ id, checkId, result, identity }) {
    requireSharedRole(identity);
    await visibleArtworkRow(id, identity);
    if (isOwnCheckId(checkId)) {
      const known = await db.prepare('SELECT id FROM piece_checks WHERE id = ?').bind(checkId).first();
      if (!known) fail('not_found', 'The requested library record was not found.', 404);
    }
    const updatedAt = timestamp();
    await db.prepare(`
      INSERT INTO artwork_checks (artwork_id, check_id, done, detail, updated_by, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (artwork_id, check_id) DO UPDATE SET
        done = excluded.done, detail = excluded.detail, updated_by = excluded.updated_by, updated_at = excluded.updated_at
    `).bind(id, checkId, result.done ? 1 : 0, JSON.stringify(result.detail), actorEmail(identity), updatedAt).run();
    return publicCheckResult({ ...result, updatedAt });
  }

  // ---- What the people who live with a piece chose ------------------------

  const ownerSetRow = id => db.prepare('SELECT owner_set, version, updated_at FROM artwork_owner_sets WHERE artwork_id = ?').bind(id).first();

  async function readOwnerSet({ id, identity }) {
    await visibleArtworkRow(id, identity);
    return publicOwnerSet(await ownerSetRow(id));
  }

  // Two people may have the piece open. The second to save is told, and never
  // writes over the first.
  async function saveOwnerSet({ id, set, baseVersion, identity }) {
    await visibleArtworkRow(id, identity);
    const updatedAt = timestamp();
    const saved = await db.prepare(`
      INSERT INTO artwork_owner_sets (artwork_id, owner_set, version, updated_at)
      SELECT ?, ?, 1, ? WHERE ? = 0 OR EXISTS (SELECT 1 FROM artwork_owner_sets WHERE artwork_id = ?)
      ON CONFLICT (artwork_id) DO UPDATE SET
        owner_set = excluded.owner_set, version = artwork_owner_sets.version + 1, updated_at = excluded.updated_at
        WHERE artwork_owner_sets.version = ?
      RETURNING owner_set, version, updated_at
    `).bind(id, JSON.stringify(set), updatedAt, baseVersion, id, baseVersion).first();
    if (!saved) fail('set_changed', 'These looks were changed on another device.', 409);
    return publicOwnerSet(saved);
  }

  // ---- Scenes of a place --------------------------------------------------

  async function placeSceneRows(placeId) {
    const { results } = await db.prepare(
      'SELECT * FROM place_scenes WHERE place_id = ? ORDER BY lower(name), id',
    ).bind(placeId).all();
    return results || [];
  }

  async function artworkIdsInPlace(placeId, identity) {
    const scope = artworkScope(identity);
    if (!scope) return new Set();
    const { results } = await db.prepare(
      `SELECT a.id FROM artworks a WHERE a.place_id = ? ${scope.sql}`,
    ).bind(placeId, ...scope.values).all();
    return new Set((results || []).map(row => row.id));
  }

  async function listPlaceScenes({ placeId, identity }) {
    await visiblePlaceRow(placeId, identity);
    const scenes = (await placeSceneRows(placeId)).map(publicSceneFromRow);
    if (identity?.role === 'owner' || identity?.role === 'worker') return { scenes };
    const visible = await artworkIdsInPlace(placeId, identity);
    return { scenes: scenes.map(scene => sceneForViewer(scene, visible)).filter(Boolean) };
  }

  // ---- Which pieces of a place play together ------------------------------

  const placeLinkPayload = async placeId => (await db.prepare(
    'SELECT payload FROM place_links WHERE place_id = ?',
  ).bind(placeId).first())?.payload ?? null;

  async function placeLinkFacts(placeId, identity) {
    return {
      payload: await placeLinkPayload(placeId),
      inPlace: await artworkIdsInPlace(placeId, { role: 'owner' }),
      visible: await artworkIdsInPlace(placeId, identity),
      isMaker: identity?.role === 'owner' || identity?.role === 'worker',
    };
  }

  async function readPlaceLink({ placeId, identity }) {
    await visiblePlaceRow(placeId, identity);
    return publicPlaceLink(await placeLinkFacts(placeId, identity));
  }

  async function savePlaceLink({ placeId, change, actor, idempotencyKey }) {
    await visiblePlaceRow(placeId, actor);
    await unusedKey(idempotencyKey);
    const facts = await placeLinkFacts(placeId, actor);
    const refused = placeLinkRefusal({ linked: change.linked || Object.keys(change.playing?.own || {}), ...facts });
    if (refused === 'not_found') fail('not_found', 'The requested library record was not found.', 404);
    if (refused) fail(refused, 'Every linked piece must be an artwork of this place.', 400);
    const payload = nextPlaceLinkPayload({ change, ...facts });
    const updatedAt = timestamp();
    const attemptId = crypto.randomUUID();
    await artworkBatch([
      // What was allowed was allowed against the list as it was read.
      mutationStatement(db, {
        actor,
        attemptId,
        conditionSql: '(SELECT payload FROM place_links WHERE place_id = ?) IS ?',
        conditionValues: [placeId, facts.payload],
        idempotencyKey,
        kind: 'save-place-link',
        timestamp: updatedAt,
      }),
      db.prepare(`
        INSERT INTO place_links (place_id, payload, updated_by, updated_at) VALUES (?, ?, ?, ?)
        ON CONFLICT (place_id) DO UPDATE SET
          payload = excluded.payload, updated_by = excluded.updated_by, updated_at = excluded.updated_at
      `).bind(placeId, payload, actorEmail(actor), updatedAt),
    ], { attemptId, idempotencyKey, recheck: async () => {
      if (await placeLinkPayload(placeId) !== facts.payload) fail('link_changed', 'The linked pieces were changed on another device.', 409);
    } });
    return publicPlaceLink({ ...facts, payload });
  }

  async function checkSceneAgainstPlace(placeId, rows, { name, payload, exceptSceneId = null }) {
    if (payload) {
      const inPlace = await artworkIdsInPlace(placeId, { role: 'owner' });
      if (payload.pieces.some(piece => !inPlace.has(piece.artworkId))) {
        fail('scene_piece_unknown', 'Every piece in a mood must be an artwork of this place.', 400);
      }
    }
    if (name !== undefined) {
      const key = sceneNameKey(name);
      if (rows.some(row => row.id !== exceptSceneId && sceneNameKey(row.name) === key)) {
        fail('scene_name_in_use', 'This place already has a mood with that name.', 409);
      }
    }
  }

  async function createPlaceScene({ placeId, scene, actor, idempotencyKey }) {
    await visiblePlaceRow(placeId, actor);
    requireSharedRole(actor);
    await unusedKey(idempotencyKey);
    const rows = await placeSceneRows(placeId);
    if (rows.length >= SCENES_PER_PLACE) fail('too_many_scenes', 'A place can hold 24 moods.', 409);
    await checkSceneAgainstPlace(placeId, rows, scene);
    const id = crypto.randomUUID();
    const createdAt = timestamp();
    const attemptId = crypto.randomUUID();
    const recheck = async () => {
      const again = await placeSceneRows(placeId);
      if (again.length >= SCENES_PER_PLACE) fail('too_many_scenes', 'A place can hold 24 moods.', 409);
      await checkSceneAgainstPlace(placeId, again, { name: scene.name });
    };
    await artworkBatch([
      db.prepare(`
        INSERT INTO place_scenes (id, place_id, name, payload, created_by, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).bind(id, placeId, scene.name, JSON.stringify(scene.payload), actorEmail(actor), createdAt, createdAt),
      mutationStatement(db, {
        actor,
        attemptId,
        conditionSql: 'EXISTS (SELECT 1 FROM place_scenes WHERE id = ?)',
        conditionValues: [id],
        idempotencyKey,
        kind: 'create-place-scene',
        timestamp: createdAt,
      }),
    ], { attemptId, idempotencyKey, recheck });
    return publicSceneFromRow(await db.prepare('SELECT * FROM place_scenes WHERE id = ?').bind(id).first());
  }

  async function requireSceneRow(placeId, sceneId) {
    const row = await db.prepare('SELECT * FROM place_scenes WHERE id = ? AND place_id = ?').bind(sceneId, placeId).first();
    if (!row) fail('not_found', 'The requested library record was not found.', 404);
    return row;
  }

  async function updatePlaceScene({ placeId, sceneId, changes, actor, idempotencyKey }) {
    await visiblePlaceRow(placeId, actor);
    requireSharedRole(actor);
    await unusedKey(idempotencyKey);
    const current = await requireSceneRow(placeId, sceneId);
    await checkSceneAgainstPlace(placeId, await placeSceneRows(placeId), { ...changes, exceptSceneId: sceneId });
    const updatedAt = timestamp();
    const attemptId = crypto.randomUUID();
    await artworkBatch([
      db.prepare('UPDATE place_scenes SET name = ?, payload = ?, updated_at = ? WHERE id = ?').bind(
        changes.name ?? current.name,
        changes.payload ? JSON.stringify(changes.payload) : current.payload,
        updatedAt,
        sceneId,
      ),
      mutationStatement(db, {
        actor,
        attemptId,
        conditionSql: 'EXISTS (SELECT 1 FROM place_scenes WHERE id = ?)',
        conditionValues: [sceneId],
        idempotencyKey,
        kind: 'update-place-scene',
        timestamp: updatedAt,
      }),
    ], {
      attemptId,
      idempotencyKey,
      recheck: async () => checkSceneAgainstPlace(placeId, await placeSceneRows(placeId), { name: changes.name, exceptSceneId: sceneId }),
    });
    return publicSceneFromRow(await db.prepare('SELECT * FROM place_scenes WHERE id = ?').bind(sceneId).first());
  }

  async function deletePlaceScene({ placeId, sceneId, actor, idempotencyKey }) {
    await visiblePlaceRow(placeId, actor);
    requireSharedRole(actor);
    await unusedKey(idempotencyKey);
    await requireSceneRow(placeId, sceneId);
    const removedAt = timestamp();
    const attemptId = crypto.randomUUID();
    await artworkBatch([
      mutationStatement(db, {
        actor,
        attemptId,
        conditionSql: 'EXISTS (SELECT 1 FROM place_scenes WHERE id = ?)',
        conditionValues: [sceneId],
        idempotencyKey,
        kind: 'delete-place-scene',
        timestamp: removedAt,
      }),
      db.prepare('DELETE FROM place_scenes WHERE id = ?').bind(sceneId),
    ], { attemptId, idempotencyKey });
    return { deleted: true };
  }

  async function listArtworkGrants({ targetAccount, identity }) {
    requireOwner(identity, { native: true });
    const { results } = await db.prepare(`
      SELECT * FROM artwork_access WHERE account_id = ? ORDER BY created_at, id
    `).bind(targetAccount?.id).all();
    return (results || []).map(publicArtworkGrantFromRow);
  }

  async function grantArtworkAccess({ targetAccount, placeId, artworkId, actor, idempotencyKey }) {
    requireOwner(actor, { native: true });
    await unusedKey(idempotencyKey);
    if (!targetAccount || targetAccount.role !== 'customer' || typeof targetAccount.id !== 'string') {
      fail('invalid_assignment', 'Grants need a customer account.', 400);
    }
    if (placeId) await requirePlaceExists(placeId);
    if (artworkId) {
      if (!await db.prepare('SELECT id FROM artworks WHERE id = ?').bind(artworkId).first()) {
        fail('not_found', 'The requested library record was not found.', 404);
      }
    }
    const existing = async () => (placeId
      ? db.prepare('SELECT * FROM artwork_access WHERE account_id = ? AND place_id = ?').bind(targetAccount.id, placeId)
      : db.prepare('SELECT * FROM artwork_access WHERE account_id = ? AND artwork_id = ?').bind(targetAccount.id, artworkId)
    ).first();
    const already = await existing();
    if (already) return { grant: publicArtworkGrantFromRow(already), created: false };
    const id = crypto.randomUUID();
    const createdAt = timestamp();
    const attemptId = crypto.randomUUID();
    try {
      await artworkBatch([
        db.prepare(`
          INSERT INTO artwork_access (id, account_id, place_id, artwork_id, created_by, created_at)
          VALUES (?, ?, ?, ?, ?, ?)
        `).bind(id, targetAccount.id, placeId ?? null, artworkId ?? null, actorEmail(actor), createdAt),
        mutationStatement(db, {
          actor,
          attemptId,
          conditionSql: 'EXISTS (SELECT 1 FROM artwork_access WHERE id = ?)',
          conditionValues: [id],
          idempotencyKey,
          kind: 'grant-artwork-access',
          timestamp: createdAt,
        }),
      ], { attemptId, idempotencyKey });
    } catch (error) {
      // Two identical grants raced. The one that lost reports the winner.
      const winner = await existing();
      if (winner) return { grant: publicArtworkGrantFromRow(winner), created: false };
      throw error;
    }
    const row = await db.prepare('SELECT * FROM artwork_access WHERE id = ?').bind(id).first();
    return { grant: publicArtworkGrantFromRow(row), created: true };
  }

  async function revokeArtworkAccess({ targetAccount, grantId, actor, idempotencyKey }) {
    requireOwner(actor, { native: true });
    await unusedKey(idempotencyKey);
    const row = await db.prepare(
      'SELECT id FROM artwork_access WHERE id = ? AND account_id = ?',
    ).bind(grantId, targetAccount?.id).first();
    if (!row) fail('not_found', 'The requested library record was not found.', 404);
    const removedAt = timestamp();
    const attemptId = crypto.randomUUID();
    await artworkBatch([
      mutationStatement(db, {
        actor,
        attemptId,
        idempotencyKey,
        kind: 'revoke-artwork-access',
        timestamp: removedAt,
      }),
      db.prepare('DELETE FROM artwork_access WHERE id = ? AND account_id = ?').bind(grantId, targetAccount.id),
    ], { attemptId, idempotencyKey });
    return { deleted: true };
  }

  return {
    listProjects,
    createProject,
    readProject,
    updateProject,
    duplicateProject,
    setArchived,
    deleteProject,
    listRevisions,
    restoreRevision,
    readAsset,
    writeAsset,
    exportBackup,
    importBackup,
    recovery,
    assignCustomerProject,
    unassignCustomerProject,
    listCustomerAssignments,
    listProjectDrafts,
    promoteDraft,
    listAccountCards,
    saveAccountCard,
    forgetAccountCard,
    listArtworks,
    createPlace,
    updatePlace,
    deletePlace,
    createArtwork,
    updateArtwork,
    deleteArtwork,
    publishArtwork,
    readPublishedArtwork,
    reportArtwork,
    listPieceChecks,
    addOwnCheck,
    removeOwnCheck,
    recordCheck,
    readOwnerSet,
    saveOwnerSet,
    readArtworkLink,
    createArtworkLink,
    revokeArtworkLink,
    readPieceVersion,
    readPiecePublished,
    reportPiece,
    readDailyCheck,
    saveDailyBuild,
    turnOnDailyCheck,
    turnOffDailyCheck,
    chooseDailySoftware,
    checkIn: daily.checkIn,
    readOffer: daily.readOffer,
    listArtworkGrants,
    grantArtworkAccess,
    revokeArtworkAccess,
    listPlaceScenes,
    createPlaceScene,
    updatePlaceScene,
    deletePlaceScene,
    readPlaceLink,
    savePlaceLink,
    createProjectShare,
    listProjectShares,
    revokeProjectShare,
    redeemProjectShare,
  };
}
