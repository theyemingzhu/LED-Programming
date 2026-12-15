// Who is asking for the lights, as the card is told. A card that advertises
// capabilities.studioStreamPriority takes an optional windowId and screen on a
// stream lease and reports the holder's as status.streamWindow / streamScreen.
// Nothing here is sent to a card without that capability.

const WINDOW_KEY = 'lw.studioWindowId';
let memoryId = '';

// One id per browser tab: sessionStorage survives a reload of the tab and is
// not shared with other tabs. 1..40 printable ASCII, the card's own limit.
export function studioWindowId() {
  try {
    const stored = globalThis.sessionStorage?.getItem(WINDOW_KEY);
    if (stored && /^[\x21-\x7e]{1,40}$/.test(stored)) return stored;
  } catch { /* storage may be blocked; the in-memory id still holds for this page */ }
  if (!memoryId) {
    let random = '';
    try { random = globalThis.crypto?.randomUUID?.().replace(/-/g, '').slice(0, 16) || ''; } catch { /* fall through */ }
    memoryId = `w${random || Math.random().toString(36).slice(2, 12)}`;
  }
  try { globalThis.sessionStorage?.setItem(WINDOW_KEY, memoryId); } catch { /* optional */ }
  return memoryId;
}

// The screen name from the URL hash (#screen=layout), or '' when none.
export function studioScreenName() {
  try {
    const hash = String(globalThis.location?.hash || '').replace(/^#/, '');
    const name = new URLSearchParams(hash).get('screen') || '';
    return /^[\x21-\x7e]{1,40}$/.test(name) ? name : '';
  } catch { return ''; }
}

export function hasStudioStreamPriority(capabilities) {
  return Number(capabilities?.studioStreamPriority) >= 1;
}

// The card names a window other than ours as holding the lights. An older card,
// an empty answer or our own id says nothing, so the caller keeps its own logic.
export function cardNamesOtherWindow(status, ownId = studioWindowId()) {
  if (!hasStudioStreamPriority(status?.capabilities)) return false;
  const holder = typeof status?.streamWindow === 'string' ? status.streamWindow : '';
  return holder !== '' && holder !== ownId;
}

// Fields to add to a lease request: only for a card with the capability.
export function leaseIdentityFields(supported) {
  if (!supported) return {};
  const screen = studioScreenName();
  return { windowId: studioWindowId(), ...(screen ? { screen } : {}) };
}
