import { useLayoutEffect, useMemo } from 'react';
import { getCardLinkState, isCardLinkUserDisconnected, subscribeCardLink } from '../lib/cardLink.js';
import { CARD_IDENTITY_STORAGE_KEY, readPersistedCardIdentity } from '../lib/cardIdentity.js';

// A callback captured before A → B → A must still belong to the first A.
export function useCurrentSession(person, client) {
  const scope = useMemo(() => ({ active: false }), [person, client]);
  useLayoutEffect(() => {
    scope.active = true;
    return () => { scope.active = false; };
  }, [scope]);
  return scope;
}

// Pairing survives tabs and browser restarts. Attribute by the full card
// identity, never by a host, boot or the last card seen in this tab.
const ACCOUNT_PREFIX = 'lw_card_connection_account_v2:';
const PREVIOUS_TAB_KEY = 'lw_card_connection_account_v1';

function connectedId(link) {
  const id = link?.card?.id || link?.readiness?.cardId;
  return /^lw-[a-f\d]{12}$/.test(id || '') && id === link.readiness?.cardId
    && (!link.expectedCard?.id || id === link.expectedCard.id)
    && ['connected-direct', 'connected-bridge'].includes(link.state) ? id : '';
}

// Observe the local picker transition synchronously. It and the successful
// direct connection are normally batched into a single React render.
export function useCardConnectionChoice(person) {
  useLayoutEffect(() => {
    if (!person) return undefined;
    let previous = getCardLinkState();
    let resume = null;
    let knownPicker = readPersistedCardIdentity()?.pickerSelectionId;
    let choice = null;
    function otherTabChanged({ key }) {
      if (key !== CARD_IDENTITY_STORAGE_KEY && key !== null) return;
      knownPicker = readPersistedCardIdentity()?.pickerSelectionId;
      resume = null;
      choice = null;
    }
    window.addEventListener('storage', otherTabChanged);
    const unsubscribe = subscribeCardLink(link => {
      const before = previous;
      previous = link;
      // Only the visible reconnect path lifts an explicit Disconnect hold.
      if (isCardLinkUserDisconnected(before)) {
        const id = before.expectedCard?.id || link.expectedCard?.id || readPersistedCardIdentity()?.id;
        try { resume = { id, owner: localStorage.getItem(ACCOUNT_PREFIX + id) }; } catch { resume = null; }
      } else if (link.state === 'disconnected') resume = null;
      const selection = link.expectedCard?.pickerSelectionId;
      const picked = choice;
      choice = null;
      if (link.state === 'connecting' && link.transport === 'direct' && link.expectedCard?.exactWritesRequired
        && selection && selection !== knownPicker && selection !== before.expectedCard?.pickerSelectionId) {
        resume = null;
        knownPicker = selection;
        choice = link.expectedCard;
        // selectPickerCard activates immediately. A later reconnect is not
        // confirmation that this choice succeeded.
        queueMicrotask(() => { choice = null; });
      }
      const id = connectedId(link);
      if (!id) return;
      const paired = picked && readPersistedCardIdentity();
      const selected = picked && picked.id === id && picked.pickerSelectionId === selection
        && paired?.id === id && paired.pickerSelectionId === selection;
      try {
        // Another tab can finish its own choice while this one is waiting.
        const key = ACCOUNT_PREFIX + id;
        if (selected || (resume?.id === id && localStorage.getItem(key) === resume.owner)) {
          localStorage.setItem(key, person);
        }
      } catch { /* Keep automatic reporting paused. */ }
      resume = null;
    });
    return () => {
      window.removeEventListener('storage', otherTabChanged);
      unsubscribe();
    };
  }, [person]);
}

export function mayRecordConnection(session, link) {
  const person = session?.username || session?.email;
  const cardId = connectedId(link);
  if (session?.status !== 'authenticated' || !person || !cardId) return false;
  const key = ACCOUNT_PREFIX + cardId;
  try {
    const owner = localStorage.getItem(key);
    if (owner) return owner === person;
    let previous;
    try { previous = JSON.parse(sessionStorage.getItem(PREVIOUS_TAB_KEY)); } catch { /* No prior tab record. */ }
    const first = (previous?.cardId === cardId && previous.person) || person;
    localStorage.setItem(key, first);
    return first === person;
  } catch { return false; }
}
