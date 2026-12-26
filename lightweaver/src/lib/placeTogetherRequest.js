// "Play them together" at the end of a piece setup: which place's All together
// panel the Artworks list opens next. Taken once, kept nowhere.
let wanted = '';
const listeners = new Set();
export function requestPlaceTogether(placeId) {
  wanted = placeId || '';
  for (const listener of [...listeners]) listener();
}
export function getPlaceTogetherRequest() { return wanted; }
export function clearPlaceTogetherRequest() { wanted = ''; }
export function subscribePlaceTogetherRequest(listener) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
