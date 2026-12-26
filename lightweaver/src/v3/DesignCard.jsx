// Opening a design connects to its card. The design remembers the card by its
// permanent id, so a new address does not matter. It runs only while no card is
// connected and this browser may already use the Wi-Fi: it never asks for
// permission, opens a window, or takes over from another card. Renders nothing.
import { useEffect, useRef } from 'react';
import { useProject } from '../state/ProjectContext.jsx';
import { useOptionalCloudLibrary } from '../state/CloudLibraryContext.jsx';
import { findCardQuietly, stopQuietCardSearch } from '../lib/cardFindById.js';
import { canPushDirectlyToCard } from '../lib/cardConnection.js';
import { getCardLinkState, isCardLinkConnected, isCardLinkUserDisconnected } from '../lib/cardLink.js';
import { cardForProject } from '../lib/cardMemory.js';
import { localNetworkAnswer } from '../lib/localNetworkPermission.js';
import { getActiveUsbInspection } from '../lib/usbInspection.js';
import { readCardCommissioning } from '../lib/cardCommissioningFlow.js';

// The ordinary reconnect to the last address gets this long first.
const HEAD_START_MS = 5_000;

export function DesignCard({ active }) {
  const { serializeProject } = useProject();
  const cloud = useOptionalCloudLibrary();
  const project = serializeProject();
  const cards = cloud?.cards || [];
  const cardId = active ? cardForProject(project, {
    cloudProjects: cloud?.activeProjects || [], artworks: cloud?.artworks || [], accountCards: cards,
    remoteId: cloud?.activeRemoteProject?.id || '', prefer: getCardLinkState().expectedCard?.id || '',
  }) : '';
  const cardsRef = useRef(cards);
  cardsRef.current = cards;
  const key = cardId ? `${project.id}:${cardId}` : '';
  useEffect(() => {
    if (!key) return undefined;
    const free = () => {
      const link = getCardLinkState();
      return !isCardLinkConnected(link) && !isCardLinkUserDisconnected(link) && link.state !== 'connecting'
        && !link.handoffCorrelation && !getActiveUsbInspection() && !readCardCommissioning();
    };
    let done = false;
    const timer = setTimeout(async () => {
      if (!free()) return;
      if (!canPushDirectlyToCard() && await localNetworkAnswer() !== 'granted') return;
      if (done || !free()) return;
      await findCardQuietly(cardId, { link: getCardLinkState(), accountCards: cardsRef.current, findOptions: { timeoutMs: 45_000 } })
        .catch(() => null);
    }, HEAD_START_MS);
    return () => { done = true; clearTimeout(timer); stopQuietCardSearch(); };
  // One search for each design that is opened.
  }, [key]);
  return null;
}
