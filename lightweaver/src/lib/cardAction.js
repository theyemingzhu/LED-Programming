export const PHYSICAL_PREVIEW_FAILURE_MESSAGE = 'Studio changed, but the card did not verify that it applied the preview command. Reconnect and retry.';
export const WARM_FADE_UPDATE_MESSAGE = 'Update this card to play Warm Fade.';

const CARD_ACTION_FAILURES = Object.freeze({
  'section-layout-mismatch': Object.freeze({
    message: 'The card holds different sections than this draft. The lights were not changed.',
    actionId: 'install-sections',
    actionLabel: 'Compare and save',
  }),
  'identity-missing': Object.freeze({
    message: 'This card is running old software and cannot report which preview command it applied. Update the card, then retry.',
    actionId: 'update-card',
    actionLabel: 'Update card',
  }),
  'firmware-too-old': Object.freeze({
    message: 'This card is running old software and cannot report which preview command it applied. Update the card, then retry.',
    actionId: 'update-card',
    actionLabel: 'Update card',
  }),
  'warm-fade-unsupported': Object.freeze({
    message: WARM_FADE_UPDATE_MESSAGE,
    actionId: 'update-card',
    actionLabel: 'Update card',
  }),
  'wrong-card': Object.freeze({
    message: 'Studio reached a different Lightweaver card. Reconnect the expected card, or explicitly choose this card.',
    actionId: 'reconnect-card',
    actionLabel: 'Reconnect card',
  }),
  'bridge-missing': Object.freeze({
    message: 'The local card page is not open. Reopen it, then retry the preview command.',
    actionId: 'open-card-page',
    actionLabel: 'Open card page',
  }),
  timeout: Object.freeze({
    message: 'The card did not answer in time. Reconnect if needed, then retry the preview command.',
    actionId: 'retry',
    actionLabel: 'Retry',
  }),
  // A reboot is not silence. Recover lights restarts the card on purpose, and a
  // firmware update and a power cycle do the same — each gives the card a new
  // boot identity, which is the exact fact the transport authority pins. Until
  // this had a name the refusal fell through to the timeout copy and told the
  // owner their healthy, reachable card had not answered.
  'card-restarted': Object.freeze({
    message: 'The card restarted. Studio is reconnecting to it. Try the command again.',
    actionId: 'retry',
    actionLabel: 'Try again',
  }),
  'card-rejected': Object.freeze({
    message: 'The card rejected the preview command. Open the card page to inspect the reported problem before retrying.',
    actionId: 'open-card-page',
    actionLabel: 'Open card page',
  }),
  'preview-read-unavailable': Object.freeze({
    message: 'Studio could not verify playback. The command was not repeated.',
    actionId: 'retry',
    actionLabel: 'Try again',
  }),
  'runtime-state-unconfirmed': Object.freeze({
    message: 'The preview reached the card, but its runtime did not report which pattern or revision it applied. Recover the lights, then verify them in person.',
    actionId: 'recover-lights',
    actionLabel: 'Recover lights',
  }),
  'not-ready': Object.freeze({
    message: 'The card is starting up and is not taking light commands yet. This usually clears itself in a few seconds. Try again.',
    actionId: 'retry',
    actionLabel: 'Try again',
  }),
  refused: Object.freeze({
    message: 'The card would not take that command. Open the card page to see what it reported.',
    actionId: 'open-card-page',
    actionLabel: 'Open card page',
  }),
  conflict: Object.freeze({
    message: 'The card was busy with another change. Try again.',
    actionId: 'retry',
    actionLabel: 'Try again',
  }),
  // Never actionless. An unrecognised failure is still a failure the owner can
  // retry, and a message with no control is where the journey stops — it was
  // the single commonest dead end in the product, because every HTTP refusal
  // landed here.
  unknown: Object.freeze({
    message: 'The preview command could not be verified. Check the card connection and try again.',
    actionId: 'retry',
    actionLabel: 'Try again',
  }),
});

/** What the card's own status code means, when nothing more specific is known. */
const CARD_ACTION_FAILURE_STATUS = Object.freeze({
  423: 'not-ready',
  422: 'refused',
  409: 'conflict',
  403: 'refused',
  400: 'refused',
});

const CARD_ACTION_FAILURE_ALIASES = Object.freeze({
  'bridge-timeout': 'timeout',
  'card-page-closed': 'timeout',
  offline: 'timeout',
  'no-answer': 'timeout',
  'preview-unconfirmed': 'card-rejected',
  'physical-output-unconfirmed': 'runtime-state-unconfirmed',
});

export function classifyCardActionFailure(error) {
  const named = [error?.reason, error?.code].reduce((recognized, value) => {
    if (recognized || typeof value !== 'string') return recognized;
    const canonical = CARD_ACTION_FAILURE_ALIASES[value] || value;
    return canonical !== 'unknown' && Object.hasOwn(CARD_ACTION_FAILURES, canonical) ? canonical : '';
  }, '');
  // A named reason wins; the status is the fallback that stops a refusal the
  // card explained perfectly well from arriving as "unknown".
  const code = named || CARD_ACTION_FAILURE_STATUS[Number(error?.status)] || 'unknown';
  return { code, ...CARD_ACTION_FAILURES[code] };
}

export function createCardActionState({ confirmedRevision = null } = {}) {
  return {
    status: 'idle',
    pendingRevision: null,
    confirmedRevision,
    error: '',
    conflictsDisabled: false,
  };
}

export function cardActionReducer(state, action) {
  switch (action.type) {
    case 'start':
      return { ...state, status: 'pending', pendingRevision: action.revision, error: '', conflictsDisabled: true };
    case 'confirm':
      if (action.revision !== undefined && action.revision !== state.pendingRevision) return state;
      return { ...state, status: 'confirmed', confirmedRevision: state.pendingRevision, pendingRevision: null, error: '', conflictsDisabled: false };
    case 'fail':
      if (action.revision !== undefined && action.revision !== state.pendingRevision) return state;
      return { ...state, status: 'failed', error: action.error || PHYSICAL_PREVIEW_FAILURE_MESSAGE, conflictsDisabled: false };
    case 'retry':
      return state.status === 'failed' ? { ...state, status: 'pending', error: '', conflictsDisabled: true } : state;
    case 'reset':
      return createCardActionState({ confirmedRevision: state.confirmedRevision });
    default:
      return state;
  }
}

// Where a card with no strips recorded has to go.
//
// Both blank-card entry points used to point at Layout, which is a dead end: the
// Layout install button demands a bench LED check, the bench check sends 'frame'
// messages, and the bridge refuses frames while the card reports
// playbackReady=false — which a blank card always does. The escape is discovery,
// which writes the one config a blank card will accept and then works entirely
// in frames.
//
// A bench card — Ready, but holding the synthesized config discovery itself
// installed — deliberately does NOT land here. Discovery is what put that
// config on the card, so routing it back would close discovery's own exit and
// leave the owner circling. Its next step is installing the real project, which
// the install gate permits as cardAccess:'bench' (src/lib/cardInstallGate.js).
// Only the card's own report of having no project opens this route.
export const STRIP_DISCOVERY_ROUTE = 'screen=discovery';
export const STRIP_DISCOVERY_LABEL = 'Find my strips';
export const STRIP_DISCOVERY_BLANK_MESSAGE = 'This card has no strips recorded yet. Find its strips first.';

export function needsStripDiscovery({ actionId = '', readinessState = '' } = {}) {
  if (readinessState === 'blank') return true;
  // The connection flow's own name for "reachable card, no project on it".
  return actionId === 'card-needs-project';
}

export function stripDiscoveryStep(input = {}) {
  if (!needsStripDiscovery(input)) return null;
  return Object.freeze({
    id: 'find-my-strips',
    label: STRIP_DISCOVERY_LABEL,
    route: STRIP_DISCOVERY_ROUTE,
    message: STRIP_DISCOVERY_BLANK_MESSAGE,
  });
}

export function cardActionStatusLabel(state = {}) {
  if (state.status === 'pending') return 'Sending to Lightweaver';
  if (state.status === 'confirmed') return 'Applied by Lightweaver runtime';
  return 'Previewing in Studio';
}

// An idle screen can report the card's own look. After an attempted preview,
// the name alone cannot prove the revision or the settings of its sections.
export function physicalPreviewState(state = {}, {
  cardPatternId = '', screenPatternId = '', connected = false, lightsOff = false,
  unverified = false, checking = false, autoStores = false, failure = '',
} = {}) {
  const waiting = checking || state.status === 'pending';
  const held = unverified || waiting || state.status === 'failed';
  const onCard = String(cardPatternId || '').trim();
  const confirmed = !held && state.status === 'confirmed';
  const following = Boolean(connected && !lightsOff && !held
    && (confirmed || (onCard && onCard === String(screenPatternId || '').trim())));
  const label = confirmed ? 'Preview sent to card' : following ? 'Playing on the card'
    : state.status === 'pending' ? cardActionStatusLabel(state) : 'Previewing in Studio';
  // Missing proof of playback is not a reason to overwrite an installed
  // project. A real installation or recovery request keeps its own action.
  const saveCue = !connected || !autoStores || !held || (failure && failure !== 'preview-read-unavailable')
    ? '' : waiting ? 'checking-preview' : 'retry-preview';
  return { label, following, held, saveCue };
}

export function physicalPreviewStatusLabel(state, options) {
  return physicalPreviewState(state, options).label;
}

// These markers travel only with the browser's working copy. A different
// card or a change to the draft must never inherit an earlier tap's result.
export function unverifiedDraftTargets(checks, drafts, cardId) {
  return Object.keys(drafts).filter(id => cardId && checks[id]?.cardId === cardId
    && checks[id].look === JSON.stringify(drafts[id]));
}
