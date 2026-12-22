import { useLayoutEffect, useMemo } from 'react';
import { isCardLinkUserDisconnected } from '../lib/cardLink.js';

// A callback captured before A → B → A must still belong to the first A.
export function useCurrentSession(person, client) {
  const scope = useMemo(() => ({ active: false }), [person, client]);
  useLayoutEffect(() => {
    scope.active = true;
    return () => { scope.active = false; };
  }, [scope]);
  return scope;
}

// Keep the last connected identity across a same-tab sign-in redirect. A
// background reconnect, new IP or fresh boot does not transfer a connection.
const KEY = 'lw_card_connection_account_v1';
let connection;
function remember(value) {
  connection = value;
  try {
    if (value) sessionStorage.setItem(KEY, JSON.stringify(value));
    else sessionStorage.removeItem(KEY);
  } catch { /* In memory until the page closes. */ }
}

export function mayRecordConnection(session, link) {
  if (isCardLinkUserDisconnected(link)) {
    remember(null);
    return false;
  }
  const person = session?.username || session?.email;
  const cardId = link?.card?.id || link?.readiness?.cardId;
  if (session?.status !== 'authenticated' || !person || !cardId
    || !['connected-direct', 'connected-bridge'].includes(link.state)
    || cardId !== link.readiness?.cardId || (link.expectedCard?.id && link.expectedCard.id !== cardId)) return false;
  if (connection === undefined) {
    try { connection = JSON.parse(sessionStorage.getItem(KEY)); } catch { connection = null; }
  }
  if (connection?.cardId !== cardId) remember({ person, cardId });
  return connection.person === person;
}
