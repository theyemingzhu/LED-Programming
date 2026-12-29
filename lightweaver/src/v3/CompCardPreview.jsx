import React, { useEffect, useImperativeHandle, useMemo, useState } from 'react';
import { claimLiveStream, releaseLiveStream, useLiveFrameStream, useLiveStreamOwner } from '../components/layout/hooks/useLiveFrameStream.js';
import { compFrameReader } from '../lib/layoutLiveFrame.js';
import { wiringGuardFor } from '../lib/cardWiringMatch.js';
import { liveStreamProblem, lightsStateOf } from '../lib/lightsStateLine.js';
import { followOf, usePublishFollow } from '../lib/followState.js';
import { resumeSharedPreview, useEditorPaused } from '../lib/installedLook.js';
import { useFollowRetry } from '../components/layout/hooks/useFollowRetry.js';
import { useFollowPower } from '../components/layout/hooks/useFollowPower.js';
import { useFollowStopped } from '../components/layout/hooks/useFollowStopped.js';
import { currentPatternPress, editorLeads, editorMaySend, useCheckingLights, useEditorController } from '../lib/editorControl.js';
import { lightsHeld } from '../lib/lightsHold.js';
import { captureCompPress, compReplayKey } from './compReplay.js';

// A composition can span many zones. Stream the same frames as the artwork
// instead of saving it or issuing a separate command for every layer.
// It draws nothing: the top bar says what the piece is doing (PieceStatus.jsx).
export function CompCardPreview({ frame, design, segments, compiled, cardLink, projectId, busy, permitted, blackout, holding, previewError, source, replayRef, replayScope, compAction, compEdit }) {
  const [wanted, setWanted] = useState(false);
  const [replay, setReplay] = useState(null);
  const [problem, setProblem] = useState('');
  const owner = useLiveStreamOwner();
  const reader = useMemo(() => compFrameReader(segments, compiled), [segments, compiled]);
  const outputs = cardLink.readiness?.outputs;
  const wiring = useMemo(() => wiringGuardFor('physical', outputs, compiled?.outputs), [outputs, compiled]);
  const cardId = cardLink.card?.id;
  const control = useEditorController(cardId);
  const leading = editorLeads(control);
  const replayKey = compReplayKey(cardLink, projectId, compiled?.outputs, replayScope);
  const press = !leading && replayKey && replay?.key === replayKey ? replay.press : undefined;
  const viewer = !leading && !press;
  const checking = useCheckingLights(cardId);
  const paused = useEditorPaused(cardId, projectId);
  const reason = !permitted || !cardId || !cardLink.host ? 'Check the connected card and open its project first.'
    : !reader || wiring.state === 'unknown' ? 'Waiting for the complete layout and wiring.'
    : wiring.blocks ? wiring.sentence : '';
  const power = useFollowPower(cardLink.readiness, projectId, !reason);
  const powerHold = blackout ? 'lights-off' : power;
  // The transport can keep acknowledging its last picture even after the
  // renderer stopped. Release the stream until the preview can run again.
  // A repeated tile spends one press. While its renderer waits for a
  // fresh frame, keep checking that grant without sending or asking again.
  const waitingForReplay = Boolean(press && previewError?.waiting);
  const held = Boolean(checking || control.busy || powerHold || reason || busy || (previewError && !waitingForReplay));
  const blocked = viewer || paused || held;
  const armed = wanted && !blocked && owner === 'patterns';
  const running = armed && !waitingForReplay;
  const live = useLiveFrameStream({
    editorFollow: true, bootId: cardLink.validatedBootId || cardLink.readiness?.bootId,
    running, host: running ? cardLink.host : '', cardId, projectId, screen: 'pattern', source, immediateStop: true,
    toolPress: press, testActive: armed, onTestLost: () => setWanted(false),
    getFrame: () => {
      const pixels = frame.current?.segments === segments ? reader?.(frame.current.pixels) : null;
      compAction?.current?.tag(pixels, segments, compEdit);
      return pixels;
    },
  });
  const failure = liveStreamProblem(live);
  useEffect(() => {
    if (failure || (previewError && !previewError.waiting)) compAction?.current?.finish('failed', 'unconfirmed');
    else if (blackout || control.state === 'other' || wiring.blocks) compAction?.current?.finish('blocked', 'not-ready');
  }, [failure, blackout, control.state, wiring.blocks, previewError, compAction, design]);
  const stopped = useFollowStopped(design, () => setWanted(false));
  useImperativeHandle(replayRef, () => event => {
    if (!replayKey || held || stopped || owner || wanted || lightsHeld() || live?.state === 'stopping') return;
    if (paused) {
      if (leading && event?.isTrusted && event.type === 'click'
        && currentPatternPress(cardLink, cardId, projectId)()
        && editorMaySend(cardId, projectId, 'pattern', control.generation)) {
        resumeSharedPreview(cardId, projectId, control.generation);
      }
      return;
    }
    const captured = captureCompPress(event, { link: cardLink, projectId, outputs: compiled.outputs, scope: replayScope, control });
    if (!captured) return;
    setProblem('');
    setReplay({ key: replayKey, press: captured });
    setWanted(true);
    claimLiveStream('patterns');
  });
  useEffect(() => {
    if (replay && (!wanted || !press)) setReplay(null);
  }, [replay, wanted, press]);
  useEffect(() => {
    if (paused) { setProblem(''); setWanted(false); return; }
    if (!wanted) return;
    if (failure) setProblem(failure);
    if (blocked || owner !== 'patterns' || failure) setWanted(false);
  }, [wanted, owner, blocked, failure, paused]);
  useEffect(() => {
    holding.current = running || live?.state === 'stopping';
    if (!wanted) releaseLiveStream('patterns');
  }, [wanted, running, live?.state, holding]);
  useEffect(() => () => {
    holding.current = false;
    releaseLiveStream('patterns');
  }, [holding]);

  // The piece follows this page by itself: no button (Adrian, 2026-12-26).
  const auto = leading && !wanted && !blocked && !problem && !owner && !stopped && live?.state !== 'stopping';
  useEffect(() => {
    if (!auto) return;
    claimLiveStream('patterns');
    setWanted(true);
  }, [auto]);
  const lights = lightsStateOf({ wanted: running, live });
  useFollowRetry(problem, () => setProblem(''), lights?.tone === 'live');
  // A passive draft's renderer can be late without a card waiting for it.
  const state = previewError?.waiting ? (viewer ? 'viewing' : 'preview-waiting') : previewError ? 'preview-stopped'
    : viewer ? 'viewing' : live?.otherWindow ? 'window' : followOf(lights, problem);
  usePublishFollow('patterns', !reason, checking ? 'light-test' : powerHold || (paused ? 'paused' : state), previewError?.waiting ? '' : previewError || problem);
  return null;
}
