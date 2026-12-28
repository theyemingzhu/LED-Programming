// Make pieces in order, one library write each. If one is refused, what was
// already made stays, and the answer names the piece that failed so the screen
// can say so in one sentence. The caller reads the list again afterward.
//
// pieces: [{ name, projectId, position, cardId?, cardHostname?, cardAddress? }]
export async function createPiecesInOrder(library, { placeId, projectId, pieces }) {
  const missing = pieces.find(piece => !(piece.projectId ?? projectId));
  if (missing) return { ok: false, failed: missing.name, result: { reason: 'missing-project', error: { message: 'Choose a project for each piece.' } } };
  for (const piece of pieces) {
    const result = await library.createArtwork({
      name: piece.name,
      placeId,
      projectId: piece.projectId ?? projectId,
      cardId: piece.cardId ?? null,
      position: piece.position,
      ...(piece.cardId && piece.cardHostname ? { cardHostname: piece.cardHostname } : {}),
      ...(piece.cardId && piece.cardAddress ? { cardAddress: piece.cardAddress } : {}),
    });
    if (!result.ok) return { ok: false, failed: piece.name, result };
  }
  return { ok: true };
}
