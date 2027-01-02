import { WHOLE_PIECE, WHOLE_PIECE_NAME, layerRef, parseRef } from '../../../lib/groupings.js';

export function selectedScope(refs) {
  if (refs.length === 1 && refs[0] === layerRef(WHOLE_PIECE)) return WHOLE_PIECE_NAME;
  const layers = refs.filter(ref => parseRef(ref)?.type === 'layer').length;
  if (refs.length === 1) return layers ? 'Selected layer' : 'Selected strip';
  if (layers && layers !== refs.length) return refs.length + ' selected';
  return refs.length + (layers ? ' layers' : ' strips');
}

export function gallerySuggestion({ kind, noun, short }) {
  if (kind === 'travel') return `For display, try ${short} per crossing.`;
  if (kind === 'sparkle' && noun !== 'twinkle') return `For display, try ${short} between changes.`;
  return `For display, try one ${noun} every ${short}.`;
}
