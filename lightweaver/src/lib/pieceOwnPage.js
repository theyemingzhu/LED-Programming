// The piece's own page: the one way into a piece from a phone that cannot reach
// the local network from an https page (Safari, every iPhone and iPad browser).
// Opening it is navigation, not a fetch, so the phone goes to the card and the
// card never reaches out. Built only from the artwork's remembered cardHostname
// or cardAddress, which the server accepts only as a .local name or a private
// IPv4 address; anything else is refused here too.
const LOCAL_NAME = /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.local$/i;
const PRIVATE_V4 = /^(?:10\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])|192\.168)\.\d{1,3}\.\d{1,3}$/;

export const localPieceHost = value => {
  const host = String(value || '').trim().toLowerCase();
  if (LOCAL_NAME.test(host)) return host;
  if (PRIVATE_V4.test(host) && host.split('.').every(part => Number(part) <= 255)) return host;
  return '';
};

/** http://<host>/ for the artwork's own page, or '' when no safe host is remembered. */
export function pieceOwnPageHref(artwork) {
  const host = localPieceHost(artwork?.cardHostname) || localPieceHost(artwork?.cardAddress);
  return host ? `http://${host}/` : '';
}
