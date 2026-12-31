import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// Exercise the Projects opening effect with the first paint held until
// after a field has received input. No browser, account or card needed.
function openProjects({ search = false } = {}) {
  const source = readFileSync(new URL('../components/home/HomeScreen.jsx', import.meta.url), 'utf8');
  const effect = source.match(/useEffect\(\(\) => \{\s*const previousFocus = document\.activeElement;[\s\S]*?\n  \}, \[\]\);/)[0];
  const frames = new Set();
  const window = {
    requestAnimationFrame(fn) { frames.add(fn); return fn; },
    cancelAnimationFrame(fn) { frames.delete(fn); },
  };
  const document = {};
  const control = (name, modal = null) => ({
    name, isConnected: true, closest: () => modal, focus() { document.activeElement = this; },
  });
  const opener = control('Open saved work');
  const back = control('Close Projects');
  const email = control('Email address');
  const find = search ? control('Search projects') : null;
  const root = { isConnected: true, contains: field => [email, back, find].includes(field) };
  document.body = control('body');
  opener.focus();
  const close = new Function('useEffect', 'document', 'window', 'rootRef', 'backRef', 'searchRef', 'return ' + effect)(
    mount => mount(), document, window, { current: root }, { current: back }, { current: find });
  return { document, email, opener, close, control, paint() {
    for (const fn of [...frames]) { frames.delete(fn); fn(); }
  } };
}

test('opening saved work keeps focus in the email field if typing starts before first paint', () => {
  const page = openProjects();
  page.email.focus();
  page.email.value = 'example@studio.invalid';
  page.paint();
  assert.equal(page.document.activeElement.name, 'Email address');
  assert.equal(page.document.activeElement.value, 'example@studio.invalid');
  page.close();
  page.paint();
  assert.equal(page.document.activeElement, page.opener);
});

test('Projects puts outside focus on Search or Back but respects a child dialog in a portal', () => {
  for (const search of [true, false]) {
    const page = openProjects({ search });
    if (search) page.document.body.focus();
    page.paint();
    assert.equal(page.document.activeElement.name, search ? 'Search projects' : 'Close Projects');
  }
  const page = openProjects();
  page.control('Project history', {}).focus();
  page.paint();
  assert.equal(page.document.activeElement.name, 'Project history');
});

test('closing before first paint cancels the queued Projects focus', () => {
  const page = openProjects();
  page.close();
  page.opener.isConnected = false;
  page.document.body.focus();
  page.paint();
  assert.equal(page.document.activeElement, page.document.body);
});
