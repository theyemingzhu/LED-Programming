// Which pieces answered this browser a moment ago. The Looks screen reads a
// piece straight over the Wi-Fi, and the piece's Card page uses the card link:
// without a shared note the second said "Not connected" about a piece the first
// was playing. A note in this page only: nothing is stored, nothing is asked.
const FRESH_MS = 10 * 60 * 1000;
const answered = new Map();

export function notePieceReach(artworkId, reachable, now = Date.now()) {
  if (!artworkId) return;
  if (reachable) answered.set(artworkId, now);
  else answered.delete(artworkId);
}

export function pieceAnsweredLately(artworkId, now = Date.now()) {
  const at = answered.get(artworkId);
  return at !== undefined && now - at < FRESH_MS;
}
