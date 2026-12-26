// The Home screen lives in the URL hash as `home=<page>`, added to whatever
// screen hash is current. Removing the param closes Home.

export const HOME_PAGES = ['recent', 'online', 'device', 'files', 'artworks', 'cards', 'account', 'people', 'archived'];

function paramsOf(hash) {
  const body = String(hash || '').replace(/^#/, '');
  return new URLSearchParams(body.includes('=') ? body : '');
}

function hashOf(params) {
  const text = params.toString();
  return text ? `#${text}` : '';
}

// '' when Home is closed; an unknown page opens Recent.
export function homePageFromHash(hash) {
  const params = paramsOf(hash);
  if (!params.has('home')) return '';
  const page = String(params.get('home') || '').toLowerCase();
  return HOME_PAGES.includes(page) ? page : 'recent';
}

// This controls how an existing local drawing is treated on entry. Neither
// shortcut grants a role or identifies a project.
export function isStudioInvitationRoute(hash) {
  const params = paramsOf(hash);
  return (params.get('home') === 'account' && params.get('give') === 'admin')
    || (params.get('home') === 'online' && params.get('via') === 'invitation');
}

export function withHomePage(hash, page = 'recent') {
  const params = paramsOf(hash);
  params.delete('of');
  params.delete('wall');
  if (page !== 'account') params.delete('give');
  if (page !== 'online' && params.get('via') === 'invitation') params.delete('via');
  params.set('home', HOME_PAGES.includes(page) ? page : 'recent');
  return hashOf(params);
}

export function withoutHome(hash) {
  const body = String(hash || '');
  const params = paramsOf(body);
  if (!params.has('home')) return body;
  params.delete('home');
  params.delete('of');
  params.delete('wall');
  params.delete('give');
  if (params.get('via') === 'invitation') params.delete('via');
  return hashOf(params);
}

// One piece's own page on Artworks and places: `home=artworks&of=<artwork id>`.
// (`piece` is taken: it names a row on Your pieces.)
const PIECE_ID = /^[A-Za-z0-9_-]{1,80}$/;

export function homePieceFromHash(hash) {
  if (homePageFromHash(hash) !== 'artworks') return '';
  const id = paramsOf(hash).get('of') || '';
  return PIECE_ID.test(id) ? id : '';
}

export function withHomePiece(hash, id) {
  const params = paramsOf(withHomePage(hash, 'artworks'));
  if (PIECE_ID.test(id || '')) params.set('of', id);
  return hashOf(params);
}

// The wall of a place, full screen over Artworks and places:
// `home=artworks&wall=<place id>`. Contract: docs/place-set.md.
export function wallPlaceFromHash(hash) {
  if (homePageFromHash(hash) !== 'artworks') return '';
  const id = paramsOf(hash).get('wall') || '';
  return PIECE_ID.test(id) ? id : '';
}

export function withWall(hash, placeId) {
  const params = paramsOf(withHomePage(hash, 'artworks'));
  if (PIECE_ID.test(placeId || '')) params.set('wall', placeId);
  return hashOf(params);
}

export function withoutWall(hash) {
  const params = paramsOf(hash);
  params.delete('wall');
  return hashOf(params);
}
