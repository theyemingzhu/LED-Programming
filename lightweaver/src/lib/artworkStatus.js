// One status line for an artwork, worded as docs/remote-artworks.md section 5.
// Nothing here says a card is online. A report only says when a browser last saw it.

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function plural(count, unit) {
  return `${count} ${unit}${count === 1 ? '' : 's'}`;
}

// "seen 3 hours ago". Returns '' when there is no usable report time.
export function seenAgo(seenAt, now = Date.now()) {
  const seen = typeof seenAt === 'string' ? Date.parse(seenAt) : NaN;
  const current = now instanceof Date ? now.getTime() : now;
  if (!Number.isFinite(seen) || !Number.isFinite(current)) return '';
  const age = Math.max(0, current - seen);
  if (age < MINUTE) return 'seen just now';
  if (age < HOUR) return `seen ${plural(Math.floor(age / MINUTE), 'minute')} ago`;
  if (age < DAY) return `seen ${plural(Math.floor(age / HOUR), 'hour')} ago`;
  return `seen ${plural(Math.floor(age / DAY), 'day')} ago`;
}

export function artworkVersionText(artwork) {
  const published = artwork?.publishedRevision ?? null;
  const installed = artwork?.installedRevision ?? null;
  if (published === null) return 'not sent yet';
  if (installed === null) return `version ${published} ready`;
  if (installed === published) return `version ${published}`;
  if (published > installed) return `version ${installed} on the card, version ${published} ready`;
  // The card holds a newer version than the one sent. Say what is on the card.
  return `version ${installed} on the card`;
}

export function artworkStatus(artwork, now = Date.now()) {
  const seen = seenAgo(artwork?.seenAt, now);
  const version = artworkVersionText(artwork);
  return seen ? `${version}, ${seen}` : version;
}
