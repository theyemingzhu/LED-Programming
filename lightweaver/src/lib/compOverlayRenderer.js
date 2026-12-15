// The strip patterns of an arrangement, drawn off screen for a comp recording.
//
// The same inputs the Layout canvas draws from (layoutFrameInputs.js) and the
// same isolated pattern renderer, so the recording plays what the Layout
// preview shows. Browser only: pattern code runs in a sandboxed frame.

import { buildLayoutFrameInputs } from './layoutFrameInputs.js';
import { createPatternFrameService } from './patternFrameIsolation.js';
import { renderIsolatedLayoutFrame } from '../components/layout/hooks/useIsolatedLayoutFrame.js';
import { REAL_PATTERN_BY_ID } from '../v3/v3-data.js';
import { compsNeedingRecording, liveArrangementSentences, prepareCompOverlaysForCard } from './compOverlayCardSave.js';

const previewPalette = patternId => REAL_PATTERN_BY_ID.get(patternId)?.pal;

/**
 * `project` holds the strips (with their LED positions), patchBoard, wiring,
 * compiledWiring, sectionTargets, symmetry, sidesMirrored and `pattern` (the
 * project's pattern settings). Returns `{ renderBaseFor(grouping), dispose() }`;
 * `renderBaseFor` takes a RESOLVED grouping and gives `renderBase(t)`.
 */
export function createCompOverlayRenderer(project = {}, { createService = createPatternFrameService } = {}) {
  let service = null;
  return {
    renderBaseFor(grouping) {
      const inputs = buildLayoutFrameInputs({
        strips: project.strips || [], patchBoard: project.patchBoard || null, wiring: project.wiring || null,
        compiledWiring: project.compiledWiring || null, sectionTargets: project.sectionTargets || [],
        hidden: {}, grouping, symmetry: project.symmetry || null, sidesMirrored: project.sidesMirrored,
        pattern: project.pattern || {}, paletteForPattern: previewPalette,
      });
      return t => {
        service ||= createService();
        return renderIsolatedLayoutFrame({ inputs, t, previewTime: t }, service);
      };
    },
    dispose() { service?.dispose?.(); service = null; },
  };
}

/**
 * Save to card's one call: the project's comps with overlays, ready to send.
 * `snapshot` is the serialized project; `readCapabilities()` asks the card
 * what it can play (only when a comp needs it). Returns the result of
 * prepareCompOverlaysForCard, or null when no comp has an overlay.
 */
export async function prepareCompOverlaySave({ snapshot = {}, compiledWiring = null, sectionTargets = [], capabilities = null, readCapabilities = null, signal = null } = {}) {
  const layout = snapshot.layout || {};
  const controller = snapshot.devices?.standaloneController || {};
  const strips = layout.strips || [];
  const groupings = layout.groupings ?? compiledWiring?.groupings ?? null;
  // What the connected card is already known to play itself decides first;
  // a card that reports more later is handled inside prepareCompOverlaysForCard.
  const known = { capabilities, compiledWiring };
  const needsRecording = compsNeedingRecording(controller, groupings, strips, known).length > 0;
  // The live arrangement may lose a pattern or a flow on a card that cannot play it.
  const liveLoses = liveArrangementSentences({ controller, groupings, strips, ...known }).length > 0;
  if (!needsRecording && !liveLoses) return null;
  let reported = null;
  try { reported = typeof readCapabilities === 'function' ? await readCapabilities() : null; } catch { reported = null; }
  const cardCapabilities = { ...(capabilities || {}), ...(reported || {}) };
  const liveSentences = liveArrangementSentences({ controller, groupings, strips, capabilities: cardCapabilities, compiledWiring });
  if (!compsNeedingRecording(controller, groupings, strips, { capabilities: cardCapabilities, compiledWiring }).length) {
    return liveSentences.length
      ? { storedController: controller, cardController: controller, sentences: liveSentences, recorded: [], swapped: false }
      : null;
  }
  const symmetry = layout.symmetry || null;
  const renderer = createCompOverlayRenderer({
    strips, patchBoard: layout.patchBoard, wiring: layout.wiring, compiledWiring, sectionTargets, symmetry,
    sidesMirrored: snapshot.pattern?.sidesMirrored !== false, pattern: snapshot.pattern || {},
  });
  try {
    const result = await prepareCompOverlaysForCard({
      controller, groupings, strips, compiledWiring, symmetry, signal,
      capabilities: cardCapabilities,
      renderBaseFor: grouping => renderer.renderBaseFor(grouping),
    });
    return liveSentences.length ? { ...result, sentences: [...result.sentences, ...liveSentences] } : result;
  } finally {
    renderer.dispose();
  }
}
