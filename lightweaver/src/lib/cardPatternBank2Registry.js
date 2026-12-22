// 'lw2-<id>' pattern entries: a bank 2 card pattern (lib/cardPatternBank2.js)
// in the shape the Studio pattern registry hands to previews, with the code
// the card plays. Found by id only; they are not listed in the library, where
// the card bank already lists each name once.

import { BANK2_PATTERN_BY_ID, bank2IdFromPreviewId, bank2PatternCode, bank2StopsFromPreviewId } from './cardPatternBank2.js';

const entries = new Map();
const title = id => id.split('-').map(part => part.charAt(0).toUpperCase() + part.slice(1)).join(' ');

export function bank2CardPatternEntry(previewId) {
  const id = bank2IdFromPreviewId(previewId);
  if (!id) return null;
  if (!entries.has(previewId)) {
    const { palette: own, label } = BANK2_PATTERN_BY_ID.get(id);
    const stops = bank2StopsFromPreviewId(previewId);
    const palette = stops || own;
    const pal = palette.slice(0, 4);
    entries.set(previewId, {
      id: previewId,
      name: label || title(id),
      label: label || title(id),
      desc: 'As the card plays it',
      cat: 'card',
      pal,
      preview: `linear-gradient(90deg,${palette.join(',')})`,
      get code() { return bank2PatternCode(id, stops); },
    });
  }
  return entries.get(previewId);
}
