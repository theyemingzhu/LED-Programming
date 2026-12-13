// The answer to "is there anything new for this piece?", in one sentence.
// Pure: the Card Home control gathers the facts and asks here for the words.
// Contract: docs/artwork-refresh.md, section 1. Nothing here touches the network.

export const CHECK_OFFLINE_SENTENCE = 'Could not check. Try again when this device is online.';
export const CHECK_UP_TO_DATE_SENTENCE = 'This piece is up to date. Checked just now.';

const wholeVersion = value => (Number.isSafeInteger(value) && value >= 1 ? value : null);

// facts: { reached, newVersion, cardUpdate }
//   reached     the website answered both questions
//   newVersion  the version number waiting for this piece, or null
//   cardUpdate  a signed card update is ready for the connected card
export function checkResultSentence({ reached = false, newVersion = null, cardUpdate = false } = {}) {
  if (!reached) return CHECK_OFFLINE_SENTENCE;
  const version = wholeVersion(newVersion);
  if (version !== null && cardUpdate) return `Version ${version} and a card update are ready.`;
  if (version !== null) return `Version ${version} is ready.`;
  if (cardUpdate) return 'A card update is ready.';
  return CHECK_UP_TO_DATE_SENTENCE;
}

// Whether a classified firmware status means a card update is ready to start.
export function cardUpdateReady(firmwareStatus) {
  if (!firmwareStatus || firmwareStatus.actionable !== true) return false;
  return (firmwareStatus.state === 'update-available' || firmwareStatus.state === 'legacy')
    && Number.isSafeInteger(firmwareStatus.releaseBuildNumber) && firmwareStatus.releaseBuildNumber > 0;
}
