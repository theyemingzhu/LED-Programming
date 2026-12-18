import React, { useEffect, useRef, useSyncExternalStore } from 'react';
import { useProject } from '../state/ProjectContext.jsx';
import { SOUND_REACTIONS_UPDATE_MESSAGE, cardPlaysReactions } from '../lib/soundReaction.js';
import { SILENT_BANDS } from '../lib/liveAudioBands.js';
import { soundSource } from '../lib/soundSourceControl.js';
import { lightInput } from '../lib/lightInputs.js';
import { claimCardSoundPump } from '../lib/soundPumpClaim.js';
import { sendCardBridgeRequest } from '../lib/cardBridge.js';
import { getActiveCardTransportAuthority } from '../lib/cardTransport.js';
import {
  SOUND_LEVELS_UPDATE_MESSAGE,
  cardHearsSound,
  cardLevelsSender,
  createSoundLevelsPump,
} from '../lib/cardSoundLevels.js';

const connectedCapabilities = cardLink => {
  const capabilities = cardLink?.readiness?.capabilities;
  return capabilities && typeof capabilities === 'object' ? capabilities : null;
};

/** True when a card is connected, reported what it can do, and cannot do `name` (at `level` or more). */
export function cardLacksCapability(name, connected, cardLink, level = 1) {
  if (!name || !connected || !cardLink?.readiness) return false;
  return !(Number(connectedCapabilities(cardLink)?.[name]) >= (Number(level) || 1));
}

const MIC = (
  <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>
);

const sameBands = (a, b) => a.bass === b.bass && a.mid === b.mid && a.hi === b.hi && a.energy === b.energy;

/**
 * "Listen" in the Patterns header, shown when the open pattern answers to sound,
 * or the open comp has a swatch that reacts (`compReacts`). It drives the same
 * microphone as the Layout Sound row (soundSourceControl), so there is only ever
 * one. The microphone feeds the preview (ProjectContext audioBands, for the
 * shape patterns, and the shared sound store, for reacting comps) and, when a
 * card that reports `soundLevels` is connected, the same levels go to the wall:
 * 30 Hz over the card page, 10 Hz when Studio talks to the card directly.
 */
export default function ListenToggle({ pattern, compReacts = false, connected, cardLink, cardHost }) {
  const { audioBands, setAudioBands } = useProject() || {};
  const source = useSyncExternalStore(soundSource.subscribe, soundSource.getState, soundSource.getState);
  // Any input counts (the Layout Sound row's "Listens to" menu may have picked
  // a file, the camera, a headband or Drift); a silent test sound does not.
  const input = lightInput(source.mode);
  const listening = Boolean(input);
  const error = source.error || '';
  const live = { listening, error };
  const pumpRef = useRef(null);
  const setBandsRef = useRef(setAudioBands);
  setBandsRef.current = setAudioBands;
  const lastBandsRef = useRef(SILENT_BANDS);
  const listens = Boolean(pattern?.listens) || Boolean(compReacts);
  const hears = cardHearsSound(connectedCapabilities(cardLink));
  const transport = cardLink?.transport === 'bridge' ? 'bridge' : 'http';
  const pumping = live.listening && listens && connected && hears;

  // The microphone's readings reach the preview as audioBands. 30 Hz of
  // identical values would re-render every consumer for nothing, so only a
  // change is published. Leaving the screen lets go of the microphone.
  useEffect(() => {
    const publish = bands => {
      if (sameBands(lastBandsRef.current, bands)) return;
      lastBandsRef.current = bands;
      setBandsRef.current?.(bands);
    };
    const unsubscribe = soundSource.subscribeBands(publish);
    return () => {
      unsubscribe();
      soundSource.stopMic();
      publish({ ...SILENT_BANDS });
    };
  }, []);

  // Moving to a pattern that does not listen turns the microphone off.
  useEffect(() => {
    if (!listens && listening) soundSource.stopMic();
  }, [listens, listening]);

  useEffect(() => {
    if (!pumping) return undefined;
    const release = claimCardSoundPump(cardHost);
    if (!release) return undefined;
    const send = cardLevelsSender({
      transport,
      host: cardHost,
      sendBridge: sendCardBridgeRequest,
      request: (path, init) => {
        const authority = getActiveCardTransportAuthority(cardHost);
        if (!authority) return Promise.reject(new Error('No direct card connection.'));
        return authority.request(path, init);
      },
    });
    const pump = createSoundLevelsPump({ transport, send });
    pumpRef.current = pump;
    pump.start();
    return () => { pump.stop(); pumpRef.current = null; release(); };
  }, [pumping, transport, cardHost]);

  useEffect(() => { pumpRef.current?.push(audioBands); }, [audioBands]);

  if (!listens) return null;
  const needsUpdate = live.listening && connected && cardLink?.readiness && !hears;
  // A comp's reactions need a card that plays them, which is a separate thing from hearing levels.
  const needsReactions = compReacts && live.listening && connected && cardLink?.readiness && !cardPlaysReactions(connectedCapabilities(cardLink));
  // A card with its own microphone hears the room with no tab open. Listen
  // here still takes over while it runs.
  const cardListens = connected && cardLink?.readiness?.cardMic === 'listening';
  return (
    <>
      <button
        type="button"
        className="btn pm-listen"
        aria-pressed={live.listening}
        title={live.error || (input && input.id !== 'mic' ? `Following ${input.name}. Press to stop.` : 'Let this hear the room through this computer\'s microphone')}
        data-testid="pattern-listen"
        onClick={() => { if (listening && input.id !== 'mic') soundSource.stop(); else void soundSource.toggleMic(); }}
      >{MIC}{input && input.id !== 'mic' ? input.name : 'Listen'}</button>
      {live.error && <span className="pm-listen-note" role="status">{live.error}</span>}
      {!live.error && !live.listening && cardListens && <span className="pm-listen-note" role="status" data-testid="pattern-listen-card-mic">The card is listening through its own microphone.</span>}
      {!live.error && !needsUpdate && needsReactions && <span className="pm-listen-note" role="status" data-testid="pattern-listen-reactions-update">{SOUND_REACTIONS_UPDATE_MESSAGE}</span>}
      {!live.error && needsUpdate && <span className="pm-listen-note" role="status" data-testid="pattern-listen-update">{SOUND_LEVELS_UPDATE_MESSAGE}</span>}
    </>
  );
}
