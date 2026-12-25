// A throwaway copy of the online library: real D1 and R2 in memory, every
// migration applied in order. Nothing here can reach Cloudflare.
import { readdir, readFile } from 'node:fs/promises';
import { Miniflare } from 'miniflare';

const MIGRATIONS = new URL('../../migrations/', import.meta.url);

export async function applyMigrations(db) {
  const names = (await readdir(MIGRATIONS)).filter(name => name.endsWith('.sql')).sort();
  for (const name of names) {
    const migration = await readFile(new URL(name, MIGRATIONS), 'utf8');
    for (const statement of migration.split(';').map(value => value.trim()).filter(Boolean)) {
      await db.prepare(statement).run();
    }
  }
}

export async function createLocalCloud() {
  const mf = new Miniflare({
    compatibilityDate: '2026-07-15',
    modules: true,
    script: 'export default { fetch() { return new Response("ok") } }',
    d1Databases: ['PROJECTS_DB'],
    r2Buckets: ['PROJECT_BLOBS'],
  });
  const db = await mf.getD1Database('PROJECTS_DB');
  const bucket = await mf.getR2Bucket('PROJECT_BLOBS');
  await applyMigrations(db);
  return { mf, db, bucket, env: { PROJECTS_DB: db, PROJECT_BLOBS: bucket }, dispose: () => mf.dispose() };
}
