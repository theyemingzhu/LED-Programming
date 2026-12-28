// One first-install state for every install panel on screen.
//
// A blank card's first install restarts the card. While it is off the air
// Card Home rebuilds its steps, and the install panel is rebuilt with them, so
// state kept inside the panel was lost mid-save: the rebuilt panel saw a card
// that was no longer blank, and its ordinary install control (auto-started by
// next=patterns) sent the same project a second time (real card
// lw-b0fe81f61b44, live Studio 2653, 2026-11-23: two POST /api/config, two
// restarts, one press). Kept here, the state outlives any rebuild, so one
// press is one write whichever panel is on screen.
//
// phase: '' (no first install), 'running', 'checking', 'done', 'failed'.
// status/message: what the blank-card Save to card button shows.
const IDLE = Object.freeze({ phase: '', status: 'idle', message: '' });
let state = IDLE;
const listeners = new Set();

export function getFirstInstallState() {
  return state;
}

// The colour check starts before its first frame. A waiting check holds
// the lights just as much as a check that already has a picture.
export function checkingFirstLights(cardId, current = state) {
  return Boolean(cardId && current.phase === 'checking' && current.cardId === cardId);
}

export function setFirstInstallState(patch) {
  state = Object.freeze({ ...state, ...patch });
  for (const listener of listeners) listener();
}

export function resetFirstInstallState() {
  // Closing the light check clears the install panel immediately. The
  // connection check can still need its second reading of this restart.
  const { restart } = state;
  state = state.status === 'confirmed' && restart?.until > Date.now()
    ? Object.freeze({ ...IDLE, restart }) : IDLE;
  for (const listener of listeners) listener();
}

export function subscribeFirstInstallState(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// Presentation only. Either the project read-back or the link's pair of
// matching status replies can finish first. Never start a second timeout.
export function saveCheckUntil({ taskId, lifecycle, link, firstSave }, now = Date.now()) {
  const id = link?.card?.id;
  if (taskId !== 'reconnect-card' || !['verifying', 'confirming'].includes(lifecycle)
    || !id || !['revalidating', 'connected-direct', 'connected-bridge'].includes(link.state)
    || (link.expectedCard?.id && link.expectedCard.id !== id) || (link.readiness?.cardId && link.readiness.cardId !== id)
    || ['failed', 'recovering'].includes(link.activity)) return 0;
  const restart = firstSave?.restart;
  const sameRestart = restart?.cardId === id && restart.generation === link.operationGeneration;
  const checking = firstSave?.cardId === id && firstSave.phase === 'running' && firstSave.status === 'pending'
    && (!restart || sameRestart);
  const finishing = sameRestart && ['confirmed', 'idle'].includes(firstSave.status)
    && link.state === 'revalidating' && ['card-restarting', 'card-restarted'].includes(link.reason);
  const until = Math.max(Number(link.plannedRestartUntil) || 0, checking ? Number(firstSave.verifyUntil) || 0 : 0,
    finishing ? Number(restart.until) || 0 : 0);
  return Number.isFinite(until) && until > now ? until : 0;
}

// 'checking': a first install succeeded and its light check is open
// (FirstInstallCheckSheet, one app-level owner). The check sets 'done'.
