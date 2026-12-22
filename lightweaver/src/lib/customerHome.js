// A person who lives with a piece gets a plain home, not the maker's Studio.
//
// This is the one place that decides it. The Studio shell asks it once and
// narrows the screens the URL hash may name (see v3/app.jsx viewOptions); the
// hash stays the only record of the current screen.
//
// Not covered, so their existing behaviour is unchanged:
// - owners and workers
// - visitors who are not signed in, or still being checked
// - a person opening a shared link, who is about to get their own copy
// - a signed-in customer who already has projects assigned to edit
//   (the older draft flow), who keeps the Studio they have today

export const CUSTOMER_HOME_VIEW = 'pieces';

export function isCustomerHome(session, { assignedProjectCount = 0, pendingShare = false, settled = true } = {}) {
  if (!session || session.status !== 'authenticated') return false;
  if (session.role !== 'customer' || session.mustChangePassword) return false;
  if (pendingShare) return false;
  // Until the lists are in, assume the plain home: a customer never flashes the maker's Studio.
  return !settled || !(assignedProjectCount > 0);
}

// Someone who follows a link to their piece (#screen=pieces&plate=...) before
// they have signed in. Until the session is known the URL keeps naming Your
// pieces, and that screen provides sign-in or a retry on failure, so the
// plate in the hash is never lost to the maker's Card screen. Like
// isCustomerHome it only narrows which screens the hash may name; the hash
// stays the one record of where the person is.
export function inviteSignInGate(session, hash) {
  const status = session?.status;
  if (status !== 'loading' && status !== 'unauthenticated' && status !== 'error') return false;
  const body = String(hash || '').replace(/^#/, '');
  if (!body.includes('=')) return false;
  return String(new URLSearchParams(body).get('screen') || '').toLowerCase() === CUSTOMER_HOME_VIEW;
}

// The screens a customer's URL may name: the list, and for the opened piece its
// remote ('piece') and Card Home (reached from the remote's gear).
export function customerScreenKeys(pieceOpen) {
  return pieceOpen ? [CUSTOMER_HOME_VIEW, 'piece', 'card'] : [CUSTOMER_HOME_VIEW];
}

// Group a customer's artworks by place, in the order the server sent them.
export function groupPieces(places, artworks) {
  return (places || [])
    .map(place => ({
      place,
      artworks: (artworks || [])
        .filter(artwork => artwork.placeId === place.id)
        .sort((a, b) => (a.position - b.position) || String(a.name).localeCompare(String(b.name))),
    }))
    .filter(group => group.artworks.length > 0);
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// "Version 2, 11 Dec 2026" from what the list already returns, else a plain
// sentence. Read in UTC so the date does not move with the browser.
export function pieceVersionLine(artwork) {
  const revision = artwork?.publishedRevision ?? null;
  if (revision === null) return 'Nothing sent yet';
  const at = typeof artwork.publishedAt === 'string' ? new Date(artwork.publishedAt) : null;
  if (!at || Number.isNaN(at.getTime())) return `Version ${revision}`;
  return `Version ${revision}, ${at.getUTCDate()} ${MONTHS[at.getUTCMonth()]} ${at.getUTCFullYear()}`;
}
