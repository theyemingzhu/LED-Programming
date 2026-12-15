// The card page bridge has two 'frame' messages: Studio's live frames
// ({pixels:[...]}) and the wall check's read-back ({start,count}). The
// read-back branch came first and took every 'frame', so live frames sent
// through the card page were answered with a read-back error and never
// streamed (bench card, 2026-12-15). The read-back must only take a message
// that carries no pixels, and the send branch must still exist after it.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const web = readFileSync(resolve(import.meta.dirname, '../src/LightweaverWeb.cpp'), 'utf8');
const readBack = web.indexOf("/api/frame?start=");
const send = web.indexOf('lwFrameSend(m.payload');
assert.ok(readBack > 0, 'the bridge reads the frame back for the wall check');
assert.ok(send > 0, 'the bridge relays live frames');
const readBranch = web.lastIndexOf("m.type==='frame'", readBack);
const branchHead = web.slice(readBranch, readBack);
assert.match(branchHead, /m\.type==='frame'&&!Array\.isArray\(\(m\.payload\|\|\{\}\)\.pixels\)/,
  'the read-back branch must leave a frame with pixels to the send branch');
console.log('bridge frame dispatch: read-back takes only pixel-less frames');
