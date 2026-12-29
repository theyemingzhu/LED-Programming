// A swatch tried on the canvas without being chosen. The Swatches panel sets it
// while the pointer rests on a swatch; the Layout preview reads it before the
// real assignment. It lives here, outside the project: nothing is saved, nothing
// enters history or undo, and clearing it puts the real look back.
//
//   { groupingId, kind: 'layer' | 'strip', targetId, swatchId }
//   { groupingId, kind: 'rows', targetId: refs joined, refs, swatchId }   several rows at once
//   or null

import { playLayerLook, playStripLook } from './groupings.js';
import { playOnRows } from './adjust.js';

let trial = null;
const listeners = new Set();

const same = (a, b) => (a === b) || (Boolean(a) && Boolean(b)
  && a.groupingId === b.groupingId && a.kind === b.kind && a.targetId === b.targetId && a.swatchId === b.swatchId);

export const getSwatchTrial = () => trial;
export const subscribeSwatchTrial = listener => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export function setSwatchTrial(next) {
  const value = next && next.swatchId && next.targetId && ['layer', 'strip', 'rows'].includes(next.kind) ? { ...next } : null;
  if (same(trial, value)) return;
  trial = value;
  listeners.forEach(listener => listener());
}
export const clearSwatchTrial = () => setSwatchTrial(null);

// The groupings record as the preview should see it: the real one, or a copy in
// which the tried swatch stands in for the target's look. Pure; the input is untouched.
export function withSwatchTrial(state, tried) {
  if (!tried || !state) return state;
  if (tried.kind === 'rows') return playOnRows(state, tried.groupingId, tried.refs, tried.swatchId);
  return tried.kind === 'layer'
    ? playLayerLook(state, tried.groupingId, tried.targetId, tried.swatchId)
    : playStripLook(state, tried.groupingId, tried.targetId, tried.swatchId);
}
