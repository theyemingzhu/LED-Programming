import { normalizeCardHost, statusReadBefore } from './cardConnection.js';

// The open Patterns screen can hear an exact group command in this window.
// No selection, pairing or project changes hands. Closing or switching the
// editor retires any replies sent to the previous one.
let editor = null;

export function watchPlaceLooks({ cardId, bootId, host }, selection, apply) {
  const target = { cardId, bootId, host: normalizeCardHost(host), selection, apply, sequence: 0 };
  editor = target;
  return () => { if (editor === target) editor = null; };
}

export function preparePlaceLook(piece, patternId) {
  const target = editor;
  if (!target || !piece.exact || !piece.cardId || !piece.bootId || !patternId
    || target.cardId !== piece.cardId || target.bootId !== piece.bootId
    || !target.host || target.host !== normalizeCardHost(piece.host)) return null;
  const before = target.selection();
  if (before == null) return null;
  const sequence = ++target.sequence;
  return () => {
    if (target === editor && sequence === target.sequence && before === target.selection()) {
      target.apply(patternId);
    }
  };
}

// A poll started before the group reply can still be in flight. The exact
// status object already visible when the reply arrived is also older.
export function playingAfterPlaceLook(status, applied) {
  return applied && (applied.before === status || statusReadBefore(status, applied.confirmedAt))
    ? applied.patternId : String(status?.currentPatternId || '');
}
