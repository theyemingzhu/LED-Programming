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

/** Where Studio looked and what it met there, so neither place is left unsaid. */
export function whereItLooked(find, cards, canUseUsb) {
  const wifiIds = new Set(cards.filter(card => !card.usb && !card.wifiPending).map(card => card.id));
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
