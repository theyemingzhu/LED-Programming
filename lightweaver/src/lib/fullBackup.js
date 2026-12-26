// The full backup: everything the online library holds, in one file, and the
// way back from it. The server hands it out and takes it in in small steps, so
// a library of any size works and a stopped restore can simply be run again.
// docs/recovery.md

export const FULL_BACKUP_FORMAT = 'lightweaver.library-backup';
export const FULL_BACKUP_VERSION = 2;

const BODIES_PER_STEP = 40;
const STEP_BYTES = 4 * 1024 * 1024;
const ROWS_PER_STEP = 100;
// Parents before the records that hang from them.
const ROW_ORDER = [
  'places', 'artworks', 'project_assignments', 'artwork_access', 'artwork_links', 'artwork_owner_sets',
  'artwork_reports', 'place_scenes', 'place_links', 'piece_checks', 'artwork_checks', 'account_cards',
];
const ACCOUNT_COLUMNS = {
  projects: ['draft_owner_account_id'],
  project_assignments: ['customer_account_id', 'assigned_by_account_id'],
  artwork_access: ['account_id'],
  artwork_reports: ['account_id'],
  account_cards: ['account_id'],
};

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function isFullBackup(value) {
  return isRecord(value)
    && value.format === FULL_BACKUP_FORMAT
    && value.version === FULL_BACKUP_VERSION
    && typeof value.exportedAt === 'string'
    && Number.isFinite(Date.parse(value.exportedAt))
    && isRecord(value.tables)
    && Array.isArray(value.tables.projects)
    && Object.values(value.tables).every(rows => Array.isArray(rows) && rows.every(isRecord))
    && isRecord(value.bodies)
    && isRecord(value.assets);
}

/** Reads the whole library through `api` (the cloud library client's backup calls). */
export async function readFullBackup(api) {
  const plan = await api.backupPlan();
  const tables = {};
  for (const table of plan.tables) {
    tables[table] = [];
    let after = 0;
    do {
      const page = await api.backupRows(table, after);
      tables[table].push(...page.rows);
      after = page.next;
    } while (after);
  }
  const bodies = {};
  const missing = new Set();
  let after = 0;
  do {
    const page = await api.backupBodies(after);
    for (const { hash, body } of page.bodies) bodies[hash] = body;
    page.missing.forEach(hash => missing.add(hash));
    after = page.next;
  } while (after);
  // A save that landed while the backup was being read: its row is here and
  // its document may not be, or the other way round. Name what is not here.
  for (const row of tables.project_revisions) if (!bodies[row.content_hash]) missing.add(row.content_hash);
  const assets = {};
  for (const kind of ['custom-patterns', 'pattern-lab-drafts']) {
    try {
      assets[kind] = (await api.readAsset(kind)).value;
    } catch (error) {
      if (error?.code !== 'not_found') throw error;
    }
  }
  return {
    format: plan.format, version: plan.version, exportedAt: plan.exportedAt, scope: plan.scope,
    tables, bodies, assets, missing: [...missing].filter(hash => !bodies[hash]),
  };
}

function chunks(rows, { limit, bytesOf }) {
  const result = [];
  let current = [];
  let bytes = 0;
  for (const row of rows) {
    const size = bytesOf(row);
    if (current.length && (current.length >= limit || bytes + size > STEP_BYTES)) {
      result.push(current);
      current = [];
      bytes = 0;
    }
    current.push(row);
    bytes += size;
  }
  if (current.length) result.push(current);
  return result;
}

const jsonBytes = value => JSON.stringify(value).length;

/**
 * Puts back everything in `backup` that the library does not have. Nothing that
 * is already there is changed, so running it twice is safe.
 * Resolves { projects, pieces, people, other, present, failed, missingVersions }.
 */
export async function restoreFullBackup(api, backup) {
  const { tables } = backup;
  const total = { projects: 0, pieces: 0, people: 0, other: 0, present: 0, failed: 0, missingVersions: 0 };
  const count = (kind, result) => {
    total[kind] += result.added;
    total.present += result.present;
    total.failed += result.failed;
    total.missingVersions += result.missingVersions || 0;
  };

  const accountIds = {};
  for (const accounts of chunks(tables.accounts || [], { limit: ROWS_PER_STEP, bytesOf: jsonBytes })) {
    const ids = new Set(accounts.map(row => row.id));
    const emails = (tables.account_sign_in_emails || []).filter(row => ids.has(row.account_id));
    const result = await api.restoreAccounts({ accounts, emails });
    Object.assign(accountIds, result.accountIds);
    count('people', result);
  }
  const forHere = (table, row) => {
    const next = { ...row };
    for (const column of ACCOUNT_COLUMNS[table] || []) {
      if (Object.hasOwn(accountIds, next[column])) next[column] = accountIds[next[column]];
    }
    return next;
  };

  // Originals first, since a customer's copy needs its original.
  const projects = [...tables.projects]
    .sort((left, right) => Number(Boolean(left.draft_of_project_id)) - Number(Boolean(right.draft_of_project_id)));
  const versions = new Map(projects.map(project => [project.id, []]));
  for (const row of tables.project_revisions || []) versions.get(row.project_id)?.push(row);
  const here = new Set(await api.existingProjects(projects.map(project => project.id)));
  for (const project of projects) {
    const revisions = versions.get(project.id);
    if (here.has(project.id)) { total.present += 1; continue; }
    const items = revisions.filter(row => backup.bodies[row.content_hash]).map(row => ({
      projectId: project.id, revision: row.revision, hash: row.content_hash, body: backup.bodies[row.content_hash],
    }));
    for (const step of chunks(items, { limit: BODIES_PER_STEP, bytesOf: jsonBytes })) await api.restoreBodies(step);
    count('projects', await api.restoreProject({ project: forHere('projects', project), revisions }));
  }

  for (const [kind, value] of Object.entries(backup.assets)) count('other', await api.restoreAsset(kind, value));
  for (const table of ROW_ORDER) {
    const rows = (tables[table] || []).map(row => forHere(table, row));
    for (const step of chunks(rows, { limit: ROWS_PER_STEP, bytesOf: jsonBytes })) {
      count(table === 'artworks' ? 'pieces' : 'other', await api.restoreRows(table, step));
    }
  }
  return total;
}

function plural(count, singular, many = `${singular}s`) {
  return `${count} ${count === 1 ? singular : many}`;
}

/** What a restore did, in one or two plain sentences. */
export function restoreSentence(total) {
  const parts = [];
  if (total.projects) parts.push(plural(total.projects, 'project'));
  if (total.pieces) parts.push(plural(total.pieces, 'piece'));
  if (total.people) parts.push(plural(total.people, 'person', 'people'));
  if (total.other) parts.push(plural(total.other, 'other record'));
  const joined = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0];
  const sentences = [joined ? `Put back ${joined}.` : 'Everything in this backup is already here.'];
  if (total.failed) sentences.push(`${plural(total.failed, 'record')} could not be put back.`);
  if (total.missingVersions) sentences.push(`${plural(total.missingVersions, 'version')} could not be read.`);
  return sentences.join(' ');
}

const LAST_BACKUP_KEY = 'lw_last_full_backup_v1';

/** Remembers, in this browser only, that a full backup was saved to this computer. */
export function noteFullBackup(at = new Date()) {
  try { localStorage.setItem(LAST_BACKUP_KEY, at.toISOString()); } catch { /* Only a reminder. */ }
}

export function lastFullBackup() {
  try {
    const at = new Date(localStorage.getItem(LAST_BACKUP_KEY) || '');
    return Number.isFinite(at.getTime()) ? at : null;
  } catch {
    return null;
  }
}
