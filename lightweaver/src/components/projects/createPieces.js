// Make pieces in order, one library write each. If one is refused, what was
// already made stays, and the answer names the piece that failed so the screen
// can say so in one sentence. The caller reads the list again afterward.
//
// pieces: [{ name, position, cardId?, cardHostname?, cardAddress? }]
export async function createPiecesInOrder(library, { placeId, projectId, pieces }) {
  for (const piece of pieces) {
    const result = await library.createArtwork({
      name: piece.name,
      placeId,
      projectId,
      cardId: piece.cardId ?? null,
      position: piece.position,
      ...(piece.cardId && piece.cardHostname ? { cardHostname: piece.cardHostname } : {}),
      ...(piece.cardId && piece.cardAddress ? { cardAddress: piece.cardAddress } : {}),
    });
    if (!result.ok) return { ok: false, failed: piece.name, result };
  }
  return { ok: true };
}
