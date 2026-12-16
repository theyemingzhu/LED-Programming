// Retiring the Show › Scenes tab (docs/timeline.md, stage 5): every saved scene
// becomes a recording, and each recording becomes a Moment in the Timeline.
//
// A scene is recorded exactly the way its own editor records it (one complete
// loop, 24 fps, baked against the project's real wiring), so a converted scene
// plays on the card as the same frames. The scene source stays in the project:
// nothing is deleted, and recording again replaces the scene's recording in place.

import { isImplicitDefaultPatternPlaylist, makeSequencePlaylistItem } from './cardPlaylist.js';
import { applyRecordedSequenceAsset, createRecordedSequenceAsset } from './recordedSequenceAsset.js';
import { normalizeSceneExpression } from './sceneExpression.js';
import { bakeSceneExpressionFlow, canonicalSceneExpressionBakeJson, verifySceneExpressionFlowBake } from './sceneExpressionRecording.js';

const sceneList = expressionScenes => (Array.isArray(expressionScenes?.scenes) ? expressionScenes.scenes : [])
  .filter(scene => scene && typeof scene.id === 'string' && scene.id);

function canonicalScene(scene) {
  try { return canonicalSceneExpressionBakeJson(normalizeSceneExpression(scene)); } catch { return null; }
}

function sceneAsset(controller, sceneId) {
  return (Array.isArray(controller?.sequenceAssets) ? controller.sequenceAssets : [])
    .find(asset => asset?.source?.kind === 'expression-scene' && asset.source.payload?.id === sceneId) || null;
}

/**
 * Each saved scene and whether it already plays as a recording.
 * state: 'recorded' (a recording of exactly this scene exists),
 * 'changed' (a recording exists, but the scene was edited since), 'new'.
 */
export function sceneRecordingStatus(expressionScenes, controller) {
  return sceneList(expressionScenes).map(scene => {
    const asset = sceneAsset(controller, scene.id);
    const name = String(scene.name || 'Untitled scene');
    if (!asset) return { id: scene.id, name, scene, state: 'new', assetId: null };
    const same = canonicalScene(scene) !== null && canonicalScene(scene) === canonicalScene(asset.source.payload);
    return { id: scene.id, name, scene, state: same ? 'recorded' : 'changed', assetId: asset.id };
  });
}

/** The scenes that still need recording. */
export function scenesNeedingRecording(expressionScenes, controller) {
  return sceneRecordingStatus(expressionScenes, controller).filter(item => item.state !== 'recorded');
}

/** What a scene is baked against: the same fields its editor uses. */
export function sceneRecordingInput(scene, project) {
  return {
    scene, strips: project.strips, patchBoard: project.patchBoard,
    wiring: project.wiring, compiledWiring: project.compiledWiring,
    sectionFamilies: project.sectionFamilies, layoutLayerGroups: project.layoutLayerGroups,
    symmetry: project.layoutSymmetry, sidesMirrored: project.sidesMirrored,
    palette: project.palette, hidden: project.hidden, fps: 24,
  };
}

// Engine errors name internals; an owner needs to know what to do.
function plainReason(error) {
  const text = String(error?.message || '');
  if (/seconds/.test(text) && /at most/.test(text)) return 'It is longer than 10 minutes, the longest a recording can be.';
  if (/storage limit|MB|MiB|library is full|no room/i.test(text)) return 'There is no room left for it in the project’s recordings.';
  if (/wiring|outputs|LED/i.test(text)) return 'The lights are not wired yet. Wire them in Layout, then try again.';
  return 'It refers to parts of the artwork that are gone, so it cannot be drawn.';
}

/**
 * Record `items` (from scenesNeedingRecording) one after another into a copy of
 * `controller`. Returns the new controller, the recording ids made, and the
 * scenes that could not be recorded with a sentence each. A cancel keeps what
 * was finished.
 */
export async function recordScenes({ items, project, controller, signal, onProgress } = {}) {
  let next = controller || {};
  const recorded = [];
  const failed = [];
  const list = Array.isArray(items) ? items : [];
  for (let index = 0; index < list.length; index += 1) {
    if (signal?.aborted) break;
    const item = list[index];
    onProgress?.({ index, total: list.length, name: item.name });
    try {
      const input = sceneRecordingInput(item.scene, project);
      const bakeResult = await bakeSceneExpressionFlow({ ...structuredClone(input), signal });
      const verified = await verifySceneExpressionFlowBake(bakeResult, { ...input, signal });
      if (!verified.ok) throw verified.error || new Error(verified.reason);
      const result = await createRecordedSequenceAsset({
        kind: 'expression-scene', bakeResult, controller: next, label: item.name, sourceSnapshot: input,
      });
      const applied = await applyRecordedSequenceAsset(next, result);
      // Recording a scene is not choosing it as the card's single recording.
      next = { ...applied, activeSequenceAssetId: next.activeSequenceAssetId ?? applied.activeSequenceAssetId };
      if (next.activeSequenceAssetId === undefined) delete next.activeSequenceAssetId;
      recorded.push(result.asset.id);
    } catch (error) {
      if (error?.name === 'AbortError' || signal?.aborted) break;
      failed.push({ id: item.id, name: item.name, reason: plainReason(error) });
    }
  }
  return { controller: next, recorded, failed, cancelled: Boolean(signal?.aborted) };
}

/**
 * Pure: `prev` with the recordings `ids` taken from `recordedController`, and
 * one Moment per recording added at the end of the Timeline unless one already
 * plays it. The untouched default patterns are not an authored timeline, so
 * the recordings replace them, as the first thing added always does.
 * Returns { controller, added }; its playlist is raw, the caller normalizes it.
 */
export function mergeSceneRecordings(prev, recordedController, ids) {
  const current = prev || {};
  const wanted = new Set(ids || []);
  const fresh = (recordedController?.sequenceAssets || []).filter(asset => wanted.has(asset.id));
  const kept = (Array.isArray(current.sequenceAssets) ? current.sequenceAssets : []).filter(asset => !wanted.has(asset.id));
  const sequenceAssets = [...fresh, ...kept];
  const playlist = isImplicitDefaultPatternPlaylist(current.playlist) ? [] : (Array.isArray(current.playlist) ? current.playlist : []);
  const playing = new Set(playlist.filter(entry => entry?.type === 'sequence').map(entry => entry.sequenceAssetId));
  const used = new Set(playlist.map(entry => entry?.id));
  const added = [];
  for (const asset of fresh) {
    if (playing.has(asset.id)) continue;
    const item = makeSequencePlaylistItem(asset);
    if (!item) continue;
    let id = item.id;
    for (let n = 2; used.has(id); n += 1) id = `${item.id}-${n}`;
    used.add(id);
    added.push({ ...item, id });
  }
  return { controller: { ...current, sequenceAssets, playlist: [...playlist, ...added] }, added: added.length };
}
