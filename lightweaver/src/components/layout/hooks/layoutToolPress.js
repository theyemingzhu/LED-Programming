import { getCardLinkState } from '../../../lib/cardLink.js';
import { cardControlBinding, canControlCard, getCardController, requestCardControl } from '../../../lib/cardController.js';
import { editorIsCurrent } from '../../../lib/editorControl.js';
import { selectedTestTarget } from '../../../lib/lightTestSession.js';

export function toolProjectProblem(guard) {
  if (guard.otherPiece) return 'The card holds a different project. Choose the card for this project first.';
  if (guard.emptyCard) return 'This card has no project to preview. Set it up in Card first.';
  return '';
}

function toolContext(cardId, projectId) {
  const link = getCardLinkState();
  if (!editorIsCurrent(cardId, projectId, 'layout', link) || link.cardBlank) return null;
  const { generation, state, busy } = getCardController(cardId);
  return { target: selectedTestTarget(link), binding: cardControlBinding(link), generation, state, busy };
}

// Tool dialogs can live outside the editor pane. Only their light buttons
// pass a press here. Never turn a tool input into a general editor gesture.
export function captureToolPress(event, cardId, projectId, read = toolContext) {
  if (!event?.isTrusted || !['click', 'change'].includes(event.type)) return null;
  const atPress = read(cardId, projectId);
  if (!atPress?.binding || !atPress.target || atPress.busy || !['free', 'owned'].includes(atPress.state)) return null;
  let spent = false;
  return target => {
    if (spent) return false;
    spent = true;
    const now = read(cardId, projectId);
    return Boolean(now && !now.busy && now.target === target && target === atPress.target
      && now.binding === atPress.binding && now.generation === atPress.generation && now.state === atPress.state);
  };
}

// Breathe and Placed look are normal playback. A first grant is temporary
// (no editor follow afterwards) without reserving the card as a busy test.
export async function beginToolPlayback(link, screen, request = requestCardControl, current = canControlCard, controller = getCardController) {
  const before = controller(link.card.id);
  const expected = before.generation + (before.state === 'free' ? 1 : 0);
  const result = await request(link, { screen, test: true });
  return result.ok ? { ok: true, playback: true, current: () => controller(link.card.id).generation === expected && current(link) } : result;
}
