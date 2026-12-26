// Bringing work back: the full backup, its restore, and recently deleted
// projects. docs/recovery.md
//
// A full backup is read in small pages and restored in small steps, so neither
// has a size limit and either can be stopped and run again. A restore only adds
// what is missing. It never changes or removes a record that is already here.
import { canManageStudio } from '../../../../src/lib/studioAccess.js';
import { FULL_BACKUP_FORMAT, FULL_BACKUP_VERSION } from '../../../../src/lib/fullBackup.js';
import { canonicalJson, contentDetails } from './content.js';
import { LibraryValidationError, validatePortableProject, validateWorkspaceAsset } from './validation.js';

export const DELETED_KEEP_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const DELETED_PREFIX = 'deleted-projects/';
const BODY_PAGE_ROWS = 40;
const BODY_PAGE_BYTES = 4 * 1024 * 1024;
const ROWS_PER_STEP = 200;
const RECORD_ID = /^[a-zA-Z0-9_-]{1,128}$/;
const HASH = /^[0-9a-f]{64}$/;

const PROJECT_COLUMNS = [
  'id', 'embedded_project_id', 'title', 'archived', 'current_revision', 'created_at', 'updated_at',
  'created_by', 'last_editor', 'deleted_at', 'draft_of_project_id', 'draft_owner_account_id',
  'bound_card_id', 'bound_card_revision', 'summary_json', 'share_id',
];
const REVISION_COLUMNS = [
  'project_id', 'revision', 'archived', 'content_hash', 'byte_length', 'project_version', 'created_at', 'editor',
];
const RAW_PROJECT_COLUMNS = [...PROJECT_COLUMNS, 'current_object_key', 'current_hash', 'current_bytes'];
const RAW_REVISION_COLUMNS = [...REVISION_COLUMNS, 'object_key'];

// `parents` are the rows a record cannot exist without. A record whose parent
// did not come back is left out and counted, and the rest still goes in.
// Left out of a backup on purpose: passwords, sessions, sign-in codes, share
// links (they expire), access requests, and the daily check (artwork_daily_checks,
// artwork_builds, place_rounds): a card's way in is turned on again beside the
// card, and the rest is made again by itself. docs/recovery.md
export const BACKUP_TABLES = {
  accounts: {
    owner: true,
    columns: ['id', 'username', 'normalized_username', 'display_name', 'role', 'status', 'created_at', 'updated_at', 'staff_list_email', 'studio_admin'],
  },
  account_sign_in_emails: { owner: true, columns: ['email', 'account_id', 'google_subject', 'mandala_subject'] },
  projects: { columns: PROJECT_COLUMNS },
  project_revisions: { columns: REVISION_COLUMNS },
  project_assignments: {
    owner: true, key: ['customer_account_id', 'project_id'],
    columns: ['customer_account_id', 'project_id', 'assigned_by_account_id', 'created_at'],
    parents: { customer_account_id: 'accounts', project_id: 'projects', assigned_by_account_id: 'accounts' },
  },
  places: { owner: true, key: ['id'], columns: ['id', 'name', 'created_at', 'updated_at'] },
  artworks: {
    owner: true, key: ['id'], parents: { place_id: 'places', project_id: 'projects' },
    columns: ['id', 'name', 'place_id', 'position', 'project_id', 'card_id', 'published_revision', 'published_at', 'published_by',
      'installed_revision', 'installed_at', 'firmware_version', 'build_number', 'seen_at', 'created_at', 'updated_at',
      'registry_code', 'card_hostname', 'card_address', 'plug_note', 'resume'],
  },
  artwork_access: {
    owner: true, key: ['id'], parents: { account_id: 'accounts', place_id: 'places', artwork_id: 'artworks' },
    columns: ['id', 'account_id', 'place_id', 'artwork_id', 'created_by', 'created_at'],
  },
  artwork_links: {
    owner: true, key: ['id'], parents: { artwork_id: 'artworks' },
    columns: ['id', 'artwork_id', 'token_hash', 'created_by', 'created_at', 'revoked_at'],
  },
  artwork_owner_sets: {
    owner: true, key: ['artwork_id'], page: 40, parents: { artwork_id: 'artworks' },
    columns: ['artwork_id', 'owner_set', 'version', 'updated_at'],
  },
  artwork_reports: {
    owner: true, key: ['id'], parents: { artwork_id: 'artworks' },
    columns: ['id', 'artwork_id', 'registry_code', 'account_id', 'reply_email', 'saw', 'answered', 'restarted', 'brownouts', 'note',
      'created_at', 'seen_at', 'resolved_at'],
  },
  place_scenes: {
    owner: true, key: ['id'], parents: { place_id: 'places' },
    columns: ['id', 'place_id', 'name', 'payload', 'created_by', 'created_at', 'updated_at'],
  },
  place_links: {
    owner: true, key: ['place_id'], parents: { place_id: 'places' },
    columns: ['place_id', 'payload', 'updated_by', 'updated_at'],
  },
  piece_checks: { owner: true, key: ['id'], columns: ['id', 'label', 'created_by', 'created_at'] },
  artwork_checks: {
    owner: true, key: ['artwork_id', 'check_id'], parents: { artwork_id: 'artworks' },
    columns: ['artwork_id', 'check_id', 'done', 'detail', 'updated_by', 'updated_at'],
  },
  account_cards: {
    owner: true, key: ['account_id', 'card_id'], parents: { account_id: 'accounts' },
    columns: ['account_id', 'card_id', 'name', 'hostname', 'address', 'firmware_version', 'build_number', 'project_id', 'project_title', 'last_seen_at', 'created_at'],
  },
};

function fail(code, message, status) {
  throw new LibraryValidationError(code, message, status);
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isMaker(identity) {
  return identity?.role === 'owner' || identity?.role === 'worker';
}

function columnValues(columns) {
  return columns.map(column => `json_extract(j.value, '$.${column}')`).join(', ');
}

// Adds what `current` does not have: list items by id, and keys by name.
function addMissing(current, saved) {
  if (Array.isArray(current) && Array.isArray(saved)) {
    const ids = new Set(current.map(item => item?.id));
    return current.concat(saved.filter(item => item?.id !== undefined && !ids.has(item.id)));
  }
  if (!isRecord(current) || !isRecord(saved)) return current;
  const next = { ...current };
  for (const [key, value] of Object.entries(saved)) {
    if (!Object.hasOwn(next, key)) next[key] = value;
    else if (Array.isArray(value)) next[key] = addMissing(next[key], value);
  }
  return next;
}

export function createRecovery({ db, bucket, maxBytes, timestamp, readBody, readAsset, writeAsset }) {
  function requireMaker(identity) {
    if (!isMaker(identity)) fail('forbidden', 'This library operation is not allowed.', 403);
  }

  function requireOwner(identity) {
    if (identity?.role !== 'owner') fail('forbidden', 'Only an owner may perform this operation.', 403);
  }

  function tableFor(name, identity) {
    requireMaker(identity);
    const table = Object.hasOwn(BACKUP_TABLES, name) ? BACKUP_TABLES[name] : null;
    if (!table) fail('invalid_request', 'The backup has no such part.');
    if (table.owner) requireOwner(identity);
    return table;
  }

  function backupPlan({ identity }) {
    requireMaker(identity);
    return {
      format: FULL_BACKUP_FORMAT,
      version: FULL_BACKUP_VERSION,
      exportedAt: timestamp(),
      scope: identity.role === 'owner' ? 'studio' : 'projects',
      tables: Object.keys(BACKUP_TABLES).filter(name => identity.role === 'owner' || !BACKUP_TABLES[name].owner),
    };
  }

  // Which project rows this person's backup holds. The hidden original behind
  // someone's shared copy stays in, because the copy cannot exist without it.
  function projectFilter(identity, alias) {
    return identity.role === 'owner'
      ? `(${alias}.deleted_at IS NULL OR EXISTS (
          SELECT 1 FROM projects d WHERE d.draft_of_project_id = ${alias}.id AND d.deleted_at IS NULL))`
      : `(${alias}.deleted_at IS NULL AND ${alias}.draft_of_project_id IS NULL)`;
  }

  async function backupRows({ table: name, after = 0, identity }) {
    const table = tableFor(name, identity);
    const limit = table.page || ROWS_PER_STEP;
    const filter = name === 'projects' ? projectFilter(identity, 't')
      : name === 'project_revisions'
        ? `EXISTS (SELECT 1 FROM projects p WHERE p.id = t.project_id AND ${projectFilter(identity, 'p')})`
        : '1';
    const { results } = await db.prepare(`
      SELECT t.rowid AS backup_cursor, ${table.columns.map(column => `t.${column}`).join(', ')}
      FROM ${name} t WHERE t.rowid > ? AND ${filter} ORDER BY t.rowid LIMIT ${limit}
    `).bind(after).all();
    return {
      rows: results.map(({ backup_cursor: _cursor, ...row }) => row),
      next: results.length === limit ? results.at(-1).backup_cursor : null,
    };
  }

  // The saved documents, by content hash. One that cannot be read is named in
  // `missing` and never stops the rest of the backup.
  async function backupBodies({ after = 0, identity }) {
    requireMaker(identity);
    const { results } = await db.prepare(`
      SELECT r.id, r.object_key, r.content_hash, r.byte_length FROM project_revisions r
      JOIN projects p ON p.id = r.project_id
      WHERE r.id > ? AND ${projectFilter(identity, 'p')} ORDER BY r.id LIMIT ${BODY_PAGE_ROWS}
    `).bind(after).all();
    const bodies = [];
    const missing = [];
    let bytes = 0;
    let last = null;
    for (const row of results) {
      if (last !== null && bytes + row.byte_length > BODY_PAGE_BYTES) break;
      last = row;
      bytes += row.byte_length;
      try {
        bodies.push({ hash: row.content_hash, body: await readBody(row.object_key, row.content_hash) });
      } catch {
        missing.push(row.content_hash);
      }
    }
    const finished = !last || (last === results.at(-1) && results.length < BODY_PAGE_ROWS);
    return { bodies, missing, next: finished ? null : last.id };
  }

  function projectBodyKey(projectId, revision, hash) {
    return `projects/${projectId}/revisions/${revision}-${hash}.lw.json`;
  }

  async function existingProjects({ ids, identity }) {
    requireMaker(identity);
    if (!Array.isArray(ids) || !ids.every(id => typeof id === 'string')) fail('invalid_backup', 'The backup contains an invalid project.');
    const { results } = await db.prepare('SELECT id FROM projects WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(ids)).all();
    return { ids: results.map(row => row.id) };
  }

  // Step one of a restore: the documents. They are private and unreachable
  // until their project row exists.
  async function restoreBodies({ items, identity }) {
    requireMaker(identity);
    if (!Array.isArray(items) || !items.length || items.length > BODY_PAGE_ROWS) fail('invalid_request', 'Send 1 to 40 documents.');
    let stored = 0;
    const rejected = [];
    for (const item of items) {
      const usable = isRecord(item) && RECORD_ID.test(item.projectId || '')
        && Number.isInteger(item.revision) && item.revision >= 1 && HASH.test(item.hash || '');
      if (!usable) fail('invalid_backup', 'The backup contains an invalid document.');
      const details = await contentDetails(item.body);
      let valid = details.hash === item.hash;
      try { if (valid) validatePortableProject(item.body, { maxBytes }); } catch { valid = false; }
      if (!valid) { rejected.push(item.hash); continue; }
      await bucket.put(projectBodyKey(item.projectId, item.revision, item.hash), details.text, {
        httpMetadata: { contentType: 'application/json; charset=utf-8' },
        onlyIf: { etagDoesNotMatch: '*' },
        sha256: details.hash,
      });
      stored += 1;
    }
    return { stored, rejected };
  }

  async function storedBodyKeys(projectId) {
    const keys = new Set();
    let cursor;
    do {
      const page = await bucket.list({ prefix: `projects/${projectId}/revisions/`, cursor });
      for (const object of page.objects) keys.add(object.key);
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
    return keys;
  }

  function insertProjects(rows) {
    return db.prepare(`
      INSERT OR IGNORE INTO projects (${RAW_PROJECT_COLUMNS.join(', ')})
      SELECT ${columnValues(RAW_PROJECT_COLUMNS)} FROM json_each(?) j
      WHERE (json_extract(j.value, '$.draft_of_project_id') IS NULL
          OR EXISTS (SELECT 1 FROM projects WHERE id = json_extract(j.value, '$.draft_of_project_id')))
        AND (json_extract(j.value, '$.draft_owner_account_id') IS NULL
          OR EXISTS (SELECT 1 FROM accounts WHERE id = json_extract(j.value, '$.draft_owner_account_id')))
    `).bind(JSON.stringify(rows));
  }

  // A project that was already here keeps its own history untouched.
  function insertRevisions(rows, headKey) {
    const steps = [];
    for (let index = 0; index < rows.length; index += 1000) steps.push(rows.slice(index, index + 1000));
    return steps.map(step => db.prepare(`
      INSERT OR IGNORE INTO project_revisions (${RAW_REVISION_COLUMNS.join(', ')})
      SELECT ${columnValues(RAW_REVISION_COLUMNS)} FROM json_each(?) j
      WHERE EXISTS (SELECT 1 FROM projects WHERE id = json_extract(j.value, '$.project_id')
        ${headKey ? 'AND current_object_key = ?' : ''})
      ORDER BY json_extract(j.value, '$.project_id'), json_extract(j.value, '$.revision')
    `).bind(JSON.stringify(step), ...(headKey ? [headKey] : [])));
  }

  // Step two: one project with all its versions. Versions whose document did
  // not come back are left out. If the newest is one of them, the project opens
  // on the newest version that did.
  async function restoreProject({ project, revisions, identity }) {
    requireMaker(identity);
    if (!isRecord(project) || !RECORD_ID.test(project.id || '') || typeof project.embedded_project_id !== 'string'
      || !Array.isArray(revisions) || !revisions.every(row => isRecord(row) && row.project_id === project.id
        && Number.isInteger(row.revision) && row.revision >= 1 && HASH.test(row.content_hash || ''))) {
      fail('invalid_backup', 'The backup contains an invalid project.');
    }
    if (project.draft_of_project_id || project.draft_owner_account_id || project.deleted_at) requireOwner(identity);
    const existing = await db.prepare('SELECT deleted_at FROM projects WHERE id = ?').bind(project.id).first();
    if (existing) return { added: 0, present: 1, failed: 0, missingVersions: 0 };
    const stored = await storedBodyKeys(project.id);
    const kept = revisions
      .map(row => ({ ...row, object_key: projectBodyKey(project.id, row.revision, row.content_hash) }))
      .filter(row => stored.has(row.object_key))
      .sort((left, right) => left.revision - right.revision);
    const missingVersions = revisions.length - kept.length;
    if (!kept.length) return { added: 0, present: 0, failed: 1, missingVersions };
    const head = kept.find(row => row.revision === project.current_revision) || kept.at(-1);
    const row = {
      ...project,
      current_revision: head.revision,
      current_object_key: head.object_key,
      current_hash: head.content_hash,
      current_bytes: head.byte_length,
    };
    const results = await db.batch([insertProjects([row]), ...insertRevisions(kept, head.object_key)]);
    const added = results[0].meta.changes ? 1 : 0;
    return { added, present: 0, failed: 1 - added, missingVersions };
  }

  // People come back with their sign-in email and role, never a password or a
  // session. Someone who already has an account here keeps it, and `accountIds`
  // says which backed-up id is that person, so their pieces follow them.
  async function restoreAccounts({ accounts, emails, identity }) {
    requireOwner(identity);
    if (!Array.isArray(accounts) || !Array.isArray(emails) || accounts.length > ROWS_PER_STEP || emails.length > ROWS_PER_STEP
      || !accounts.every(row => isRecord(row) && RECORD_ID.test(row.id || ''))) {
      fail('invalid_backup', 'The backup contains an invalid account.');
    }
    const { results: here } = await db.prepare(`
      SELECT a.id, a.normalized_username, e.email, e.google_subject, e.mandala_subject
      FROM accounts a LEFT JOIN account_sign_in_emails e ON e.account_id = a.id
    `).all();
    const emailOf = new Map(emails.filter(isRecord).map(row => [row.account_id, row]));
    const accountIds = {};
    const fresh = [];
    for (const account of accounts) {
      const email = emailOf.get(account.id);
      const same = here.find(row => row.id === account.id)
        || here.find(row => email && (row.email === email.email
          || (email.google_subject && row.google_subject === email.google_subject)
          || (email.mandala_subject && row.mandala_subject === email.mandala_subject)))
        || here.find(row => row.normalized_username === account.normalized_username);
      if (same) accountIds[account.id] = same.id;
      else fresh.push(account);
    }
    let added = 0;
    if (fresh.length) {
      const columns = BACKUP_TABLES.accounts.columns;
      const emailColumns = BACKUP_TABLES.account_sign_in_emails.columns;
      const results = await db.batch([
        // The same unusable password a Google-only account is given.
        db.prepare(`
          INSERT OR IGNORE INTO accounts (${columns.join(', ')}, password_hash, must_change_password)
          SELECT ${columnValues(columns)}, 'passwordless', 0 FROM json_each(?) j
        `).bind(JSON.stringify(fresh)),
        db.prepare(`
          INSERT OR IGNORE INTO account_sign_in_emails (${emailColumns.join(', ')})
          SELECT ${columnValues(emailColumns)} FROM json_each(?) j
          WHERE EXISTS (SELECT 1 FROM accounts WHERE id = json_extract(j.value, '$.account_id'))
        `).bind(JSON.stringify(fresh.map(account => emailOf.get(account.id)).filter(Boolean))),
      ]);
      added = results[0].meta.changes;
    }
    return { added, present: accounts.length - fresh.length, failed: fresh.length - added, accountIds };
  }

  async function restoreRows({ table: name, rows, identity }) {
    const table = tableFor(name, identity);
    if (!table.key) fail('invalid_request', 'This part of a backup has its own step.');
    if (!Array.isArray(rows) || !rows.length || rows.length > ROWS_PER_STEP || !rows.every(isRecord)) {
      fail('invalid_backup', 'The backup contains an invalid record.');
    }
    const json = JSON.stringify(rows);
    const sameKey = table.key.map(column => `t.${column} = json_extract(j.value, '$.${column}')`).join(' AND ');
    const parents = Object.entries(table.parents || {}).map(([column, parent]) => `
      (json_extract(j.value, '$.${column}') IS NULL
        OR EXISTS (SELECT 1 FROM ${parent} WHERE id = json_extract(j.value, '$.${column}')))`);
    const [before, inserted] = await db.batch([
      db.prepare(`SELECT COUNT(*) AS count FROM json_each(?) j WHERE EXISTS (SELECT 1 FROM ${name} t WHERE ${sameKey})`).bind(json),
      db.prepare(`
        INSERT OR IGNORE INTO ${name} (${table.columns.join(', ')})
        SELECT ${columnValues(table.columns)} FROM json_each(?) j WHERE ${parents.length ? parents.join(' AND ') : '1'}
      `).bind(json),
    ]);
    const present = before.results[0].count;
    const added = inserted.meta.changes;
    return { added, present, failed: rows.length - present - added };
  }

  // Shared patterns and Pattern Lab drafts: only the ones that are gone are
  // added, as a new version on top of what is here.
  async function restoreAsset({ kind, value, identity, idempotencyKey }) {
    requireMaker(identity);
    const saved = validateWorkspaceAsset(kind, value, { maxBytes });
    let current = null;
    try {
      current = await readAsset({ kind, identity });
    } catch (error) {
      if (error?.code !== 'not_found') throw error;
    }
    const next = current ? addMissing(current.value, saved) : saved;
    if (current && canonicalJson(next) === canonicalJson(current.value)) return { added: 0, present: 1, failed: 0 };
    await writeAsset({ kind, value: next, baseRevision: current?.revision || 0, actor: identity, idempotencyKey });
    return { added: 1, present: 0, failed: 0 };
  }

  // ---- Recently deleted -------------------------------------------------

  function deletedKey(id) {
    return `${DELETED_PREFIX}${id}.json`;
  }

  async function readDeleted(id) {
    const object = RECORD_ID.test(id || '') ? await bucket.get(deletedKey(id)) : null;
    if (!object) fail('not_found', 'That project is no longer in Recently deleted.', 404);
    return JSON.parse(await object.text());
  }

  // Called by a delete just before its rows go. The documents stay where they
  // are; this note is all that is needed to put the rows back.
  async function keepDeleted({ id, title, deletedAt, projectIds }) {
    const ids = JSON.stringify(projectIds);
    const [projects, revisions, assignments] = (await db.batch([
      db.prepare('SELECT * FROM projects WHERE id IN (SELECT value FROM json_each(?))').bind(ids),
      db.prepare('SELECT * FROM project_revisions WHERE project_id IN (SELECT value FROM json_each(?))').bind(ids),
      db.prepare(`
        SELECT customer_account_id, project_id, assigned_by_account_id, created_at FROM project_assignments a
        WHERE EXISTS (SELECT 1 FROM projects p WHERE p.id IN (SELECT value FROM json_each(?))
          AND p.draft_of_project_id = a.project_id AND p.draft_owner_account_id = a.customer_account_id)
      `).bind(ids),
    ])).map(result => result.results);
    await bucket.put(deletedKey(id), JSON.stringify({ version: 1, id, title, deletedAt, projects, revisions, assignments }), {
      httpMetadata: { contentType: 'application/json; charset=utf-8' },
      // Object metadata is ASCII only, and a title may not be.
      customMetadata: { title: encodeURIComponent(title), deletedAt },
    });
  }

  async function eraseDeleted(note) {
    const keys = [...new Set(note.revisions.map(row => row.object_key))];
    const { results } = await db.prepare(`
      SELECT object_key FROM project_revisions WHERE object_key IN (SELECT value FROM json_each(?))
    `).bind(JSON.stringify(keys)).all();
    const used = new Set(results.map(row => row.object_key));
    const unused = keys.filter(key => !used.has(key));
    for (let index = 0; index < unused.length; index += 1000) await bucket.delete(unused.slice(index, index + 1000));
    await bucket.delete(deletedKey(note.id));
  }

  async function listDeleted({ identity }) {
    if (!canManageStudio(identity)) fail('forbidden', 'Only an Owner or Studio Admin may see deleted projects.', 403);
    const projects = [];
    const expired = [];
    let cursor;
    do {
      const page = await bucket.list({ prefix: DELETED_PREFIX, cursor, include: ['customMetadata'] });
      for (const object of page.objects) {
        const id = object.key.slice(DELETED_PREFIX.length, -'.json'.length);
        const { title = '', deletedAt = '' } = object.customMetadata || {};
        const goneAt = new Date(Date.parse(deletedAt) + DELETED_KEEP_DAYS * DAY_MS).toISOString();
        if (goneAt <= timestamp()) expired.push(id);
        else projects.push({ id, title: decodeURIComponent(title), deletedAt, goneAt });
      }
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
    // A few at a time, so opening this list stays quick.
    for (const id of expired.slice(0, 5)) {
      try { await eraseDeleted(await readDeleted(id)); } catch { /* The next look tries again. */ }
    }
    return { projects: projects.sort((left, right) => right.deletedAt.localeCompare(left.deletedAt)) };
  }

  async function putBackDeleted({ id, identity }) {
    if (!canManageStudio(identity)) fail('forbidden', 'Only an Owner or Studio Admin may put a project back.', 403);
    const note = await readDeleted(id);
    // Putting a customer's copy back gives that customer access again.
    if (note.projects.some(row => row.draft_of_project_id) || note.assignments.length) requireOwner(identity);
    const live = note.projects.map(row => ({ ...row, deleted_at: null, deletion_idempotency_key: null }));
    const originals = live.filter(row => !row.draft_of_project_id);
    const drafts = live.filter(row => row.draft_of_project_id);
    const assignmentColumns = BACKUP_TABLES.project_assignments.columns;
    await db.batch([
      ...(originals.length ? [insertProjects(originals)] : []),
      ...(drafts.length ? [insertProjects(drafts)] : []),
      // An original kept hidden for someone's shared copy, or a delete that
      // stopped halfway, still has its row.
      db.prepare(`
        UPDATE projects SET deleted_at = NULL, deletion_idempotency_key = NULL
        WHERE deleted_at IS NOT NULL AND id IN (SELECT value FROM json_each(?))
      `).bind(JSON.stringify(live.map(row => row.id))),
      ...insertRevisions(note.revisions),
      db.prepare(`
        INSERT OR IGNORE INTO project_assignments (${assignmentColumns.join(', ')})
        SELECT ${columnValues(assignmentColumns)} FROM json_each(?) j
        WHERE EXISTS (SELECT 1 FROM accounts WHERE id = json_extract(j.value, '$.customer_account_id'))
          AND EXISTS (SELECT 1 FROM accounts WHERE id = json_extract(j.value, '$.assigned_by_account_id'))
          AND EXISTS (SELECT 1 FROM projects WHERE id = json_extract(j.value, '$.project_id'))
      `).bind(JSON.stringify(note.assignments)),
    ]);
    if (!await db.prepare('SELECT 1 AS found FROM projects WHERE id = ? AND deleted_at IS NULL').bind(id).first()) {
      fail('not_found', 'The project could not be put back. Its original or its owner is gone.', 404);
    }
    await bucket.delete(deletedKey(id));
    return { restored: true, title: note.title };
  }

  async function eraseDeletedNow({ id, identity }) {
    if (!canManageStudio(identity)) fail('forbidden', 'Only an Owner or Studio Admin may erase a project.', 403);
    const note = await readDeleted(id);
    if (await db.prepare('SELECT 1 AS found FROM projects WHERE id = ? AND deleted_at IS NULL').bind(id).first()) {
      fail('revision_conflict', 'The project is in the library again.', 409);
    }
    await eraseDeleted(note);
    return { erased: true };
  }

  return {
    backupPlan, backupRows, backupBodies,
    existingProjects, restoreBodies, restoreProject, restoreAccounts, restoreRows, restoreAsset,
    keepDeleted, listDeleted, putBackDeleted, eraseDeletedNow,
  };
}
