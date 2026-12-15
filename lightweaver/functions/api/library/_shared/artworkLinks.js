// Private links for the phone player. A link is a random token that lets the
// owner of one piece read the version that was sent and report what the piece
// now holds, with no account. Only the hash of the token is ever stored or
// compared. The token itself is shown once, when the link is made.

const TOKEN_BYTES = 32;
// 32 random bytes in base64url, no padding.
export const LINK_TOKEN = /^[A-Za-z0-9_-]{43}$/;

const hex = bytes => [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');

export function makeLinkToken(cryptoImpl = globalThis.crypto) {
  const bytes = cryptoImpl.getRandomValues(new Uint8Array(TOKEN_BYTES));
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

// Lowercase hex SHA-256 of the token text.
export async function hashLinkToken(token, cryptoImpl = globalThis.crypto) {
  const digest = await cryptoImpl.subtle.digest('SHA-256', new TextEncoder().encode(String(token)));
  return hex(new Uint8Array(digest));
}

// The token from an Authorization: Bearer header, or null when it is missing or
// not shaped like a token. A malformed value never reaches the database.
export function bearerLinkToken(request) {
  const header = request.headers.get('authorization') || '';
  const match = /^Bearer ([^\s]+)$/.exec(header);
  return match && LINK_TOKEN.test(match[1]) ? match[1] : null;
}

export function publicLinkFromRow(row) {
  return row ? { createdAt: row.created_at } : null;
}
