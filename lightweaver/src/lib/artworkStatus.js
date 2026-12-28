// The library's publication and installation records are independent of live card checks.

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function plural(count, unit) {
  return `${count} ${unit}${count === 1 ? '' : 's'}`;
}

// A report only says when a browser last saw the card.
export function seenAgo(seenAt, now = Date.now()) {
  const seen = typeof seenAt === 'string' ? Date.parse(seenAt) : NaN;
  const current = now instanceof Date ? now.getTime() : now;
  if (!Number.isFinite(seen) || !Number.isFinite(current)) return '';
  const age = Math.max(0, current - seen);
  if (age < MINUTE) return 'Last online report just now';
  if (age < HOUR) return `Last online report ${plural(Math.floor(age / MINUTE), 'minute')} ago`;
  if (age < DAY) return `Last online report ${plural(Math.floor(age / HOUR), 'hour')} ago`;
  return `Last online report ${plural(Math.floor(age / DAY), 'day')} ago`;
}

export function artworkVersionText(artwork) {
  const published = artwork?.publishedRevision ?? null;
  const installed = artwork?.installedRevision ?? null;
  if (published !== null && installed === published) return `Online version ${published} reported installed`;
  const online = published === null ? 'No version sent online'
    : `Online version ${published}${installed === null || published > installed ? ' ready' : ''}`;
  return installed === null ? online : `Version ${installed} reported installed · ${online}`;
}

export function artworkStatus(artwork, now = Date.now()) {
  const seen = seenAgo(artwork?.seenAt, now);
  const version = artworkVersionText(artwork);
  return seen ? `${version} · ${seen}` : version;
}
