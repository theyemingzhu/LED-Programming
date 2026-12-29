import { useSyncExternalStore } from 'react';
import { builtRecipeOfSwatch, customSwatches, updateSwatch } from '../../../lib/groupings.js';
import { builtPatternHash, sealBuiltPattern } from '../../../lib/builtPattern.js';
import { photoRecipe } from '../../../lib/photoPalette.js';
import {
  LOOK_PALETTES, LOOK_PALETTE_FIXED, LOOK_PALETTE_WAITS, canRecolour, cardPlaysLookPalettes, sameLookPalette,
} from '../../../lib/lookPalette.js';
import { cardPatternBankLevel } from '../../../lib/cardPatternBank2.js';
import { CARD_BANK_PATTERN_BY_ID } from '../../../lib/cardBankPatterns.js';
import { getCardLinkState, isCardLinkConnected, subscribeCardLink } from '../../../lib/cardLink.js';
import './flow-row.css';

// Colours: play a swatch's pattern in another set of colours. Original, the
// built-in sets, then the sets kept from photos. Stored on the swatch.

const gradient = stops => `linear-gradient(90deg, ${stops.join(', ')})`;

// The photo swatches still as the photo made them, as colour sets.
export function photoPalettesOf(groupings) {
  return customSwatches(groupings).flatMap(swatch => {
    const recipe = builtRecipeOfSwatch(groupings, swatch.id);
    const fresh = recipe ? sealBuiltPattern(photoRecipe(recipe.palette)) : null;
    if (!fresh || builtPatternHash(fresh) !== swatch.patternId.slice(6)) return [];
    return [{ id: `photo-${swatch.id}`, name: swatch.name, stops: recipe.palette.slice(0, 6) }];
  });
}

export function ColoursRow({ swatch, groupings, ownColours, update, onEdit = null, mixed = false, name = 'Colors' }) {
  const cardLink = useSyncExternalStore(subscribeCardLink, getCardLinkState, getCardLinkState);
  if (!canRecolour(swatch.patternId)) {
    return <p className="ptn-colours-note" data-testid="colours-fixed">{LOOK_PALETTE_FIXED}</p>;
  }
  const choices = [...LOOK_PALETTES, ...photoPalettesOf(groupings).filter(choice => `photo-${swatch.id}` !== choice.id)];
  const chosen = swatch.palette ? choices.find(choice => sameLookPalette(choice, swatch.palette)) : null;
  const pick = palette => (onEdit ? onEdit({ palette }) : update(current => updateSwatch(current, swatch.id, { palette })));
  // A built pattern's colours ride in its recipe; only bank patterns wait for the card.
  // A signature look on a card without bank 4 plays its stand-in, in these colours.
  const entry = CARD_BANK_PATTERN_BY_ID.get(swatch.patternId);
  const bank = (CARD_BANK_PATTERN_BY_ID.get(entry?.near) || entry)?.bank;
  const capabilities = cardLink?.readiness?.capabilities;
  const waits = Boolean(swatch.palette && bank && isCardLinkConnected(cardLink) && cardLink?.readiness)
    && !(cardPlaysLookPalettes(capabilities) && cardPatternBankLevel(capabilities) >= bank);
  const chip = (id, name, stops, pressed, onClick) => (
    <button key={id} type="button" className="ptn-colours-chip" title={name} aria-label={`${name} colors`}
            aria-pressed={pressed} data-testid={`colours-${id}`} style={{ background: gradient(stops) }} onClick={onClick}/>
  );
  return (
    <div className="ptn-colours" data-testid="colours-row">
      <div className="ptn-colours-head">
        <span className="ptn-colours-label">{name}</span>
        <span className="ptn-colours-now">{mixed ? 'Mixed' : swatch.palette ? chosen?.name || 'Custom' : 'Original'}</span>
      </div>
      <div className="ptn-colours-chips" role="group" aria-label="Colors">
        {chip('original', 'Original', ownColours, !mixed && !swatch.palette, () => pick(null))}
        {choices.map(choice => chip(choice.id, choice.name, choice.stops, !mixed && chosen?.id === choice.id,
          () => pick({ id: choice.id, stops: choice.stops })))}
      </div>
      {waits && <p className="ptn-colours-note" role="status" data-testid="colours-card-update">{LOOK_PALETTE_WAITS}</p>}
    </div>
  );
}
