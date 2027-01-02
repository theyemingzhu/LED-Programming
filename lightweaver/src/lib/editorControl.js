import { useSyncExternalStore } from 'react';
import { getCardLinkState, projectAfterLayoutBackup } from './cardLink.js';
import { canControlCard, cardControlBinding, getCardController, requestCardControl, subscribeCardControllers } from './cardController.js';
import { cardSwitchPending } from './cardSwitch.js';
import { getLightsDirector } from './lightsDirector.js';
import { checkingFirstLights, subscribeFirstInstallState } from './firstInstallState.js';
import { hasMod, isTypingTarget } from './shortcuts.js';

export function useEditorController(id) {
  return useSyncExternalStore(subscribeCardControllers, () => getCardController(id), () => getCardController(id));
}
export function useCheckingLights(id) {
  return useSyncExternalStore(subscribeFirstInstallState, () => checkingFirstLights(id), () => false);
}
// A command issued by All together or a one-off test is not permission
// for the editor behind it to start streaming whatever was open there.
export function editorLeads(control) {
  return control.state === 'owned' && (control.reason === 'tap' || control.reason === 'take');
}

// A controller belongs to a card, never an address or the active tab. A
// delayed visit to this same project must not inherit an earlier edit.
export function editorIsCurrent(cardId, projectId, screen, link = getCardLinkState()) {
  return Boolean(cardId && projectId && !cardSwitchPending() && !globalThis.document?.hidden && !checkingFirstLights(cardId)
    && getLightsDirector().getFrontScreen() === screen && link.card?.id === cardId
    && link.readiness?.cardId === cardId && link.readiness?.projectId === projectId);
}

export function editorMaySend(cardId, projectId, screen, generation, link = getCardLinkState()) {
  const control = getCardController(cardId);
  return editorIsCurrent(cardId, projectId, screen, link) && canControlCard(link) && !control.busy
    && editorLeads(control) && control.generation === generation;
}

let gesture = null;

function historyAction(event) {
  if (!hasMod(event) || event.altKey || event.isComposing || event.defaultPrevented || isTypingTarget(event.target)) return;
  const key = event.key?.toLowerCase();
  if (key !== 'z' && !(key === 'y' && !event.shiftKey)) return;
  if (document.querySelector('[role="dialog"], [role="menu"]')) return;
  return key === 'z' && !event.shiftKey ? 'undo' : 'redo';
}

// Closing Control restores focus to its button outside the editor. Carry
// only this keystroke to the active editor's history handler. Merely
// closing the panel, or a key consumed along the way, never starts a send.
const controlKeys = new WeakMap();
export function noteControlKey(event, link, control) {
  if (event.type !== 'keydown' || !event.isTrusted || event.target !== document.activeElement
    || control.state !== 'owned' || control.busy || !historyAction(event)) return;
  const screen = getLightsDirector().getFrontScreen();
  if (screen === 'layout' || screen === 'pattern') controlKeys.set(event, { link, screen, generation: control.generation });
}

export function editorHistoryAction(event, screen) {
  const action = historyAction(event);
  const source = controlKeys.get(event);
  if (!source) return action;
  controlKeys.delete(event);
  if (!action || source.screen !== screen || event.target !== document.activeElement) return;
  const { cardId, projectId, bootId } = source.link.readiness || {};
  const current = getCardController(cardId);
  if (current.generation !== source.generation || current.busy || !canControlCard(source.link)
    || !sameEditorTarget(source.link, cardId, projectId, screen)) return;
  gesture = { screen, id: cardId, boot: bootId, projectId, time: performance.now() };
  return action;
}

// React can publish a revised project while opening it or restoring a
// browser copy. Only an input inside the editor may open a new session.
export function registerEditorInput(screen) {
  gesture = null;
  if (!['pattern', 'layout'].includes(screen)) return undefined;
  const press = event => {
    if (!event.isTrusted || document.hidden || cardSwitchPending()) return;
    const pane = event.target?.closest?.('[data-room-pane]');
    // Switching editors leaves keyboard focus on the selected page button.
    // Only its history shortcuts count. Visiting a page must stay passive.
    const historyKey = event.type === 'keydown' && event.target === document.activeElement
      && event.target?.dataset?.editorTab === screen && historyAction(event);
    if (!(screen === 'layout' && event.target?.closest?.('[data-rail-tools]'))
      && !historyKey && (!pane || pane.hidden || pane.dataset.roomPane !== screen)) return;
    const link = getCardLinkState();
    if (historyKey && !editorIsCurrent(link.card?.id, link.readiness?.projectId, screen, link)) return;
    gesture = { screen, id: link.card?.id, boot: link.readiness?.bootId, projectId: link.readiness?.projectId, time: performance.now() };
  };
  const inputs = ['pointerdown', 'pointerup', 'click', 'input', 'keydown'];
  for (const input of inputs) document.addEventListener(input, press, true);
  const cancelHandoff = () => { if (gesture) gesture.leftWindow = true; };
  document.addEventListener('visibilitychange', cancelHandoff);
  globalThis.window?.addEventListener?.('blur', cancelHandoff);
  return () => {
    gesture = null;
    for (const input of inputs) document.removeEventListener(input, press, true);
    document.removeEventListener('visibilitychange', cancelHandoff);
    globalThis.window?.removeEventListener?.('blur', cancelHandoff);
  };
}
function recentGesture(cardId, projectId, screen) {
  return gesture?.screen === screen && gesture.id === cardId && gesture.projectId === projectId
    && performance.now() - gesture.time < 1800 && getCardLinkState().readiness?.bootId === gesture.boot;
}

// Connecting an SVG to the card's existing strips edits the drawing only.
// Retire only that gesture. If another Layout input arrived while reading,
// the late placement must neither borrow nor dismiss the new press.
export function layoutArtworkInput() {
  const press = gesture;
  return () => {
    if (gesture?.screen !== 'layout') return true;
    if (gesture !== press || press.claim || press.rename) return false;
    gesture = null;
    return true;
  };
}

export function hasEditorInput(cardId, projectId, screen) {
  return !gesture?.rename && recentGesture(cardId, projectId, screen);
}

function sameEditorTarget(link, cardId, projectId, screen, binding = cardControlBinding(link)) {
  const now = getCardLinkState();
  return editorIsCurrent(cardId, projectId, screen, now) && !!binding && cardControlBinding(now) === binding
    && !now.missedPings && !now.cardBlank && !['pending', 'recovering'].includes(now.activity)
    && now.expectedCard?.id === cardId && now.validatedBootId === now.readiness?.bootId
    && link.host === now.host && link.transport === now.transport
    && link.disconnectGeneration === now.disconnectGeneration && link.operationGeneration === now.operationGeneration
    && link.expectedCard?.pickerSelectionId === now.expectedCard?.pickerSelectionId;
}

// The request can outlive the button handler. No later input, route or
// selection gets to inherit a different window's consent to this click.
function currentEditorPress(link, cardId, projectId, screen) {
  const press = gesture;
  const binding = cardControlBinding(link);
  return () => press === gesture && !press?.leftWindow && hasEditorInput(cardId, projectId, screen)
    && sameEditorTarget(link, cardId, projectId, screen, binding);
}

export function currentPatternPress(link, cardId, projectId) {
  return currentEditorPress(link, cardId, projectId, 'pattern');
}

// The title is outside both editors. Changing it may save under an existing
// grant, but cannot claim control, resume a parked look or start a light test.
export function noteEditorRename(event, name) {
  gesture = null;
  if (!event?.isTrusted || !name) return;
  const link = getCardLinkState();
  const { cardId, projectId, bootId } = link.readiness || {};
  const screen = getLightsDirector().getFrontScreen();
  const { generation } = getCardController(cardId);
  if (!['layout', 'pattern'].includes(screen) || !editorMaySend(cardId, projectId, screen, generation, link)) return;
  gesture = { screen, id: cardId, boot: bootId, projectId, time: performance.now(), rename: name, generation };
}

export function takeEditorRename(cardId, projectId, screen, name) {
  if (!name || gesture?.rename !== name || !recentGesture(cardId, projectId, screen)) return null;
  const { generation } = gesture;
  gesture = null;
  return editorMaySend(cardId, projectId, screen, generation) ? generation : null;
}

export async function claimEditor(cardId, projectId, screen) {
  const link = getCardLinkState();
  if (!editorIsCurrent(cardId, projectId, screen, link)) return null;
  const before = getCardController(cardId);
  if (before.busy) return null;
  const owned = canControlCard(link);
  // A still-owned local grant may be at its deferred deadline after a
  // switch. Let the controller check that deadline on real editor input.
  if (owned && editorLeads(before) && !before.localOnly) return before.generation;
  const currentEdit = before.state === 'owned' && before.localOnly && hasEditorInput(cardId, projectId, screen)
    ? currentEditorPress(link, cardId, projectId, screen) : null;
  if (!owned && !currentEdit && !['free', 'checking'].includes(before.state)) return null;
  // Preview and quiet save can ask for the same browser lock on one press.
  // Share just the pending request. Each caller must still verify its own
  // card, route and controller generation before using the result.
  const press = currentEdit?.() ? gesture : null;
  const pending = gesture?.claim;
  if (pending && (!press || pending.generation !== before.generation || !pending.current())) return null;
  const request = pending?.request || requestCardControl(link, {
    screen: screen === 'pattern' ? 'Patterns' : 'Layout', editor: true, currentEdit,
  });
  if (press && !pending) press.claim = { generation: before.generation, current: currentEdit, request };
  let result;
  try { result = await request; }
  finally { if (press && !pending) delete press.claim; }
  if (press && !currentEdit()) return null;
  const granted = getCardController(cardId);
  const now = getCardLinkState();
  return result?.ok && (granted.reason === 'tap' || (owned && before.reason === 'take' && granted.reason === 'take'))
    && granted.generation === before.generation + (result.freshEdit ? 2 : owned ? 0 : 1)
    && link.readiness.bootId === now.readiness?.bootId && link.host === now.host
    && editorMaySend(cardId, projectId, screen, granted.generation, now) ? granted.generation : null;
}

// Manual saves may request an idle card. A timer can only finish an edit
// under its original, still-current grant. Call the returned check again
// immediately before the write, after any artwork preparation or reads.
export async function prepareEditorSave(link, automatic = false) {
  const cardId = link?.card?.id;
  const binding = cardControlBinding(link);
  const before = getCardController(cardId);
  const sameTarget = () => {
    const live = getCardLinkState();
    if (!binding || cardSwitchPending() || checkingFirstLights(cardId) || globalThis.document?.hidden
      || live.host !== link.host || live.transport !== link.transport || live.operationGeneration !== link.operationGeneration
      || live.disconnectGeneration !== link.disconnectGeneration
      || live.expectedCard?.pickerSelectionId !== link.expectedCard?.pickerSelectionId) return false;
    const current = cardControlBinding(live);
    if (current === binding) return true;
    // Recording an overlay can outlast the first install's layout backup.
    // A receipt for this installation can advance just its offline copy.
    const expected = projectAfterLayoutBackup(live, link.readiness);
    return Boolean(current && expected !== link.readiness && current === cardControlBinding({ ...link, readiness: expected }));
  };
  if (!sameTarget() || before.busy) return null;
  const selected = getCardLinkState();
  if (selected.bootFirmware && selected.bootFirmware.buildId !== selected.readiness?.buildId) {
    if (automatic) return null;
    throw new Error('The card reported a different firmware build without restarting. Nothing was sent. Reconnect the card before saving.');
  }
  if (!canControlCard(selected)) {
    if (automatic) return null;
    const result = await requestCardControl(selected, { screen: 'Save to card', save: true });
    if (!result.ok) throw new Error(result.message);
  }
  const generation = getCardController(cardId).generation;
  const valid = () => sameTarget() && canControlCard(getCardLinkState())
    && generation === getCardController(cardId).generation && !getCardController(cardId).busy;
  return valid() ? valid : null;
}
