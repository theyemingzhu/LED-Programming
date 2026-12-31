import { useId, useSyncExternalStore } from 'react';
import { cardIdAtHand, getCardLinkState, subscribeCardLink } from '../../lib/cardLink.js';
import { openCardFlow } from '../../lib/cardFlowEntry.js';
import { readPersistedCardIdentity } from '../../lib/cardIdentity.js';
import { classifyCardReadiness } from '../../lib/cardReadiness.js';
import { cardSwitchPending } from '../../lib/cardSwitch.js';
import { wifiJoinPending } from '../../lib/wifiJoinPending.js';
import { useFollow } from '../../lib/followState.js';
import { lightCheckState } from '../../lib/lightTestSession.js';
import { useCheckingLights, useEditorController } from '../../lib/editorControl.js';
import { canOfferViewerSave } from '../../lib/viewerSave.js';
import { subscribePinTest, visiblePinTest } from '../../lib/pinTestStatus.js';
import { useProject } from '../../state/ProjectContext.jsx';
import { useCardTabs } from '../../v3/CardTabsContext.jsx';
import { TakeBackButton } from '../layout/layers/TakeBackButton.jsx';
import './piece-status.css';

const WORDS = {
  follows: ['ok', 'The piece follows your screen', ''],
  starting: ['wait', 'Reaching the piece', ''],
  'checking-lights': ['wait', 'Checking the lights…', ''],
  'light-test': ['wait', 'Checking the lights…', ''],
  'lights-off': ['off', 'Lights are off', ''],
  reconnecting: ['wait', 'Reconnecting', 'it will follow again by itself'],
  'frame-delay': ['wait', 'Waiting for the card', 'the preview is delayed'],
  'preview-stopped': ['wait', 'Preview stopped', 'choose another pattern to resume'],
  'preview-waiting': ['wait', 'Waiting for a fresh picture', ''],
  viewing: ['wait', 'Editing a draft', ''],
  'checking-preview': ['wait', 'Checking playback…', ''],
  'retry-preview': ['wait', 'Select the pattern again', ''],
  window: ['wait', 'Another window has the lights', ''],
  keeping: ['wait', 'Keeping it on the piece', 'lights pause about 15 seconds'],
  stored: ['ok', 'On the piece', ''],
  own: ['ok', 'Playing its own looks', ''],
  paused: ['wait', 'Card preview paused', 'edit to resume'],
  away: ['off', 'Piece not connected', ''],
};

// The card is on its way back (a restart, a short Wi-Fi gap), not away. The link
// hears it again a moment before the page does.
const comingBack = link => ['revalidating', 'reconnecting', 'reconnecting-bridge', 'connected-direct', 'connected-bridge'].includes(link.state);

// A blank card is reachable but has no project to take pattern commands.
// Only show the way to setup for the exact, still-selected blank card.
function blankSetupId(link, cards) {
  if (link.cardBlank !== true || !link.host || link.handoffCorrelation || cardSwitchPending()
    || link.activity === 'pending' || link.activity === 'recovering') return '';
  const id = cardIdAtHand(link);
  const answer = link.readiness;
  const paired = readPersistedCardIdentity();
  if (!id || id !== link.card?.id || id !== link.expectedCard?.id || id !== paired?.id
    || link.expectedCard.pickerSelectionId !== paired.pickerSelectionId
    || !link.validatedBootId || link.validatedBootId !== answer?.bootId
    || wifiJoinPending(answer.wifi) || answer.wifi?.networkBindingsPending || answer.wifi?.joinFailed
    || answer.projectHead || answer.provisionalSetup || answer.piece?.id) return '';
  if (cards && (!cards.connected || cards.switchingCard || cards.liveId !== id || (cards.edited && cards.edited.id !== id))) return '';
  return classifyCardReadiness(answer, { expectedCard: paired }).blank === true ? id : '';
}

// The top right of Layout and Patterns: what the piece is doing, in words. It
// stands where Live and Save to card stood. `children` is the Save to card
// button, beside the words only when Studio may not store by itself: the card
// holds another design, the wiring changed, or storing failed.
// A press on the words stores the design now; nobody has to.
export function PieceStatus({ connected = false, needsSave = false, saving = false, onPiece = false, separateCompDraft = false, allowViewerSave = onPiece, following = null, frameDelayed = false, compact = false, note = '', onKeepNow = null, installerSetup = false, studioOnly = false, children, testId }) {
  const follow = useFollow();
  const link = useSyncExternalStore(subscribeCardLink, getCardLinkState, getCardLinkState);
  const id = link.card?.id || link.expectedCard?.id;
  const control = useEditorController(id);
  const checking = useCheckingLights(id);
  const cards = useCardTabs();
  const { projectId, layoutHasLights, projectLifecycle, readProjectLifecycle } = useProject();
  const pinTest = useSyncExternalStore(subscribePinTest, () => visiblePinTest(projectId), () => null);
  const test = lightCheckState({ pinTest, checking, control, follow, link, projectId });
  // A replacement button still needs the save action's warnings. Once
  // aria-describedby is set, its title alone no longer describes the status.
  const hintId = useId();
  const warnings = children?.props?.['aria-describedby'];
  const describedBy = warnings ? `${hintId} ${warnings}` : undefined;
  // A Studio-only look cannot be sent by connecting or choosing another
  // card. Keep its disabled explanation unless a save or light test is busy.
  if (studioOnly && !connected && !saving && !test) return children;
  const setupId = !studioOnly && !connected && !saving && blankSetupId(link, cards);
  if (setupId) {
    const name = cards?.tabs.find(tab => tab.id === setupId)?.compactName || 'card';
    const title = layoutHasLights ? 'Open Card setup to review this project before saving.' : 'Add lights in Layout first.';
    const setup = () => {
      const live = getCardLinkState();
      const current = readProjectLifecycle();
      if (!layoutHasLights || current.generation !== projectLifecycle.generation || current.editedRevision !== projectLifecycle.editedRevision
        || live.operationGeneration !== link.operationGeneration || live.validatedBootId !== link.validatedBootId
        || live.host !== link.host || live.bridgeLifecycle !== link.bridgeLifecycle || blankSetupId(live, cards) !== setupId) return;
      openCardFlow('install-project', { cardId: setupId, startProjectInstall: true, installerSetup });
    };
    return (
      <span className={`lw-piece${compact ? ' is-compact' : ''}`} data-follow="blank" data-testid="piece-status">
        <button type="button" className="lw-piece-words is-wait" data-testid={testId} data-save-state={layoutHasLights ? 'differs' : 'idle'}
                title={title} aria-describedby={describedBy}
                disabled={!layoutHasLights} onClick={setup}>
          <i aria-hidden="true"/><b>{layoutHasLights ? `Set up ${name}` : 'Add lights in Layout first'}</b>
        </button>
        {warnings && <span hidden id={hintId}>{title}</span>}
      </span>
    );
  }
  const returning = comingBack(link);
  const asks = connected && (needsSave || studioOnly) && !saving && !test;
  if (asks && (compact || !(following ?? follow.state))) return children;
  const state = test || (saving ? 'keeping' : !connected ? (returning ? 'reconnecting' : 'away') : (following ?? follow.state) || (onPiece ? 'stored' : 'own'));
  if (state === 'viewing' && !asks && allowViewerSave && onKeepNow && layoutHasLights && !cardSwitchPending()
    && canOfferViewerSave({ control, link, cards, paired: readPersistedCardIdentity(), projectId, installation: projectLifecycle.installation })) {
    return <span className={`lw-piece${compact ? ' is-compact' : ''}`} data-follow={state} data-testid="piece-status">{children}</span>;
  }
  const lateFrame = frameDelayed && connected && !test && state === 'reconnecting';
  const [tone, words, hint] = WORDS[lateFrame ? 'frame-delay' : state];
  const previewCue = !!test || ['checking-preview', 'retry-preview', 'preview-waiting', 'viewing', 'light-test'].includes(state);
  const powerHold = state === 'lights-off' || state === 'checking-lights';
  const more = test === 'reconnecting' ? 'waiting for the test lights' : state === 'preview-stopped' && follow.who === 'arrange' ? 'press Retry on the artwork' : hint;
  const title = test === 'reconnecting' ? 'Studio is waiting for this card to accept the test again.'
    : test ? 'The light check has priority. Your design stays open in Studio.'
    : saving ? 'Studio is storing this design on the piece, so it plays with Studio closed. The card restarts once.'
    : state === 'lights-off' ? 'Studio will wait until the lights are back on.'
    : state === 'checking-lights' ? 'Studio is checking whether the lights are off before starting the preview.'
    : state === 'checking-preview' ? 'Studio is checking playback before storing this pattern.'
    : state === 'retry-preview' ? 'Playback is unconfirmed. Select a pattern to try again.'
    : state === 'preview-waiting' ? 'Studio is waiting for the preview before sending or saving this design.'
    : lateFrame ? 'The card has not confirmed the latest picture. Automatic saving waits for the preview to catch up.'
    : state === 'viewing' ? 'This screen is not sending lights. Check who has control below.'
    : state === 'paused' ? 'Your draft stays in Studio. Edit to resume the preview or click to store the draft on the piece.'
    : state === 'preview-stopped' ? `Preview stopped. Please ${more}.`
    : !connected ? returning ? 'The card is coming back. The piece follows again by itself.' : 'The piece is off or on another Wi-Fi. It catches up when it is back.'
      : `${words}${follow.detail && state === 'reconnecting' ? `: ${follow.detail}` : ''}. ${onPiece ? 'The piece also holds this design, so it plays with Studio closed.' : 'Studio stores this design on the piece after two quiet minutes. Click to store it now.'}${note ? ` ${note}` : ''}`;
  if (asks) {
    // Accepted frames prove playback, even when the draft has no automatic save.
    const previewOnly = separateCompDraft && state === 'follows';
    const detail = previewOnly ? 'This draft stays separate from the copy on the card. It won’t save automatically.' : follow.detail;
    return (
      <>
        <span className={`lw-piece${compact ? ' is-compact' : ''}`} data-follow={state} data-testid="piece-status">
          <span className={`lw-piece-words is-${tone}`} title={detail || undefined}>
            <i aria-hidden="true"/><b>{previewOnly ? 'Live preview only' : words}</b>
            {previewOnly && <em>Draft won’t save automatically</em>}
          </span>
          {state === 'window' && <TakeBackButton testId="piece-take-back"/>}
        </span>
        {children}
      </>
    );
  }
  return (
    <span className={`lw-piece${compact ? ' is-compact' : ''}`} data-follow={state} data-testid="piece-status">
      <button type="button" className={`lw-piece-words is-${tone}`} data-testid={testId} data-save-state={previewCue ? 'idle' : saving ? 'saving' : onPiece ? 'on-card' : 'differs'}
              title={title} aria-describedby={describedBy} aria-busy={saving || state === 'checking-preview' || undefined}
              disabled={saving || powerHold || previewCue || state === 'preview-stopped' || (!connected && link.cardBlank === true)} onClick={() => onKeepNow?.()}>
        <i aria-hidden="true"/><b>{words}</b>{more && !compact && <em>{more}</em>}
      </button>
      {warnings && <span hidden id={hintId}>{title}</span>}
      {state === 'window' && <TakeBackButton testId="piece-take-back"/>}
    </span>
  );
}
