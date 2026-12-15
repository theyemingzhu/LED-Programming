// The small part of loading a version that the player needs on first load: the
// capability gate and its sentences. The rest (clientProjectLoad.js) is large,
// because it reuses Studio's card deployment code, so the player fetches it only
// when a person presses "Update my piece".

export const CLIENT_PROJECT_LOAD = 'clientProjectLoad';

export const NEEDS_CARD_UPDATE_SENTENCE = 'A new version is ready. This piece needs a card update first. The maker can do that from Studio.';
export const ASK_THE_MAKER = 'The maker can load this version from Studio.';

// The card says it takes a project from the player. Any other card is never written to.
export function cardCanLoadProject(status) {
  const value = status?.capabilities?.[CLIENT_PROJECT_LOAD];
  const version = typeof value === 'number' ? value : Number(value?.version);
  return Number.isFinite(version) && version >= 1;
}
