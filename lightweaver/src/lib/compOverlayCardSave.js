// Save to card for comps with overlays.
//
// A comp plays on the card as zones (cardComp.js), and zones cannot carry an
// overlay. So a comp whose arrangement has an overlay showing goes to the card
// as a 20 second recording of the comp, patterns and overlays mixed
// (compOverlayRecording.js). The owner's playlist does not change: it still
// holds the comp entry. Only the copy of the project sent to the card plays
// the recording in that entry's place.
//
// One recording per comp. It is kept in the project's recordings, and the next
// save reuses it while the comp, its overlays, the artwork and the wiring are
// unchanged; when any of them changed it is recorded again into the same entry,
// so copies never pile up.
//
// Everything is decided before anything is sent: a recording that will not fit
// the card stops the save with a sentence, and a card that cannot play
// recordings gets the comp as zones without its overlays, with a sentence.

import { prepareCardDeployment } from './cardDeployment.js';
import { BUILT_PATTERN_CARD_STAND_IN, cardArrangementOf, cardNativeContext, nativeCompNeeds, nativeLimitProblem } from './cardArrangement.js';
import { groupingLines, normalizeGroupings, resolveGrouping, swatchOf } from './groupings.js';
import { columnView, compRecordingKey, parseCompRecordingKey } from './compColumns.js';
import { isBuiltPatternId } from './builtPattern.js';
import { normalizePatternLabSequenceAssets } from './patternLabHandoff.js';
import { applyRecordedSequenceAsset, createRecordedSequenceAsset } from './recordedSequenceAsset.js';
import { lwseqTopologyVersion } from './standaloneController.js';
import {
  COMP_OVERLAY_MAX_BYTES, COMP_OVERLAY_RECORD_SECONDS, compRecordingReason, compRecordingSentence,
  compRecordingTooBigSentence, estimateCompOverlayBake, hashCompOverlaySource, recordCompOverlay,
  verifyCompOverlayRecording,
} from './compOverlayRecording.js';

// The card's built-in memory holds 640 KiB of recordings in all
// (firmware LightweaverMediaStorePolicy.h, LW_FLASH_MEDIA_MAX_BYTES).
export const CARD_FLASH_MEDIA_TOTAL_BYTES = 640 * 1024;
const MEDIA_CHUNK_BYTES = 2048;

const groupingsOf = project => project?.layoutGroupings ?? project?.groupings ?? project?.compiledWiring?.groupings ?? null;
const symmetryOf = project => project?.layoutSymmetry ?? project?.symmetry ?? null;
const compName = grouping => String(grouping?.name || '').trim() || 'This comp';

/** The sentence for a card that cannot play recordings. */
export function compNoRecordingsSentence(name, reason = 'an overlay') {
  const lost = /flow/.test(reason) ? 'its flow' : /Explore/.test(reason) ? 'its Explore pattern' : 'its overlay';
  return `${name || 'This comp'} is saved without ${lost}, because this card cannot play recordings. Update the card to play it.`;
}

/** Is this comp recording still the comp as the project has it now? */
export async function compOverlayRecordingCurrent({ bytes = null, sidecar } = {}, project = {}) {
  const record = groupingsOf(project);
  const strips = project?.strips || [];
  const named = parseCompRecordingKey(sidecar?.groupingId);
  const state = record ? normalizeGroupings(record, strips) : null;
  const found = state ? columnView(state, named.groupingId, named.columnId) : null;
  if (!found) return { ok: false, reason: 'comp-missing' };
  const input = {
    grouping: resolveGrouping(state, found),
    strips, compiledWiring: project?.compiledWiring || null, symmetry: symmetryOf(project),
  };
  // A recording is still its comp whether or not its overlays were converted
  // for a raw strip (lib/overlayStripColour.js); the next save settles that.
  const plain = await verifyCompOverlayRecording({ bytes, sidecar }, input);
  if (plain.ok || plain.reason !== 'recording-stale') return plain;
  const led = { outputGammaEnabled: false, outputGammaValue: project?.standaloneController?.led?.outputGammaValue };
  return verifyCompOverlayRecording({ bytes, sidecar }, { ...input, led });
}

/**
 * The enabled comp entries that must be recorded for the card, each with the
 * `reason` it is (the words after "because it has"). Without `native` a comp
 * with an overlay, a flow or an Explore pattern is recorded. With it
 * ({ capabilities, compiledWiring }), a card that plays Flow and Explore
 * itself records only what it cannot: an overlay, or a project over the
 * card's limits (16 flows and 4096 lights of flow, 16 recipes), counted
 * across the comps in playlist order.
 */
export function compsNeedingRecording(controller = {}, groupings = null, strips = [], native = null) {
  const state = normalizeGroupings(groupings, strips);
  const byId = new Map(state.groupings.map(grouping => [grouping.id, grouping]));
  // The comp (column) an entry plays: its arrangement showing that column.
  const viewOf = entry => columnView(state, entry.groupingId, entry.columnId || null);
  const context = native?.compiledWiring
    ? cardNativeContext({ capabilities: native.capabilities, strips, built: state.built, compiled: native.compiledWiring })
    : null;
  const flows = new Map();
  const recipes = new Set();
  const out = [];
  for (const entry of Array.isArray(controller?.playlist) ? controller.playlist : []) {
    if (entry?.type !== 'comp' || entry.enabled === false || !byId.has(entry.groupingId)) continue;
    const grouping = resolveGrouping(state, viewOf(entry));
    let reason = compRecordingReason(grouping, context);
    if (!reason && context) {
      const needs = nativeCompNeeds({ grouping, compiled: native.compiledWiring, native: context });
      if (needs) {
        const nextFlows = new Map([...flows, ...needs.flows]);
        const nextRecipes = new Set([...recipes, ...needs.recipes]);
        const limit = nativeLimitProblem({
          flows: [...nextFlows.values()].map(count => ({ count })),
          recipes: [...nextRecipes].map(id => ({ id })),
        });
        if (limit) reason = compRecordingReason(grouping, { ...context, limit });
        else { needs.flows.forEach((count, key) => flows.set(key, count)); needs.recipes.forEach(id => recipes.add(id)); }
      }
    }
    if (reason) out.push({ entry, grouping, reason });
  }
  return out;
}

const joinNames = names => (names.length <= 1 ? names[0] || '' : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

/**
 * What the owner should hear when the LIVE arrangement (the zones every card
 * plays, not a playlist comp entry) uses an Explore or Builder pattern, or a
 * flow, that this card cannot play natively. The card plays such a pattern as
 * the Aurora stand-in and the flow along the wire. Empty when nothing is lost,
 * when a recording of the same arrangement already plays it as a comp entry,
 * or when the card plays all of it (layerFlow / layerRecipes).
 */
export function liveArrangementSentences({ controller = {}, groupings = null, strips = [], compiledWiring = null, capabilities = null } = {}) {
  if (!groupings || typeof groupings !== 'object') return [];
  const state = normalizeGroupings(groupings, strips);
  const live = cardArrangementOf(state, controller?.playlist);
  if (!live) return [];
  const recorded = compsNeedingRecording(controller, groupings, strips, { capabilities, compiledWiring });
  if (recorded.some(item => compRecordingKey(item.grouping) === compRecordingKey(live))) return [];
  const native = cardNativeContext({ capabilities, strips, built: state.built, compiled: compiledWiring });
  const { players, strips: ownStrips, kaleidoscopes } = groupingLines(live, strips.map(strip => strip.id));
  const builtNames = [];
  const note = (look, fallback) => {
    if (!look || !isBuiltPatternId(look.patternId)) return;
    if (native?.recipes) return;
    const name = (look.swatchId && swatchOf(state, look.swatchId)?.name) || fallback;
    if (name && !builtNames.includes(name)) builtNames.push(name);
  };
  for (const { layer } of players) if (layer.lookOn !== false) note(layer.look, layer.name);
  for (const { look, stripId } of ownStrips) note(look, stripId);
  for (const { look, groupName } of kaleidoscopes) note(look, groupName);
  // A flow plays along the wire when the card cannot play flows, and always
  // inside a Kaleidoscope (the card refuses that pair on one zone).
  const flowNames = [];
  for (const { layer } of players) if (layer.flow && !native?.flow) flowNames.push(layer.name);
  for (const { layer } of kaleidoscopes) if (layer.flow && !flowNames.includes(layer.name)) flowNames.push(layer.name);
  if (!builtNames.length && !flowNames.length) return [];
  const name = compName(live);
  const parts = [];
  if (builtNames.length) parts.push(`${joinNames(builtNames)} ${builtNames.length === 1 ? 'plays' : 'play'} as ${BUILT_PATTERN_CARD_STAND_IN[0].toUpperCase()}${BUILT_PATTERN_CARD_STAND_IN.slice(1)} on this card`);
  if (flowNames.length) parts.push(`the flow of ${joinNames(flowNames)} plays along the wire`);
  const room = cardRecordingRoom(capabilities, compiledWiring?.outputs?.length || 1);
  const fix = room ? ` Add ${name === 'This comp' ? 'this comp' : name} to the timeline to play it exactly as a recording.` : '';
  const lead = parts.join(', and ');
  return [`${lead[0].toUpperCase()}${lead.slice(1)}, until the card update.${fix}`];
}

/** The recording a comp already has in the project, if any. */
export function compRecordingAsset(controller = {}, groupingKey = '') {
  return normalizePatternLabSequenceAssets(controller?.sequenceAssets)
    .find(asset => asset.source?.kind === 'comp-overlay' && asset.source.payload?.groupingId === groupingKey) || null;
}

// What the card says it can take. null when it cannot play recordings at all.
function cardRecordingRoom(capabilities = null, outputCount = 1) {
  const media = capabilities?.sequenceMedia;
  if (media?.version !== 2 || !(media.chunkBytes >= MEDIA_CHUNK_BYTES)) return null;
  if (capabilities?.recordedMediaStore === 'none') return null;
  if ((capabilities?.outputTopology?.sequenceVersion ?? 1) < lwseqTopologyVersion(outputCount)) return null;
  const perFile = Math.min(COMP_OVERLAY_MAX_BYTES, Number(media.maxBytes) || 0,
    Number.isFinite(capabilities?.recordedMediaMaxBytes) ? capabilities.recordedMediaMaxBytes : Infinity);
  const total = capabilities?.recordedMediaStore === 'flash' ? CARD_FLASH_MEDIA_TOTAL_BYTES : Infinity;
  return { perFile, total };
}

const tooBig = message => Object.assign(new Error(message), { code: 'comp-recording-too-big' });

/**
 * Get every comp with an overlay ready for the card.
 *
 * `renderBaseFor(grouping)` returns `renderBase(t)` for that arrangement (the
 * strip patterns as the Layout canvas draws them); it is only called for a comp
 * that must be recorded. Returns:
 *   storedController  the project's controller, with the comp recordings saved
 *                     (the playlist and the recording selected elsewhere unchanged)
 *   cardController    the controller to send: each such comp entry plays its recording
 *   sentences         what to tell the owner once the save is done
 *   recorded          the names of the comps recorded on this save
 *   swapped           true when the card's copy plays a recording somewhere
 * Throws an Error with code 'comp-recording-too-big' and the owner's sentence
 * when a recording would not fit, before anything is recorded or sent.
 */
export async function prepareCompOverlaysForCard({
  controller = {}, groupings = null, strips = [], compiledWiring = null, symmetry = null,
  capabilities = null, renderBaseFor = null, signal = null,
  seconds = COMP_OVERLAY_RECORD_SECONDS, record = recordCompOverlay,
} = {}) {
  const comps = compsNeedingRecording(controller, groupings, strips, { capabilities, compiledWiring });
  if (!comps.length) return { storedController: controller, cardController: controller, sentences: [], recorded: [], swapped: false };
  const room = cardRecordingRoom(capabilities, compiledWiring?.outputs?.length || 1);
  if (!room) {
    return { storedController: controller, cardController: controller, recorded: [], swapped: false,
      sentences: comps.map(({ grouping, reason }) => compNoRecordingsSentence(compName(grouping), reason)) };
  }

  // Size first: nothing is recorded when any of them will not fit.
  const plans = [];
  for (const { entry, grouping, reason } of comps) {
    const estimate = estimateCompOverlayBake(compiledWiring, { seconds, maxBytes: room.perFile });
    if (!estimate.fits) throw tooBig(compRecordingTooBigSentence(compName(grouping), estimate.totalBytes, estimate.maxBytes, reason));
    const existing = compRecordingAsset(controller, compRecordingKey(grouping));
    const hash = await hashCompOverlaySource({ grouping, strips, compiledWiring, symmetry, led: controller?.led });
    const reuse = Boolean(existing?.mediaRef && existing.mediaRef.sha256 === existing.manifest?.lwseqSha256
      && existing.manifest?.layoutPhysicalOrderSha256 === hash && existing.byteLength === estimate.totalBytes);
    plans.push({ entry, grouping, reason, estimate, existing, reuse });
  }
  const others = normalizePatternLabSequenceAssets(controller?.sequenceAssets);
  const otherMedia = (Array.isArray(controller?.playlist) ? controller.playlist : [])
    .filter(item => item?.type === 'sequence' && item.enabled !== false)
    .map(item => others.find(asset => asset.id === item.sequenceAssetId))
    .filter(asset => asset && !plans.some(plan => plan.existing?.id === asset.id));
  const sent = new Map([...otherMedia.map(asset => [asset.id, asset.byteLength]),
    ...plans.map(plan => [plan.existing?.id || `new-${compRecordingKey(plan.grouping)}`, plan.estimate.totalBytes])]);
  const totalBytes = [...sent.values()].reduce((sum, bytes) => sum + bytes, 0);
  if (totalBytes > room.total) {
    const names = plans.map(plan => compName(plan.grouping)).join(' and ');
    throw tooBig(compRecordingTooBigSentence(names, totalBytes, room.total));
  }

  let stored = controller;
  const recorded = [];
  const assetFor = new Map();
  for (const plan of plans) {
    if (signal?.aborted) throw Object.assign(new Error('The save was stopped.'), { name: 'AbortError' });
    if (plan.reuse) { assetFor.set(plan.entry.id, plan.existing.id); continue; }
    if (typeof renderBaseFor !== 'function') throw new TypeError('Recording a comp needs the pattern renderer.');
    const bakeResult = await record({
      grouping: plan.grouping, strips, compiledWiring, symmetry, led: controller?.led, seconds, maxBytes: room.perFile, signal,
      renderBase: await renderBaseFor(plan.grouping),
    });
    const result = await createRecordedSequenceAsset({
      kind: 'comp-overlay', bakeResult, controller: stored,
      label: `${compName(plan.grouping)} comp`, replaceId: plan.existing?.id || '',
    });
    const before = stored.activeSequenceAssetId;
    stored = await applyRecordedSequenceAsset(stored, result);
    // A comp recording is never the recording the owner picked to play.
    stored = { ...stored, activeSequenceAssetId: before ?? '' };
    if (before === undefined) delete stored.activeSequenceAssetId;
    assetFor.set(plan.entry.id, result.asset.id);
    recorded.push(compName(plan.grouping));
  }

  const cardController = {
    ...stored,
    playlist: stored.playlist.map(item => {
      const sequenceAssetId = item?.type === 'comp' ? assetFor.get(item.id) : null;
      if (!sequenceAssetId) return item;
      // The entry keeps its arrangement, so the card's zones are chosen as before.
      const { type, ...rest } = item;
      return { ...rest, type: 'sequence', sequenceAssetId };
    }),
  };
  return {
    storedController: stored, cardController, recorded, swapped: true,
    sentences: plans.map(plan => compRecordingSentence(compName(plan.grouping), plan.estimate.seconds, plan.reason)),
  };
}

/**
 * prepareCardDeployment for a project whose controller plays comp recordings
 * (`cardController`), fingerprinted as the project Studio has (`studioController`,
 * comps as comps). The card then reports the fingerprint Studio computes for
 * the open project, so a save does not read back as "differs".
 */
export function prepareCardDeploymentForComps(project, studioController, cardEvidence = {}) {
  if (!project || project.standaloneController === studioController || project.projectFingerprint) {
    return prepareCardDeployment(project, cardEvidence);
  }
  const studio = prepareCardDeployment({ ...project, standaloneController: studioController }, cardEvidence);
  return prepareCardDeployment({ ...project, projectFingerprint: studio.config.projectFingerprint }, cardEvidence);
}
