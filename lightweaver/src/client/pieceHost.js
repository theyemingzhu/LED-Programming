// Where the piece was reached, in the form the website remembers: a card's own
// .local name or a private home-network address. Anything else is left out, so
// a report never carries a host the website would refuse. The setup network and
// the shared setup name belong to every card, so they are never remembered.

const LOCAL_NAME = /^(?!lightweaver\.local$)[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.local$/;
const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

function bareHost(value) {
  return String(value ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/[/?#].*$/, '').replace(/:\d+$/, '');
}

function privateAddress(host) {
  const match = IPV4.exec(host);
  if (!match) return false;
  const parts = match.slice(1);
  if (parts.some(part => (part.length > 1 && part.startsWith('0')) || Number(part) > 255)) return false;
  const [a, b, , d] = parts.map(Number);
  if (host === '192.168.4.1' || d === 0 || d === 255) return false;
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
}

// { hostname } or { address } or {}.
export function pieceHostFields(host) {
  const bare = bareHost(host);
  if (LOCAL_NAME.test(bare)) return { hostname: bare };
  if (privateAddress(bare)) return { address: bare };
  return {};
}
