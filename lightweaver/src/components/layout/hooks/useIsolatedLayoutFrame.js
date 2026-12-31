import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPatternFrameService } from '../../../lib/patternFrameIsolation.js';
import { renderIsolatedPixelFrame } from '../../../lib/isolatedFrameEngine.js';
import { CUSTOM_PATTERNS_EVENT, WORKSPACE_ASSETS_EVENT } from '../../../lib/customPatterns.js';
import { createLayoutFrameOwner, sameOpeningStill } from './layoutFrameOwner.js';
import { mapLayoutPatternFrame } from './layoutFrameMapping.js';
import { sampleSound } from '../../../lib/soundLevelStore.js';
import { PREVIEW_FRAME_MS } from '../../../lib/previewVisuals.js';
import { createFrameStore } from './frameStore.js';

// `sound` (a sound state) is given only by the live preview below. Recordings and
// card-save renders call this without it, so they never contain a reaction.
export async function renderIsolatedLayoutFrame({ inputs, t, previewTime, sound = null }, service) {
  // Freeze the physical LED mapping alongside the engine's own input snapshot.
  const mapping = structuredClone({ ...inputs.mapping, previewTime, sound });
  const frame = await renderIsolatedPixelFrame({ ...inputs.options, t }, service);
  return mapLayoutPatternFrame(frame, mapping);
}

// Counts edits to the pattern sources, so a changed pattern gets a fresh renderer.
function usePatternSourceRevision() {
  const [sourceRevision, setSourceRevision] = useState(0);
  useEffect(() => {
    const changed = () => setSourceRevision(revision => revision + 1);
    window.addEventListener(CUSTOM_PATTERNS_EVENT, changed);
    window.addEventListener(WORKSPACE_ASSETS_EVENT, changed);
    return () => {
      window.removeEventListener(CUSTOM_PATTERNS_EVENT, changed);
      window.removeEventListener(WORKSPACE_ASSETS_EVENT, changed);
    };
  }, []);
  return sourceRevision;
}

// The moment a canvas with its light off is drawn at.
const STILL_PREVIEW_SECONDS = 8.75;

export function useIsolatedLayoutFrame(inputs, t, previewTime) {
  const [frame, setFrame] = useState(() => new Map());
  const [error, setError] = useState(null);
  const sourceRevision = usePatternSourceRevision();
  const ownerRef = useRef(null);
  const identityRef = useRef(null);
  useEffect(() => {
    const owner = createLayoutFrameOwner({
      createService: createPatternFrameService,
      // Real time, read when the frame is made, so a reaction follows the room and not the preview clock.
      renderFrame: (request, service) => renderIsolatedLayoutFrame({ ...request, sound: sampleSound(globalThis.performance?.now?.() ?? Date.now()) }, service),
      onFrame: setFrame, onError: setError,
    });
    ownerRef.current = owner;
    return () => { owner.dispose(); ownerRef.current = null; };
  }, []);
  useEffect(() => {
    // No inputs: nothing to draw (the Timeline asks for a second picture only while two mix).
    if (!inputs) return;
    if (identityRef.current?.inputs !== inputs || identityRef.current?.sourceRevision !== sourceRevision) {
      identityRef.current = { inputs, sourceRevision };
    }
    ownerRef.current?.request({ inputs, t, previewTime }, identityRef.current);
  }, [inputs, t, previewTime, sourceRevision]);
  const retry = useCallback(() => ownerRef.current?.retry(), []);
  return { frame, error, retry };
}

/**
 * The canvas's own playing preview. The clock and the finished frames stay out of React state:
 * a tick asks for a frame, and only what reads the returned store draws it. (Keeping both in
 * state drew the whole Layout screen twice for every picture.)
 *
 * `lit` false shows the still of a dark canvas. `covered()` true means something else is on the
 * canvas (the Timeline), so the clock runs on but no frame is made for nobody.
 */
export function usePlayingLayoutFrame(inputs, { playing, lit, covered = null, projectId = null, projectGeneration = 0 }) {
  // The unlit canvas samples a different time. Never show those pixels as
  // the first paused Light frame while the renderer answers. Play and Pause
  // still share a store, so pausing holds the last picture.
  const store = useMemo(() => createFrameStore(new Map()), [lit, projectId, projectGeneration]);
  const [error, setError] = useState(null);
  const [waiting, setWaiting] = useState(false);
  const sourceRevision = usePatternSourceRevision();
  const ownerRef = useRef(null);
  // A restored copy can replace another with the same ID. Give each load
  // its own first picture, without rearming on edits or toggling Light.
  const opening = useMemo(() => ({ current: true }), [projectId, projectGeneration]);
  const identity = useMemo(() => ({
    inputs, sourceRevision, projectId, animated: playing && lit,
    openingStill: !lit && !playing
      && (opening.current === true || sameOpeningStill(opening.current, { inputs, sourceRevision, projectId })),
  }), [inputs, sourceRevision, projectId, playing, lit, opening]);
  const identityRef = useRef(identity);
  identityRef.current = identity;
  const visibility = useRef(0);
  const timeRef = useRef(0);
  const requestRef = useRef(null);
  const coveredRef = useRef(covered);
  coveredRef.current = covered;
  const resumeOpening = useCallback(() => {
    if (opening.pending !== identityRef.current || document.hidden || coveredRef.current?.()) return;
    opening.pending = null;
    requestRef.current();
  }, [opening]);
  useEffect(() => {
    setWaiting(false);
    const owner = createLayoutFrameOwner({
      createService: createPatternFrameService,
      isPreviewCurrent: (target, input) => target === identityRef.current && !document.hidden
        && input.visibility === visibility.current && !coveredRef.current?.(),
      onOpeningDiscarded: (target, canDefer) => {
        if (target !== identityRef.current) return;
        if (!canDefer || opening.current !== true) return false;
        // Timeline can acquire the canvas between submission and reply.
        // Share the one fresh sample already allowed for a tab switch.
        opening.current = target;
        opening.pending = target;
        return true;
      },
      renderFrame: (request, service) => renderIsolatedLayoutFrame({ ...request, sound: sampleSound(globalThis.performance?.now?.() ?? Date.now()) }, service),
      onFrame: (frame, owner) => {
        if (frame.size && opening.current === true) opening.current = owner?.openingStill ? owner : false;
        store.publish(frame);
      },
      onError: setError, onWaiting: setWaiting,
    });
    ownerRef.current = owner;
    const changed = () => {
      visibility.current++;
      const current = identityRef.current;
      if (!current.inputs) return;
      if (document.hidden) {
        // Retire at most one unfinished, verified opening. Remember its
        // identity so an edit, different source or load cannot inherit it.
        if (opening.current === true && owner.deferOpening(current)) {
          opening.current = current;
          opening.pending = current;
        } else opening.current = false;
      } else resumeOpening();
    };
    document.addEventListener('visibilitychange', changed);
    return () => { document.removeEventListener('visibilitychange', changed); owner.dispose(); ownerRef.current = null; };
  }, [store, opening, resumeOpening]);
  // The provider's placeholder is never a picture of the restored project.
  requestRef.current = () => inputs && ownerRef.current?.request(
    { inputs, t: lit ? timeRef.current : STILL_PREVIEW_SECONDS, previewTime: timeRef.current, visibility: visibility.current }, identity,
  );
  useEffect(() => {
    // Also when play stops: the picture that stays is the one at the paused time.
    if (!identity.openingStill) opening.current = false;
    // Chrome can prepare the page before navigation commits. Start the
    // first isolated job, with its own full deadline, only on activation.
    if (!playing && !lit && (document.hidden || coveredRef.current?.()) && (identity.openingStill || opening.pending)) {
      opening.pending = identity;
      return;
    }
    opening.pending = null;
    requestRef.current();
  }, [identity, opening, playing, lit]);
  // LayoutScreen re-renders when Timeline acquires or releases its picture.
  // An unlit canvas has no clock tick to request a deferred opening.
  const coveredStill = !playing && !lit && Boolean(covered?.());
  useEffect(() => { if (!coveredStill) resumeOpening(); }, [coveredStill, resumeOpening]);
  useEffect(() => {
    if (!playing) return undefined;
    let frame = 0;
    let previous = 0;
    let origin = null;
    // Resume where the pause left off rather than jumping ahead.
    const resumeAt = timeRef.current;
    const tick = now => {
      if (origin === null) origin = now / 1000 - resumeAt;
      if (now - previous >= PREVIEW_FRAME_MS) {
        timeRef.current = now / 1000 - origin;
        previous = now;
        if (!coveredRef.current?.()) requestRef.current();
      }
      frame = window.requestAnimationFrame(tick);
    };
    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, [playing]);
  const retry = useCallback(() => ownerRef.current?.retry(identity, visibility.current), [identity]);
  return { store, error: error || (waiting ? { waiting: true } : null), retry };
}
