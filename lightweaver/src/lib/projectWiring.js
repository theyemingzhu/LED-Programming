import { compileWiring } from './wiringCompiler.js';
import { createGpioColors } from '../components/layout/shared/gpioColors.js';
import { editorGroupings } from './editorGroupings.js';
import { groupingsAreEmpty, normalizeGroupings } from './groupings.js';
import { physicalStrips } from './stripTwins.js';

const ONLY_TOO_MANY_PARTS = errors => errors.length > 0 && errors.every(error => error.code === 'zone-limit');

// Strips joined into one part play one look, so it has to be the same look already.
const PLAYBACK = ['patternId', 'speed', 'brightness', 'hueShift', 'customHue', 'customSaturation', 'customBreathe', 'customDrift', 'enabled'];
const looksAgree = (patchBoard, savedLooks) => {
  if ((savedLooks || []).some(look => Object.keys(look?.sectionLooks || {}).length)) return false;
  if ((patchBoard?.groups || []).some(group => group?.playback?.patternId)) return false;
  const keys = (patchBoard?.patches || []).map(patch => JSON.stringify(PLAYBACK.map(name => patch?.playback?.[name] ?? null)));
  return keys.every(key => key === keys[0]);
};

// With no arrangement every loose strip is a part of its own, and an ordinary
// drawing has more of them than a card holds. Such a project plays the layers
// Layout already shows for it (one per output), as long as its strips all play
// the same look: joining strips that play different looks would change the piece.
// Nothing is written to the project.
export function compileProjectWiring({ layerNames = null, patchBoard = null, savedLooks = [], ...options } = {}) {
  const compiled = compileWiring(options);
  if (options.groupings && !groupingsAreEmpty(normalizeGroupings(options.groupings, options.strips))) return compiled;
  if (compiled.ok || !ONLY_TOO_MANY_PARTS(compiled.errors) || !options.wiring?.outputs || !looksAgree(patchBoard, savedLooks)) return compiled;
  const strips = physicalStrips(options.strips || []);
  const shown = editorGroupings(normalizeGroupings(options.groupings, strips), strips, createGpioColors(options.wiring, strips), layerNames);
  if (groupingsAreEmpty(shown)) return compiled;
  const joined = compileWiring({ ...options, groupings: shown });
  return joined.ok ? joined : compiled;
}
