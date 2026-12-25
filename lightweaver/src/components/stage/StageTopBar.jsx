import { useEffect, useState, useSyncExternalStore } from 'react';
import { STAGE_SOURCES } from '../../lib/stageSources.js';
import { getCardLinkState, subscribeCardLink } from '../../lib/cardLink.js';
import { isCardTransportConnected } from '../../lib/cardConnectionFlow.js';
import { cardDisplayName } from '../../lib/cardDisplayName.js';
import { useLiveStreamOwner } from '../layout/hooks/useLiveFrameStream.js';
import { paintElapsedMs } from '../layout/canvas/paintLiveStore.js';
import { StageIcon } from './stageIcons.jsx';

const clock = ms => {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

const SOURCE_TITLES = {
  hands: 'Hands: draw light with your fingers (always on)',
  music: 'Music: let the piece answer music',
  voice: 'Voice: play the piece with your voice',
  room: 'Room: let the sound of the room move the light',
  breath: 'Breath: the light breathes',
};

// The card's name and whether it is following the screen, as the app's top bar says it.
function CardState() {
  const link = useSyncExternalStore(subscribeCardLink, getCardLinkState, getCardLinkState);
  const owner = useLiveStreamOwner();
  if (!isCardTransportConnected(link)) return null;
  const id = link.card?.id || link.card?.cardId || '';
  const name = cardDisplayName(id, undefined, { cardName: link.card?.cardName || '' }) || 'Card';
  const live = Boolean(owner);
  return (
    <span className="stg-card" data-testid="stage-card" data-live={live || undefined} title={`${name} · ${live ? 'Live: following the screen' : 'Playing its own looks'}`}>
      <span className="stg-card-name">{name}</span>
      <i className="stg-card-dot" aria-hidden="true"/>
      <span>{live ? 'Live' : 'Not live'}</span>
    </span>
  );
}

export function StageTopBar({ projectName, sources, onSource, recording, canRecord, onRecord, onDone, meters = null }) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (!recording) { setElapsed(0); return undefined; }
    const id = window.setInterval(() => setElapsed(paintElapsedMs()), 200);
    return () => window.clearInterval(id);
  }, [recording]);
  return (
    <header className="stg stg-bar" data-testid="stage">
      <strong className="stg-title">Stage</strong>
      <span className="stg-project" title={projectName}>{projectName}</span>
      <span className="stg-sources" role="group" aria-label="Sources">
        {STAGE_SOURCES.map(source => (
          <button key={source.id} type="button" className="stg-btn stg-chip" data-testid={`stage-source-${source.id}`}
                  aria-pressed={sources.on[source.id]} data-open={sources.panel === source.id || undefined}
                  aria-label={source.name} title={SOURCE_TITLES[source.id]} onClick={() => onSource(source.id)}>
            <StageIcon name={source.id}/><span className="stg-word">{source.name}</span>
            {sources.on[source.id] && meters?.[source.id] && <span className="stg-bars" ref={meters[source.id]} aria-hidden="true"><i/><i/><i/></span>}
          </button>
        ))}
      </span>
      <span className="stg-grow"/>
      <CardState/>
      <button type="button" className="stg-btn stg-record" data-testid="stage-record" aria-pressed={recording} disabled={!canRecord}
              title={recording ? 'Stop and keep this take' : 'Record a take of what you play'} onClick={onRecord}>
        <i className="stg-rec-dot" aria-hidden="true"/>
        <span className="stg-word">{recording ? 'Stop' : 'Record'}</span>
        <span className="stg-time">{clock(elapsed)}</span>
      </button>
      <button type="button" className="stg-btn stg-done" data-testid="stage-done" aria-label="Done" title="Leave Stage and go back to Layout" onClick={onDone}>Done</button>
    </header>
  );
}
