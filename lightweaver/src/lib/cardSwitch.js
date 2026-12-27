// The link moves before the new project opens. During that gap neither the
// previous screen nor a pending callback owns the new card's controls.
let opening = null;
const listeners = new Set();

export const currentCardSwitch = () => opening;
// replaceProject updates its marker before React commits the new document.
// A link subscriber can render in between, even after the lock was released.
export const cardSwitchPending = (rendered, current) => Boolean(opening)
  || (Number.isSafeInteger(rendered?.generation) && Number.isSafeInteger(current?.generation)
    && rendered.generation !== current.generation);
export const subscribeCardSwitch = listener => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function beginCardSwitch(cardId, label) {
  if (opening || !cardId) return null;
  const mine = { cardId, label };
  opening = mine;
  listeners.forEach(listener => listener());
  return () => {
    if (opening !== mine) return;
    opening = null;
    listeners.forEach(listener => listener());
  };
}
