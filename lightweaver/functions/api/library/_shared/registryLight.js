import { REGISTRY_CODE } from './artworks.js';

// Writes the one small public record the art site shows for a piece: the name
// and colours of the look the card plays first. Kept apart from
// registryKeepers.js, which only ever reads. This writes exactly one table,
// piece_lights, and never touches hidden_at (the art site owns that column).
//
// It must never fail the request it rides on: no binding, a missing table or
// any error means the version is still recorded and nothing else changes.

const WRITE_LIGHT_SQL = 'INSERT INTO piece_lights (public_code, look_name, colors, updated_at) VALUES (?,?,?,?) '
  + 'ON CONFLICT(public_code) DO UPDATE SET look_name=excluded.look_name, colors=excluded.colors, updated_at=excluded.updated_at';

// Returns an async function (publicCode, { name, colors }) => boolean, or null
// when the optional REGISTRY_DB binding is not there.
export function createPieceLightWriter(env, now = Date.now) {
  const db = env?.REGISTRY_DB;
  if (!db || typeof db.prepare !== 'function') return null;
  return async (publicCode, light) => {
    try {
      await db.prepare(WRITE_LIGHT_SQL)
        .bind(publicCode, light.name, JSON.stringify(light.colors), now())
        .run();
      return true;
    } catch {
      return false;
    }
  };
}

// The writer for this request: one the caller injected (tests), else the one
// the REGISTRY_DB binding gives, else none.
export function pieceLightWriter(env, injected) {
  return typeof injected === 'function' ? injected : createPieceLightWriter(env);
}

// Never throws. Returns true only when the writer reported a write.
export async function writePieceLight(writer, publicCode, light) {
  if (typeof writer !== 'function' || !light || !REGISTRY_CODE.test(String(publicCode || ''))) return false;
  try {
    return (await writer(publicCode, { name: light.name, colors: [...light.colors] })) !== false;
  } catch {
    return false;
  }
}
