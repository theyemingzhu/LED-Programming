// Writes functions/api/library/_shared/registry-schema.snapshot.sql: the art
// site's registry tables as its migrations leave them, so the registry readers
// and the light writer can be tested against the real shape.
//
//   node scripts/snapshot-registry-schema.mjs /path/to/adrian-website/migrations
//
// The art site is read only. Every migration is applied in order to an in-memory
// SQLite, then the CREATE statements of the tables Lightweaver touches are read
// back from sqlite_master. Triggers are left out (they guard writes and refer to
// tables Lightweaver never reads), and the one foreign key to a table that is not
// in the snapshot (keeper_pieces.last_transfer_id) is dropped.
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const TABLES = ['user', 'account', 'keeper_pieces', 'registry_artworks', 'piece_lights', 'staff_members'];
const OUT = fileURLToPath(new URL('../functions/api/library/_shared/registry-schema.snapshot.sql', import.meta.url));

export function buildSnapshot(migrationsDir, date) {
  const files = readdirSync(migrationsDir).filter(name => name.endsWith('.sql')).sort();
  const db = new DatabaseSync(':memory:');
  for (const file of files) db.exec(readFileSync(`${migrationsDir}/${file}`, 'utf8'));
  const touches = new RegExp(
    `(?:CREATE TABLE(?: IF NOT EXISTS)?|ALTER TABLE|RENAME TO)\\s+"?(?:${TABLES.join('|')})"?[\\s(;]`, 'i');
  const sources = files
    .filter(file => touches.test(readFileSync(`${migrationsDir}/${file}`, 'utf8')))
    .map(file => file.slice(0, 3));
  const placeholders = TABLES.map(() => '?').join(',');
  const rows = db.prepare(
    `SELECT type, name, tbl_name, sql FROM sqlite_master
      WHERE tbl_name IN (${placeholders}) AND type IN ('table', 'index') AND sql IS NOT NULL`,
  ).all(...TABLES);
  const order = name => TABLES.indexOf(name);
  rows.sort((a, b) => order(a.tbl_name) - order(b.tbl_name)
    || (a.type === b.type ? 0 : a.type === 'table' ? -1 : 1)
    || a.name.localeCompare(b.name));
  const statements = rows.map(row => row.sql
    .replace(/\s*REFERENCES artwork_transfer_intents\(id\) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED/, '')
    .trim());
  return `-- Snapshot of the art site's registry tables, for tests. Do not edit by hand.
-- Generated ${date} by scripts/snapshot-registry-schema.mjs from the art site's
-- migrations ${sources.join(', ')} (all ${files.length} applied in order).
-- Tables: ${TABLES.join(', ')}. Triggers are not included.
-- keeper_pieces.last_transfer_id lost its REFERENCES clause (its parent table is
-- not in this snapshot).
-- Statements end with a semicolon and a blank line.

${statements.join(';\n\n')};
`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2];
  if (!dir) {
    console.error('Usage: node scripts/snapshot-registry-schema.mjs <art site migrations folder> [YYYY-MM-DD]');
    process.exit(1);
  }
  writeFileSync(OUT, buildSnapshot(dir, process.argv[3] || new Date().toISOString().slice(0, 10)));
  console.log(`Wrote ${OUT}`);
}
