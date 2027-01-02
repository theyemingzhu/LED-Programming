import { USB_NO_REPLY } from './usbCards.js';
import { cardDisplayName } from './cardDisplayName.js';

export const NO_ANSWER = 'No card answered. Check that the piece has power and that this device is on the same Wi-Fi, then look again.';
export const NO_OTHER = 'No other card answered. Check that the other piece has power and is on this Wi-Fi.';

export function cardSearchMessage(message, rows, { usbBusy, cableState, usbNote, cableIds }) {
  const noReply = message === NO_ANSWER || message === NO_OTHER;
  // The USB chooser or a direct address check can answer after a Wi-Fi sweep.
  return noReply && (rows.length || usbBusy || cableState || usbNote || cableIds.length) ? '' : message;
}

/** One row per hardware ID. An unfinished handoff takes priority on either route. */
export function mergeFoundCard(list, row, previous = []) {
  const known = list.find(card => card.id === row.id);
  if (known?.wifiPending && !row.wifiPending && !row.joined) return list;
  // A Wi-Fi reply in this search wins in either order. An older row kept
  // across searches is not evidence that this USB card is still reachable.
  if (known && !known.usb && row.usb && !previous.includes(known) && (!row.wifiPending || known.wifiPending)) return list;
  if (known) return list.map(card => card === known ? row : card);
  // Keep the old order, never the old answers. Newly found cards follow
  // the returning cards in the order they answered this search.
  const order = new Map(previous.map((card, index) => [card.id, index]));
  if (!order.has(row.id)) return [...list, row];
  const at = list.findIndex(card => (order.get(card.id) ?? previous.length) > order.get(row.id));
  return at < 0 ? [...list, row] : [...list.slice(0, at), row, ...list.slice(at)];
}

/** A live card is deliberately absent from the rows shown below it. */
export function missingSearchTarget(find, cards) {
  return !find.listing && !find.cut && find.targetId !== find.liveId && !cards.some(card => card.id === find.targetId)
    ? find.targetPiece?.name || '' : '';
}

/** A cable-reported station address is a hint. Either search can still reach it. */
export function wifiScanPending(find, card) {
  return Boolean(card.usb?.onWifi && !card.wifiPending && (find.busy || find.checkingUsbWifi));
}

// A tab check started before the cable answered cannot settle that check.
// A fresh verified station is a discovery result only. Opening or replacing
// the project still checks the selected card and its installed version.
export function laterStation(card, poll) {
  const station = poll?.station;
  const hello = card.usb?.hello;
  if (!card.usb?.onWifi || card.wifiPending || !station?.host || !station.exactWrites
    || station.incompatible || station.wifiPending || !(poll.checkedAt > card.checkedAt)
    || !poll.bootId || poll.bootId !== hello?.bootId || station.id !== card.id
    || Boolean(station.noProject) !== Boolean(card.noProject) || station.projectId !== card.projectId) return null;
  if (card.projectId && ((hello.projectRevision != null && station.projectRevision !== hello.projectRevision)
    || (hello.projectFingerprint && station.projectFingerprint !== hello.projectFingerprint))) return null;
  // The picker checks this boot again at selection, even before the next poll.
  return { ...station, bootId: poll.bootId };
}

export function replacementTarget(card) {
  if (card.noProject) return { projectId: '', bootId: card.bootId };
  return card.projectId ? card : undefined;
}

// A newer background read may invalidate a choice. It must never silently
// redirect a replacement to the installation it just discovered.
export function searchRowStatus(card, poll) {
  if (card.usb || card.wifiPending || card.incompatible || !(poll?.checkedAt > Date.parse(card.lastSeenAt))) return card;
  if (poll.missed) return { ...card, missed: true };
  const fresh = poll.station;
  if (!fresh?.exactWrites || fresh.wifiPending || fresh.incompatible || fresh.id !== card.id
    || (card.bootId && card.bootId !== poll.bootId)
    || Boolean(fresh.noProject) !== Boolean(card.noProject) || fresh.projectId !== card.projectId
    || fresh.projectRevision !== card.projectRevision || fresh.projectFingerprint !== card.projectFingerprint) {
    return { ...card, changed: true };
  }
  return card;
}

/** Where Studio looked and what it met there, so neither place is left unsaid. */
export function whereItLooked(find, cards, canUseUsb) {
  const wifiIds = new Set(cards.filter(card => !card.usb && !card.wifiPending && !card.missed).map(card => card.id));
  if (find.liveId) wifiIds.add(find.liveId);
  const onWifi = wifiIds.size;
  const onUsb = find.cableIds.length;
  const overlap = find.cableIds.filter(id => wifiIds.has(id)).length;
  const count = number => `${number} ${number === 1 ? 'card' : 'cards'}`;
  // After connecting, this panel clears its search results. The active
  // connection alone says nothing about how many other cards are online.
  const activeOnly = find.liveId && onWifi === 1 && !find.busy && !find.listing && !find.ended;
  const wifi = activeOnly ? 'This card is connected on Wi-Fi'
    : onWifi ? `${count(onWifi)} on Wi-Fi` : find.busy || find.checkingUsbWifi ? 'Looking on Wi-Fi' : find.cut ? 'Wi-Fi search stopped' : 'No card found on Wi-Fi';
  if (activeOnly && !onUsb && !find.cableState && find.inspectedUsbId === find.liveId) {
    return `${wifi}. USB checked earlier.`;
  }
  if (!canUseUsb) return `${wifi}.`;
  if (find.cableState === 'choosing') return `${wifi}. Choose the USB port in your browser, then press Connect.`;
  if (find.cableState === 'silent') return `${wifi}. ${USB_NO_REPLY}`;
  if (activeOnly && !onUsb && !find.cableState && find.setupUsbId === find.liveId) {
    return `${wifi}. USB checked during setup.`;
  }
  if (activeOnly && !onUsb && !find.cableState) return `${wifi}. No USB check for this connection.`;
  if (overlap && onUsb === 1) {
    const [id] = find.cableIds;
    const name = onWifi === 1 ? 'The same card' : cardDisplayName(id, undefined, { cardName: cards.find(card => card.id === id)?.cardName });
    return `${wifi}. ${name} also answered on the USB cable.`;
  }
  const usb = onUsb ? `${count(onUsb)} on a USB cable${overlap ? `, including ${overlap} on Wi-Fi` : ''}`
    : { reading: 'Reading the USB cable', unopened: 'USB cable check incomplete', changed: 'Check the USB cable again' }[find.cableState] || 'USB cable not checked yet';
  return `${wifi}. ${usb}.`;
}
