import React, { useEffect, useMemo, useState } from 'react';
import { claimLiveStream, releaseLiveStream, useLiveFrameStream, useLiveStreamOwner } from '../components/layout/hooks/useLiveFrameStream.js';
import { compFrameReader } from '../lib/layoutLiveFrame.js';
import { wiringGuardFor } from '../lib/cardWiringMatch.js';
import { liveStreamProblem, lightsStateOf } from '../lib/lightsStateLine.js';
import { onLightsLetGo } from '../lib/lightsHold.js';

// A composition can span many zones. Stream the same frames as the artwork
// instead of saving it or issuing a separate command for every layer.
export function CompCardPreview({ frame, segments, compiled, cardLink, projectId, busy, permitted, blackout, holding }) {
  const [wanted, setWanted] = useState(false);
  const [problem, setProblem] = useState('');
  const owner = useLiveStreamOwner();
  const reader = useMemo(() => compFrameReader(segments, compiled), [segments, compiled]);
  const outputs = cardLink.readiness?.outputs;
  const wiring = useMemo(() => wiringGuardFor('physical', outputs, compiled?.outputs), [outputs, compiled]);
  const cardId = cardLink.card?.id;
  const reason = blackout ? 'The lights are off. Recover lights first.'
    : !permitted || !cardId || !cardLink.host ? 'Check the connected card and open its project first.'
    : !reader || wiring.state === 'unknown' ? 'Waiting for the complete layout and wiring.'
    : wiring.blocks ? wiring.sentence : '';
  const running = wanted && !reason && !busy && owner === 'patterns';
  const live = useLiveFrameStream({
    running, host: running ? cardLink.host : '', cardId, projectId, screen: 'pattern', immediateStop: true,
    getFrame: () => frame.current?.segments === segments ? reader?.(frame.current.pixels) : null,
  });
  const failure = liveStreamProblem(live);
  useEffect(() => onLightsLetGo(() => setWanted(false)), []);
  useEffect(() => {
    if (!wanted) return;
    if (failure) setProblem(failure);
    if (reason || busy || owner !== 'patterns' || failure || live?.otherWindow) {
      if (live?.otherWindow) setProblem('Another window has the lights.');
      setWanted(false);
    }
  }, [wanted, owner, reason, busy, failure, live?.otherWindow]);
  useEffect(() => {
    holding.current = running || live?.state === 'stopping';
    if (!wanted) releaseLiveStream('patterns');
  }, [wanted, running, live?.state, holding]);
  useEffect(() => () => {
    holding.current = false;
    releaseLiveStream('patterns');
  }, [holding]);

  const toggle = () => {
    setProblem('');
    if (!wanted) claimLiveStream('patterns');
    setWanted(!wanted);
  };
  const following = running && live?.state === 'live' && live.delivered;
  const waiting = live?.state === 'stopping';
  const status = lightsStateOf({ wanted, live });
  const message = problem || (status?.tone === 'reconnecting' ? status.text : '');
  return (
    <div className="pm-live-preview">
      <button type="button" className="btn" data-testid="comp-preview-card" aria-pressed={running}
        data-delivered={following ? 'true' : 'false'} aria-label={wanted ? 'Stop preview' : undefined}
        disabled={!wanted && (Boolean(reason) || waiting || busy)}
        title={reason || (wanted ? 'Stop the preview and resume the saved look' : 'Show this composition on the lights without saving it')}
        onClick={toggle}>
        <span aria-hidden="true" />
        {wanted ? (following || status?.tone === 'reconnecting' ? 'Stop preview' : 'Starting…')
          : waiting ? 'Stopping…' : problem ? 'Retry preview' : 'Preview on card'}
      </button>
      {message && <span role="status">{message}</span>}
    </div>
  );
}
