import { useEffect, useSyncExternalStore } from 'react';
import { sendCardBridgeRequest } from '../lib/cardBridge.js';
import { getCardLinkState, isCardLinkConnected, subscribeCardLink } from '../lib/cardLink.js';
import { getActiveCardTransportAuthority } from '../lib/cardTransport.js';
import { cardHearsSound, cardLevelsSender, createSoundLevelsPump } from '../lib/cardSoundLevels.js';
import { currentSoundLevels, sampleSound } from '../lib/soundLevelStore.js';
import { soundSource } from '../lib/soundSourceControl.js';
import { claimCardSoundPump } from '../lib/soundPumpClaim.js';
import { cardPlaysMotion } from '../lib/soundReaction.js';

/**
 * Mount once in Layout. While a sound source (microphone or test sound) is on
 * and the connected card reports `soundLevels`, the raw levels go to the wall
 * the same way Listen on the Patterns screen sends them (30 Hz over the card
 * page, 10 Hz when Studio talks to the card directly). Closing Layout lets go
 * of the microphone.
 */
export default function useCardSoundPump() {
  const source = useSyncExternalStore(soundSource.subscribe, soundSource.getState, soundSource.getState);
  const cardLink = useSyncExternalStore(subscribeCardLink, getCardLinkState, getCardLinkState);
  const capabilities = cardLink?.readiness?.capabilities;
  const connected = isCardLinkConnected(cardLink);
  const hears = cardHearsSound(capabilities && typeof capabilities === 'object' ? capabilities : null);
  const guard = !cardPlaysMotion(capabilities);
  const transport = cardLink?.transport === 'bridge' ? 'bridge' : 'http';
  const host = cardLink?.host || '';
  const pumping = source.mode !== 'off' && connected && hears;

  useEffect(() => {
    if (!pumping) return undefined;
    const release = claimCardSoundPump(host);
    if (!release) return undefined;
    const send = cardLevelsSender({
      transport,
      host,
      sendBridge: sendCardBridgeRequest,
      request: (path, init) => {
        const authority = getActiveCardTransportAuthority(host);
        if (!authority) return Promise.reject(new Error('No direct card connection.'));
        return authority.request(path, init);
      },
    });
    const pump = createSoundLevelsPump({ transport, send, guard });
    pump.start();
    // The pump sends the newest levels on its own clock; this keeps them fresh.
    const feed = globalThis.setInterval(() => {
      sampleSound(globalThis.performance?.now?.() ?? Date.now());
      pump.push(currentSoundLevels());
    }, 30);
    return () => { globalThis.clearInterval(feed); pump.stop(); release(); };
  }, [pumping, transport, host, guard]);

  // Leaving Layout lets go of the microphone and rests the reaction.
  useEffect(() => () => soundSource.release(), []);
}
