// What a piece was doing when a person last touched it, so a new card in the
// same piece can carry on. Pure rules only; state/useArtworkSend.js does the
// sending. Contract: docs/resume.md.

const STATES = ['playing', 'paused', 'off'];
const LOOK_MAX = 64;
const CARD_ID = /^lw-[0-9a-f]{12}$/;

// { look, brightness, state }, or null when it is absent or does not fit.
// Used for the card's own report and for the one the website kept.
export function cleanResume(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const { brightness, state } = value;
  const look = typeof value.look === 'string' ? value.look.trim() : '';
  if (look.length > LOOK_MAX || !STATES.includes(state)) return null;
  if (typeof brightness !== 'number' || !(brightness >= 0 && brightness <= 1)) return null;
  return { look, brightness: Math.round(brightness * 1000) / 1000, state };
}

export function supportsResume(source) {
  return Number(source?.capabilities?.resumeState) >= 1;
}

// The request for a card that has just been given a piece's project, or null
// when there is nothing to do.
// Only a card on which nobody has chosen anything yet takes over: a card that
// already holds a person's choice is the newest word on the piece.
export function resumeTakeover({ artwork, readiness, cardId } = {}) {
  if (!CARD_ID.test(String(cardId || '')) || readiness?.cardId !== cardId) return null;
  // The link holds either the card's whole status or the short form of it.
  if (!(readiness.resumeSupported === true || supportsResume(readiness)) || readiness.resume) return null;
  const kept = cleanResume(artwork?.resume);
  if (!kept) return null;
  return {
    resume: {
      look: kept.look,
      // 0 would leave the new card dark; 1 is the look's own brightness.
      brightness: kept.brightness > 0 ? kept.brightness : 1,
      // A new card was just plugged in, and a piece that gets power is lit.
      state: kept.state === 'off' ? 'playing' : kept.state,
    },
    expectedCardId: cardId,
  };
}
