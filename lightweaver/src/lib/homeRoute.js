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

export function withHomePage(hash, page = 'recent') {
  const params = paramsOf(hash);
  params.set('home', HOME_PAGES.includes(page) ? page : 'recent');
  return hashOf(params);
}

export function withoutHome(hash) {
  const body = String(hash || '');
  const params = paramsOf(body);
  if (!params.has('home')) return body;
  params.delete('home');
  return hashOf(params);
}
