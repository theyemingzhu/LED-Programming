import { normalizeCardHost } from './cardConnection.js';
import { cardControlBinding } from './cardController.js';
import { supportsExactCardWrites } from './cardExactWrites.js';
import { getCardLinkState } from './cardLink.js';
import { pushLivePreviewToCard, readBackLivePreview, startInstalledControl } from './cardLiveControl.js';
import { cardSwitchPending } from './cardSwitch.js';
import { isUncertainCardWriteFailure } from './cardTransientFailure.js';
import { getActiveCardTransportAuthority } from './cardTransport.js';
import { withInstalledLook } from './installedLook.js';

// The guide reads the card's installed looks, independent of the open starter.
// A routine status poll is fine. A different card, boot or project is not.
export function firstRunLookKey(link) {
  const binding = cardControlBinding(link);
  return binding && JSON.stringify([binding, link.host, link.transport, link.operationGeneration,
    supportsExactCardWrites(link.readiness), link.readiness.capabilities?.controllerLease]);
}

export async function playFirstRunLook({ link, host, optimistic, current }, {
  getLink = getCardLinkState, claim = startInstalledControl, handoff = withInstalledLook,
  push = pushLivePreviewToCard, readBack = readBackLivePreview,
} = {}) {
  const key = firstRunLookKey(link);
  const pattern = optimistic.view.patterns.find(item => item.id === optimistic.command.patch.patternId);
  const selected = () => Boolean(key && pattern && current() && !globalThis.document?.hidden && !cardSwitchPending()
    && normalizeCardHost(host) === normalizeCardHost(link.host) && firstRunLookKey(getLink()) === key);
  const stale = () => Object.assign(new Error('The selected card changed. Check the card again.'), { reason: 'superseded' });
  if (!selected()) throw stale();
  const proof = await claim(link);
  const check = () => {
    if (!selected()) throw stale();
    proof.check?.();
  };
  check();
  const piece = { host, cardId: link.card.id, bootId: link.readiness.bootId,
    projectId: link.readiness.projectId, exact: supportsExactCardWrites(link.readiness) };
  const authority = getActiveCardTransportAuthority(host);
  if (authority && (authority.cardId !== piece.cardId || authority.bootId !== piece.bootId)) throw stale();
  const look = { ...optimistic.view.look, blackout: optimistic.view.blackout, syncZones: true };
  const options = {
    host, expectedCardId: piece.cardId, expectedBootId: piece.bootId, transport: link.transport,
    preferBridge: link.transport === 'bridge', pinTransport: true, authority,
    previewStillCurrent: () => { check(); return true; },
    latestOnly: false, autoDiscover: false, revision: optimistic.command.id,
    exactCardPatternId: look.patternId, expectedControlPatch: optimistic.command.patch, installedControlPatch: true,
  };
  return handoff(piece, async () => {
    check();
    let response;
    try { response = await push(look, options); }
    catch (error) {
      if (error.status || error.requestSent === false || !isUncertainCardWriteFailure(error)) throw error;
      check();
      // A pinned HTTP transport already checks a lost network reply. Never
      // repeat the control command, even if readback cannot settle it.
      if (!authority || !['AbortError', 'TimeoutError', 'TypeError'].includes(error.cause?.name)) {
        response = await readBack(look, { ...options, timeoutMs: 1200 }).catch(() => null);
      }
      if (!response) throw Object.assign(new Error('The card did not confirm playback.'), { reason: 'installed-look-uncertain' });
    }
    check();
    proof.confirm(pattern);
    return response;
  });
}
