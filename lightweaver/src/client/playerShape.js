// The piece's own shape, for the player's look pictures. The card holds no
// light positions, so this only finds them where this phone already has them:
// a version this player loaded onto the piece (remembered then), or a project
// Studio saved on this phone. Null means the player keeps its colour swatch.
import { pieceShape } from '../lib/pieceLooks.js';
import { sanitizeProjectId } from '../lib/projectIdentity.js';
import { physicalStrips } from '../lib/stripTwins.js';

export const SHAPE_STORE_KEY = 'lw_player_shape_v1';
// Studio's saved projects (state/ProjectContext.jsx and lib/projectStorage.js). Read only.
const STUDIO_KEYS = ['lw_autosave_v3', 'lw_project_library_v1'];

function readJson(storage, key) {
  try { return JSON.parse(storage?.getItem(key) || 'null'); } catch { return null; }
}

function shapeOfProject(project) {
  const shape = pieceShape(physicalStrips(project?.layout?.strips || []));
  return shape.points.length ? shape : null;
}

// Keep the shape of a project that was just loaded onto this card.
export function rememberPlayerShape(cardId, project, storage = globalThis.localStorage) {
  const projectId = sanitizeProjectId(project?.id);
  const shape = shapeOfProject(project);
  if (!cardId || !projectId || !shape) return false;
  try {
    storage.setItem(SHAPE_STORE_KEY, JSON.stringify({ ...readJson(storage, SHAPE_STORE_KEY), [cardId]: { projectId, ...shape } }));
    return true;
  } catch { return false; }
}

// Only a shape of the very project the card says it holds is used.
export function findPlayerShape({ cardId, projectId, storage = globalThis.localStorage }) {
  const wanted = sanitizeProjectId(projectId);
  if (!wanted) return null;
  const held = readJson(storage, SHAPE_STORE_KEY)?.[cardId];
  if (held?.projectId === wanted && held.hash && Array.isArray(held.points) && held.points.length) return { points: held.points, hash: held.hash };
  for (const key of STUDIO_KEYS) {
    const value = readJson(storage, key);
    const projects = Array.isArray(value?.records) ? value.records.map(record => record?.project) : [value];
    const match = projects.find(project => sanitizeProjectId(project?.id) === wanted);
    const shape = match && shapeOfProject(match);
    if (shape) return shape;
  }
  return null;
}
