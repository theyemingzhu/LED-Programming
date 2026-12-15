import test from 'node:test';
import assert from 'node:assert/strict';
import { createPieceApi, PIECE_SENTENCES, PieceApiError } from './pieceApi.js';

const TOKEN = 'abcDEF0123456789-_abcDEF0123456789-_abcDEF012345'.slice(0, 43);

function recorder(answer) {
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push({ url, init }); return typeof answer === 'function' ? answer(url, init) : answer; };
  return { calls, fetchImpl };
}
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

test('every request carries the link only in an Authorization header, with no cookie and no query', async () => {
  const { calls, fetchImpl } = recorder(url => json(url.endsWith('/version')
    ? { artwork: { name: 'Hall', publishedRevision: 3, publishedAt: 'x', installedRevision: null } }
    : url.endsWith('/project') ? { artwork: { publishedRevision: 3 }, project: { id: 'p' } } : { artwork: {} }));
  const api = createPieceApi({ token: TOKEN, fetchImpl });
  assert.equal((await api.version()).publishedRevision, 3);
  assert.equal((await api.project()).project.id, 'p');
  await api.report({ revision: 3, firmwareVersion: '1.2.21', buildNumber: 1906 });
  assert.deepEqual(calls.map(call => [call.init.method, call.url]), [
    ['GET', 'https://led.mandalacodes.com/api/piece/version'],
    ['GET', 'https://led.mandalacodes.com/api/piece/project'],
    ['POST', 'https://led.mandalacodes.com/api/piece/report'],
  ]);
  for (const { url, init } of calls) {
    assert.equal(url.includes(TOKEN), false);
    assert.equal(init.headers.Authorization, `Bearer ${TOKEN}`);
    assert.equal(init.credentials, 'omit');
    assert.equal(init.cache, 'no-store');
  }
  assert.deepEqual(JSON.parse(calls[2].init.body), { revision: 3, firmwareVersion: '1.2.21', buildNumber: 1906 });
  assert.equal(JSON.stringify(calls.map(call => call.init.body)).includes(TOKEN), false);
});

test('a missing, unknown or turned-off link is one plain sentence', async () => {
  assert.throws(() => createPieceApi({ token: '' }), error => error instanceof PieceApiError && error.message === PIECE_SENTENCES.noLink);
  const { fetchImpl } = recorder(json({ error: { code: 'not_found', message: 'x' } }, 404));
  await assert.rejects(createPieceApi({ token: TOKEN, fetchImpl }).version(), error => error.code === 'no-link' && error.message === 'This private link no longer works. Ask the maker for a new one.');
});

test('nothing sent yet, a server fault and no connection each have their own sentence', async () => {
  const nothing = recorder(json({ error: { code: 'nothing_published' } }, 409));
  await assert.rejects(createPieceApi({ token: TOKEN, fetchImpl: nothing.fetchImpl }).project(), error => error.code === 'nothing-sent' && error.message === PIECE_SENTENCES.nothingSent);
  const broken = recorder(json({}, 503));
  await assert.rejects(createPieceApi({ token: TOKEN, fetchImpl: broken.fetchImpl }).version(), error => error.code === 'unavailable');
  const offline = createPieceApi({ token: TOKEN, fetchImpl: async () => { throw new TypeError('Failed to fetch'); } });
  await assert.rejects(offline.version(), error => error.code === 'offline' && error.message === PIECE_SENTENCES.offline);
});

test('an answer that is not shaped like a version is refused, not trusted', async () => {
  const odd = recorder(json({ artwork: { name: 'Hall', publishedRevision: 0 } }));
  await assert.rejects(createPieceApi({ token: TOKEN, fetchImpl: odd.fetchImpl }).version(), error => error.code === 'unavailable');
  const empty = recorder(json({ artwork: { publishedRevision: 2 } }));
  await assert.rejects(createPieceApi({ token: TOKEN, fetchImpl: empty.fetchImpl }).project(), error => error.code === 'unavailable');
});
