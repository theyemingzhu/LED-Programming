// How each look on the owner's screens is drawn: the pattern Studio renders for
// it and its colors. A look the owner made is drawn from the choices themselves.
import { bankPreviewPatternId } from './cardPatternBank.js';
import { cardPatternBankLevel } from './cardPatternBank2.js';
import { SIGNATURE_BANK_VERSION } from './signaturePatterns.js';
import { builtPatternHash } from './builtPattern.js';
import { registerBuiltPatterns } from './builtPatternRegistry.js';
import { makePatternId, makeRecipe } from './ownerMake.js';
import { createProjectPreviewStrip } from './previewVisuals.js';
import { tileShapePoints } from './patternTileShape.js';
import { adaptPattern } from '../v3/v3-data.js';

// With no card heard yet, each look is drawn as a current card plays it.
const NEWEST_BANK = SIGNATURE_BANK_VERSION;

export function drawMake(make) {
  const recipe = makeRecipe(make);
  registerBuiltPatterns({ [builtPatternHash(recipe)]: recipe });
  return { patternId: makePatternId(make), palette: make.colors };
}

export function drawPattern(patternId, capabilities = null) {
  const bank = capabilities ? cardPatternBankLevel(capabilities) : NEWEST_BANK;
  return { patternId: bankPreviewPatternId(patternId, bank) || patternId, palette: adaptPattern(patternId).pal };
}

/** `look` as ownerLooks() gives it; `held` is the same look as the card reports it. */
export function drawLook(look, { capabilities = null, held = null } = {}) {
  if (look.make) return drawMake(look.make);
  return drawPattern(look.patternId || look.drawId || held?.patternIds?.[0] || look.id, capabilities);
}

/** The piece's shape for the large light and for the tiles. */
export function glowShapes(strips) {
  const preview = createProjectPreviewStrip({ strips: Array.isArray(strips) ? strips : [] });
  const shape = max => tileShapePoints(preview.pts, { max, offIndexes: preview.offIndexes, twins: preview.twins });
  return { stage: shape(260), tile: shape(110) };
}
