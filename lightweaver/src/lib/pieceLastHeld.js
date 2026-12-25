// What a piece held when this phone last reached it through the piece's own
// page: its looks and what its card can play. Only for what is shown before the
// next press; every press reads the piece again first.
const keyOf = artworkId => `lw_piece_last_held_v1:${artworkId}`;

export function readLastHeld(artworkId) {
  try {
    const value = JSON.parse(localStorage.getItem(keyOf(artworkId)));
    return Array.isArray(value?.looks) && value.capabilities && typeof value.capabilities === 'object' ? value : null;
  } catch { return null; }
}

export function keepLastHeld(artworkId, { looks, capabilities }) {
  try { localStorage.setItem(keyOf(artworkId), JSON.stringify({ looks, capabilities })); } catch { /* Shown without it. */ }
}
