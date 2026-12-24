// Every pattern a card plays as itself by name: banks 2 and 3
// (lib/cardPatternBank2.js) and bank 4, the signature collection
// (lib/signaturePatterns.js). Two engines, one set of names: this is where the
// rest of Studio asks "is this a bank pattern", "how does it look", "in other
// colors".

import {
  BANK2_LIMITS, BANK2_PATTERNS, BANK2_PREVIEW_PREFIX, bank2PatternCode, bank2PreviewId, bank2StopsFromPreviewId,
} from './cardPatternBank2.js';
import { SIGNATURE_PATTERNS, isSignaturePatternId, signaturePatternCode } from './signaturePatterns.js';

export const CARD_BANK_PATTERN_BY_ID = new Map([...BANK2_PATTERNS, ...SIGNATURE_PATTERNS].map(entry => [entry.id, entry]));
export const isCardBankPatternId = id => CARD_BANK_PATTERN_BY_ID.has(id);
export const CARD_BANK_MAX_STOPS = BANK2_LIMITS.palette;

/** 'lw2-<id>', or with `stops` the same pattern in other colors: 'lw2-heartwood--2a0602-ffb347'. */
export const cardBankPreviewId = bank2PreviewId;
export const cardBankStopsFromPreviewId = bank2StopsFromPreviewId;
/** 'lw2-honeycomb' -> 'honeycomb', or null. */
export function cardBankIdFromPreviewId(previewId) {
  if (typeof previewId !== 'string' || !previewId.startsWith(BANK2_PREVIEW_PREFIX)) return null;
  const id = previewId.slice(BANK2_PREVIEW_PREFIX.length).split('--')[0];
  return isCardBankPatternId(id) ? id : null;
}

/** The Studio source for a bank pattern, or ''. */
export const cardBankPatternCode = (id, stops = null) => (
  isSignaturePatternId(id) ? signaturePatternCode(id, stops) : bank2PatternCode(id, stops)
);

/**
 * Does this card config name a signature pattern anywhere a pattern can be
 * named? Those read where each light sits, so the save brings the position
 * table (lib/cardShapeMap.js). Without the table they still play, along the line.
 */
export function configPlaysSignature(config = {}) {
  const zonePlays = zone => isSignaturePatternId(zone?.patternId);
  const lookPlays = look => zonePlays(look) || isSignaturePatternId(look?.preset) || (look?.zones || []).some(zonePlays);
  return (config.zones || []).some(zonePlays)
    || (config.zoneSets || []).some(set => (Array.isArray(set) ? set : []).some(zonePlays))
    || (config.looks || []).some(lookPlays)
    || (config.timeline?.cues || []).some(cue => lookPlays(cue?.look));
}
