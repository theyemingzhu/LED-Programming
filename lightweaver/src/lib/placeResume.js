import { playingAfter } from './placePlaying.js';
import { resumeOf, saveResume } from './pieceResume.js';
import { controlBody, readArtwork } from './placeSession.js';
import { ALL_PIECES } from './placeSet.js';

const markers = ['cardId', 'bootId', 'projectId', 'projectRevision', 'projectFingerprint', 'projectHead'];
const lookMarkers = ['currentId', 'currentLookId', 'currentPatternId'];

// Remember the accepted action's target. React can still be showing the old
// look at this point, and a later discovery can show a different one.
export function rememberPlacePress(waiting, latest, who, action) {
  const { members, pieces, linkedIds, memory, presses } = latest.current;
  const ids = who === ALL_PIECES ? linkedIds : [who];
  if (action.livePatternId || !memory) {
    for (const id of ids) presses.delete(id);
    return false;
  }
  const job = waiting.current?.members === members ? waiting.current
    : { members, linkedIds, whos: new Set(), group: false, cleared: false, entries: new Map() };
  job.whos.add(who);
  for (const id of ids) {
    const piece = pieces?.find(row => row.artworkId === id);
    if (!piece) continue;
    const previous = presses.get(id) === job.entries.get(id) ? presses.get(id) : null;
    const lookId = piece.looks.some(look => look.id === piece.currentLookId) ? piece.currentLookId : previous?.lookId;
    // A look supplies its own levels. A subsequent slider or mood supplies
    // its own value instead. Off keeps the last known installed selection.
    let expected = previous?.expected;
    if (action.kind === 'look' || action.kind === 'look-id') {
      expected = { ...piece, currentLookId: controlBody(piece, action)?.patternId };
    } else if (['brightness', 'mood'].includes(action.kind)) expected = null;
    const entry = { expected, lookId };
    presses.set(id, entry);
    job.entries.set(id, entry);
  }
  // Off keeps what the group plays. A playlist is not one look: the group forgets.
  if (action.kind === 'playlist' && action.verb === 'play') {
    if (who === ALL_PIECES) job.cleared = true;
  } else if (action.kind !== 'power') {
    job.group = true;
    job.cleared = false;
  }
  waiting.current = job;
  return true;
}

function sameSelection(expected, piece) {
  return piece?.reachable && !piece.lookConflict && !piece.stream && expected.cardId && expected.bootId && expected.currentLookId
    && piece.artworkId === expected.artworkId && piece.currentLookId === expected.currentLookId
    && markers.every(field => piece[field] === expected[field]);
}

// The display accepts a partial reply and shows the first zone. A resume
// record can restore only one level for the whole piece.
function verifiedRead(expected, { piece, status, patterns, zones }) {
  if (!sameSelection(expected, piece) || piece.exact !== expected.exact
    || (expected.reportsStreaming && status.streaming !== false)
    || (status.currentLookId || status.currentPatternId) !== expected.currentLookId
    || patterns?.currentId !== expected.currentLookId
    || piece.looks.filter(look => look.id === expected.currentLookId).length !== 1) return null;
  for (const report of [status, patterns, zones]) {
    if (!report || report.ok === false || (report.piece?.id && report.piece.id !== expected.projectId)
      || lookMarkers.some(field => report[field] !== undefined && report[field] !== expected.currentLookId)
      || markers.some(field => report[field] !== undefined && report[field] !== expected[field])) return null;
  }
  const levels = zones.zones;
  if (!Array.isArray(levels) || !levels.length || !levels.every(zone =>
    Number.isFinite(zone?.brightness) && zone.brightness === piece.brightness
    && (zone.blackout === true) === (levels[0].blackout === true))) return null;
  return piece;
}

export async function savePlaceResume(job, latest) {
  const { pieces, memory, artworks, linkedIds, options, presses } = latest.current;
  if (!job || !memory || !pieces || job.members !== latest.current.members) return;
  const current = id => {
    const entry = job.entries.get(id);
    if (job.members !== latest.current.members || !entry || presses.get(id) !== entry || !latest.current.memory) return false;
    const shown = latest.current.pieces?.find(item => item.artworkId === id);
    return entry.expected ? sameSelection(entry.expected, shown) : shown?.reachable;
  };
  const reads = await Promise.all(pieces.map(async piece => {
    const id = piece.artworkId;
    if (!current(id)) return null;
    const { expected } = job.entries.get(id);
    if (!expected) return piece;
    const artwork = artworks.find(item => item.id === id && item.cardId === expected.cardId);
    if (!artwork) return null;
    const result = await readArtwork(artwork, { ...options, found: { [piece.cardId]: [piece.host] } });
    return verifiedRead(expected, result);
  }));
  const trusted = reads.filter(piece => piece && current(piece.artworkId));
  const group = trusted.filter(piece => linkedIds.includes(piece.artworkId));
  // Replacing 'all' with the surviving partner would also give that partner's
  // level to every missing piece. A partial press was explicitly individual.
  const linked = latest.current.linkedIds;
  const complete = !job.whos.has(ALL_PIECES) || (job.linkedIds.length === linked.length
    && job.linkedIds.every(id => linked.includes(id) && group.some(piece => piece.artworkId === id)));
  let playing = memory.playing || null;
  if (job.cleared && complete) playing = null;
  else if (job.group && complete) {
    for (const who of job.whos) if (who === ALL_PIECES || linkedIds.includes(who)) playing = playingAfter(playing, { who, pieces: group });
  }
  if (JSON.stringify(playing) !== JSON.stringify(memory.playing || null)) await memory.savePlaying?.(playing);
  await Promise.all(trusted.map(piece => {
    const id = piece.artworkId;
    if (!current(id)) return null;
    const resume = resumeOf(piece, { lookId: job.entries.get(id).lookId });
    // A newer press can arrive while saveResume reads the existing owner set.
    const guarded = { ...memory, saveOwnerSet: (...args) => current(id) ? memory.saveOwnerSet(...args) : null };
    return resume ? saveResume(guarded, id, resume) : null;
  }));
}
