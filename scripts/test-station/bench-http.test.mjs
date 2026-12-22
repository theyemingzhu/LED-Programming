import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import http from 'node:http';
import test from 'node:test';
import { createCardHttp } from './bench-http.mjs';

test('the bench deadline includes waiting for a socket and never repeats a write', async t => {
  let attempts = 0;
  t.mock.method(http, 'request', () => {
    attempts++;
    const request = new EventEmitter();
    request.write = () => {};
    request.end = () => {};
    request.destroy = error => {
      request.emit('error', error);
      request.emit('close');
    };
    return request;
  });
  const card = createCardHttp('card.local', { timeoutMs: 20 });
  await assert.rejects(card.post('/api/stream/frame', {}), /did not answer within 20 ms/);
  assert.equal(attempts, 1);
});

test('a finished bench probe clears its deadline', async t => {
  let destroyed = false;
  t.mock.method(http, 'request', (_options, onResponse) => {
    const request = new EventEmitter();
    request.end = () => {
      const response = Object.assign(new EventEmitter(), { statusCode: 200 });
      onResponse(response);
      response.emit('data', Buffer.from('{"ok":true}'));
      response.emit('end');
      request.emit('close');
    };
    request.destroy = () => { destroyed = true; };
    return request;
  });
  assert.deepEqual(await createCardHttp('card.local', { timeoutMs: 10 }).get('/api/status'), { ok: true });
  await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(destroyed, false);
});
