// Stage's Music, for this visit only: while it is on, every look answers sound
// with one ready-made reaction (lib/soundReaction.js, lib/soundMotion.js), as
// if its swatch had that Sound setting. Nothing is saved, and a recording or a
// card save never sees it, because only the live Layout frame asks.
import { isReactionId, reactBytes } from './soundReaction.js';

export const STAGE_REACT_DEFAULT = 'full';
let bytes = null;

/** A reaction id ('full', 'kick', ...) or null to give every look its own setting back. */
export function setStageReact(id) { bytes = isReactionId(id) && id !== 'off' ? reactBytes(id) : null; }
export const stageReact = () => bytes;
/** The look the live frame uses: the look itself, or the look answering as Stage asks. */
export const withStageReact = look => (bytes ? { ...(look || {}), react: bytes } : (look || {}));
