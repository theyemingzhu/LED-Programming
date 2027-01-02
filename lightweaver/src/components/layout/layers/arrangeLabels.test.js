import test from 'node:test';
import assert from 'node:assert/strict';
import { WHOLE_PIECE, layerRef, stripRef } from '../../../lib/groupings.js';
import { paceOf } from '../../../lib/patternPace.js';
import { gallerySuggestion, selectedScope } from './arrangeLabels.js';

test('adjustment scope names the actual selection and retains exact counts', () => {
  const strip = stripRef('1');
  const layer = layerRef('top');
  assert.equal(selectedScope([strip]), 'Selected strip');
  assert.equal(selectedScope([layer]), 'Selected layer');
  assert.equal(selectedScope([layerRef(WHOLE_PIECE)]), 'Whole piece');
  assert.equal(selectedScope([strip, layer]), '2 selected');
  assert.equal(selectedScope([layer, layerRef('base')]), '2 layers');
  assert.equal(selectedScope([strip, stripRef('2')]), '2 strips');
});

test('the display suggestion describes the actual gallery pace', () => {
  const pace = paceOf('aurora', 1);
  assert.equal(gallerySuggestion(paceOf('aurora', pace.gallerySpeed)), 'For display, try one wave every 24 s.');
});
