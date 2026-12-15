// Only one thing at a time sends sound levels to a card. The Layout Sound row
// and the Patterns Listen button live on different screens, so they are never
// both on screen, but the rule is kept here and not left to that: a second
// claim for the same card gets nothing until the first lets go.

const held = new Map();

// Returns a release function, or null when another sender already holds this card.
export function claimCardSoundPump(host) {
  const key = String(host || '');
  if (held.has(key)) return null;
  const token = Symbol('sound pump');
  held.set(key, token);
  return () => { if (held.get(key) === token) held.delete(key); };
}

export const cardSoundPumpClaimed = host => held.has(String(host || ''));
