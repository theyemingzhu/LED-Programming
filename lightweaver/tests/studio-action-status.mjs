import assert from 'node:assert/strict';
import { formatBrowserProjectSaveLabel } from '../src/lib/studioActionStatus.js';

assert.equal(
  formatBrowserProjectSaveLabel({ name: 'Shanghai Mandala' }),
  'Shanghai Mandala saved in browser library',
);
assert.equal(formatBrowserProjectSaveLabel({}), 'Project saved in browser library');
console.log('studio action status ok');
