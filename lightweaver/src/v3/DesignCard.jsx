// Opening a design connects to its card. The design remembers the card by its
// permanent id, so a new address does not matter. It runs only while no card is
// connected and this browser may already use the Wi-Fi: it never asks for
// permission, opens a window, or takes over from another card. Renders nothing.
import { useEffect, useRef } from 'react';
import { useProject } from '../state/ProjectContext.jsx';
import { useOptionalCloudLibrary } from '../state/CloudLibraryContext.jsx';
import { findCardQuietly, stopQuietCardSearch } from '../lib/cardFindById.js';
import { canPushDirectlyToCard } from '../lib/cardConnection.js';
import { getCardLinkState } from '../lib/cardLink.js';
import { cardForProject } from '../lib/cardMemory.js';
import { localNetworkAnswer } from '../lib/localNetworkPermission.js';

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
    // Reserve the quiet search now, so a manual choice can cancel the timer
    // as well as a Wi-Fi request that has already started.
    void findCardQuietly(cardId, {
      headStartMs: HEAD_START_MS,
      maySearch: async () => canPushDirectlyToCard() || await localNetworkAnswer() === 'granted',
      getAccountCards: () => cardsRef.current,
      findOptions: { timeoutMs: 45_000 },
    }).catch(() => null);
    return stopQuietCardSearch;
  // One search for each design that is opened.
  }, [key]);
  return null;
}
