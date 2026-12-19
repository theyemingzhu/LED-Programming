// The strip patterns of an arrangement, drawn off screen for a comp recording.
//
// The same inputs the Layout canvas draws from (layoutFrameInputs.js) and the
// same isolated pattern renderer, so the recording plays what the Layout
// preview shows. Browser only: pattern code runs in a sandboxed frame.

import { buildLayoutFrameInputs } from './layoutFrameInputs.js';
import { createPatternFrameService } from './patternFrameIsolation.js';
import { renderIsolatedLayoutFrame } from '../components/layout/hooks/useIsolatedLayoutFrame.js';
import { REAL_PATTERN_BY_ID } from '../v3/v3-data.js';
import { timelineCardSentences } from './cardTimeline.js';
import { compsNeedingRecording, liveArrangementSentences, prepareCompOverlaysForCard } from './compOverlayCardSave.js';

// How many frames a recording draws at once (see createCompOverlayRenderer).
const RENDER_POOL = 3;

const previewPalette = patternId => REAL_PATTERN_BY_ID.get(patternId)?.pal;

/**
 * `project` holds the strips (with their LED positions), patchBoard, wiring,
 * compiledWiring, sectionTargets, symmetry, sidesMirrored and `pattern` (the
 * project's pattern settings). Returns `{ renderBaseFor(grouping), dispose() }`;
 * `renderBaseFor` takes a RESOLVED grouping and gives `renderBase(t)`.
 */
export function createCompOverlayRenderer(project = {}, { createService = createPatternFrameService, poolSize = RENDER_POOL } = {}) {
  // A service draws one frame at a time. A few of them let a recording ask for
  // the next frames while one is still drawing (bakeCompOverlay reads ahead),
  // so a busy page (the canvas, Live) does not stretch the save frame by frame.
  const services = [];
  const idle = [];
  const waiting = [];
  const acquire = () => {
    if (idle.length) return Promise.resolve(idle.pop());
    if (services.length < Math.max(1, poolSize)) {
      const service = createService();
      services.push(service);
      return Promise.resolve(service);
    }
    return new Promise(resolve => waiting.push(resolve));
  };
  const release = service => {
    const next = waiting.shift();
    if (next) next(service); else idle.push(service);
  };
  return {
    renderBaseFor(grouping) {
      const inputs = buildLayoutFrameInputs({
        strips: project.strips || [], patchBoard: project.patchBoard || null, wiring: project.wiring || null,
        compiledWiring: project.compiledWiring || null, sectionTargets: project.sectionTargets || [],
        hidden: {}, grouping, symmetry: project.symmetry || null, sidesMirrored: project.sidesMirrored,
        pattern: project.pattern || {}, paletteForPattern: previewPalette,
      });
      return async t => {
        const service = await acquire();
        try {
          return await renderIsolatedLayoutFrame({ inputs, t, previewTime: t }, service);
        } finally {
          release(service);
        }
      };
    },
    dispose() {
      services.splice(0).forEach(service => service?.dispose?.());
      idle.length = 0;
    },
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
  // The Timeline's own sentences: what a card without it cannot play yet.
  const timelineSentences = recorded => timelineCardSentences({
    playlist: Array.isArray(controller.playlist) ? controller.playlist : [],
    timing: controller.controls?.playlist || {}, capabilities, recorded,
  });
  const timelineLoses = timelineSentences([]).length > 0;
  if (!needsRecording && !liveLoses && !timelineLoses) return null;
  let reported = null;
  try { reported = typeof readCapabilities === 'function' ? await readCapabilities() : null; } catch { reported = null; }
  const cardCapabilities = { ...(capabilities || {}), ...(reported || {}) };
  const liveSentences = liveArrangementSentences({ controller, groupings, strips, capabilities: cardCapabilities, compiledWiring });
  const recordingEntries = compsNeedingRecording(controller, groupings, strips, { capabilities: cardCapabilities, compiledWiring });
  const recordedIds = recordingEntries.map(item => item?.entry?.id).filter(Boolean);
  const tlSentences = timelineCardSentences({
    playlist: Array.isArray(controller.playlist) ? controller.playlist : [],
    timing: controller.controls?.playlist || {}, capabilities: cardCapabilities, recorded: recordedIds,
  });
  const extraSentences = [...liveSentences, ...tlSentences];
  if (!recordingEntries.length) {
    return extraSentences.length
      ? { storedController: controller, cardController: controller, sentences: extraSentences, recorded: [], swapped: false }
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
    return extraSentences.length ? { ...result, sentences: [...result.sentences, ...extraSentences] } : result;
  } finally {
    renderer.dispose();
  }
}
