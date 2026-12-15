import { REGISTRY_CODE } from './artworks.js';

// Lists the plates the art registry has made, so a person setting up an artwork
// can pick one instead of typing its code. SELECT only, parameterised, and every
// failure answers an empty list, so a missing binding or a broken query can
// only ever mean "nothing to pick", never an error page.
//
// A plate's title comes from the registry's own artworks table when the piece
// was registered there, else the piece id the plate carries (works from the
// site's catalog are not in that table). Edition 0 is a unique piece.

export const MAX_PLATES = 50;
const MAX_QUERY = 40;

const PLATES_SQL = `
  SELECT kp.public_code AS code,
         COALESCE(ra.title, kp.piece_id) AS title,
         kp.edition_number AS edition
  FROM keeper_pieces kp
  LEFT JOIN registry_artworks ra ON ra.id = kp.piece_id
  WHERE kp.public_code IS NOT NULL
    AND kp.plate_status NOT IN ('void', 'superseded')
    AND (kp.public_code LIKE ?1 ESCAPE '\\' OR COALESCE(ra.title, kp.piece_id) LIKE ?1 ESCAPE '\\')
  ORDER BY title COLLATE NOCASE ASC, kp.edition_number ASC, kp.public_code ASC
  LIMIT ${MAX_PLATES}
`;

export function cleanPlateQuery(value) {
  return typeof value === 'string' ? value.trim().slice(0, MAX_QUERY) : '';
}

function likePattern(query) {
  return `%${query.replace(/[\\%_]/g, character => `\\${character}`)}%`;
}

export function editionLabel(edition) {
  return Number.isInteger(edition) && edition > 0 ? `Edition ${edition}` : 'Unique';
}

export function cleanPlates(rows) {
  if (!Array.isArray(rows)) return [];
  const plates = [];
  for (const row of rows) {
    if (typeof row?.code !== 'string' || !REGISTRY_CODE.test(row.code)) continue;
    const title = typeof row.title === 'string' ? row.title.trim().slice(0, 120) : '';
    plates.push({ code: row.code, title, edition: typeof row.edition === 'string' ? row.edition.trim().slice(0, 30) : editionLabel(row.edition) });
    if (plates.length >= MAX_PLATES) break;
  }
  return plates;
}

// Returns an async function (query) => [{ code, title, edition }], or null when
// the optional REGISTRY_DB binding is not there.
export function createRegistryPlateReader(env) {
  const db = env?.REGISTRY_DB;
  if (!db || typeof db.prepare !== 'function') return null;
  return async query => {
    try {
      const { results } = await db.prepare(PLATES_SQL).bind(likePattern(cleanPlateQuery(query))).all();
      return cleanPlates(results);
    } catch {
      return [];
    }
  };
}

export function registryPlateReader(env, injected) {
  return typeof injected === 'function' ? injected : createRegistryPlateReader(env);
}

// Never throws and never returns anything but a short list of valid plates.
export async function listRegistryPlates(reader, query) {
  if (typeof reader !== 'function') return [];
  try {
    return cleanPlates(await reader(cleanPlateQuery(query)));
  } catch {
    return [];
  }
}
