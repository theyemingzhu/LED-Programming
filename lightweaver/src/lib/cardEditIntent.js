// The card→Patterns handoff carries what the owner asked for in the query
// string: `?editPattern=aurora` or `?editLook=…`. The card screen reads it to
// decide whether to auto-open Patterns, and Patterns reads it to claim the
// authorization the card issued.
//
// A claim that fails has to STOP the auto-open, without erasing what the owner
// asked for. Patterns sends the owner back to the card when it cannot claim,
// and the card — seeing the same intent still in the URL — resolves the
// project and sends them straight back. Every hop remounts both screens, which
// resets any once-only guard either of them owns, so the loop has no exit and
// no rate limit: measured at ~45 resolutions per second, six HTTP requests
// each, aimed at the card on the owner's shelf, while the owner watched a
// disabled "Verifying project…".
//
// So the intent stays in the URL — `?editPattern=ocean` is still what they
// came for, and an explicit "Load this project" can still honour it — but a
// failed claim is remembered here, at module scope, where remounting cannot
// forget it. The card then offers the project instead of auto-opening it.

import { installedProjectIdFromCardStatus } from './cardReadiness.js';

const INTENT_PARAMS = Object.freeze(['editPattern', 'editLook']);

let abandonedIntent = '';
let pendingEdit = null;

// A reboot or an unanswered poll isn't a different project. Compare only
// confirmed selections. The authorization still verifies the exact boot,
// firmware, project and fingerprint separately before the edit is consumed.
export function cardEditTarget(link) {
  if (link?.state !== 'connected-direct' && link?.state !== 'connected-bridge') return null;
  const reportedId = String(link.readiness?.cardId || '').trim().toLowerCase();
  const cardId = String(link.card?.id || reportedId).trim().toLowerCase();
  if (!cardId || (reportedId && reportedId !== cardId)) return null;
  return { cardId, projectId: installedProjectIdFromCardStatus(link.readiness) };
}

export function cardEditTargetChanged(from, to) {
  return Boolean(from && to && (from.cardId !== to.cardId
    || (from.projectId && to.projectId && from.projectId !== to.projectId)));
}

export function readCardEditIntent(search = '', link) {
  const params = new URLSearchParams(String(search || ''));
  const pattern = String(params.get('editPattern') || '').trim();
  const look = String(params.get('editLook') || '').trim();
  const intent = pattern ? `pattern:${pattern}` : look ? `look:${look}` : '';
  // USB and routing callers only inspect the query. A card handoff also
  // binds it to the first known destination, across screen remounts.
  const target = cardEditTarget(link);
  if (!intent || !target) return intent;
  if (pendingEdit?.intent === intent && cardEditTargetChanged(pendingEdit, target)) return '';
  if (pendingEdit?.intent !== intent || !pendingEdit?.projectId) pendingEdit = { intent, ...target };
  return intent;
}

// The shell may switch cards without mounting either Card or Patterns.
// Remove only the stale edit. An explicit new press can ask for the same
// look on another card, even if the previous attempt was refused.
export function syncCardEditIntent(link, { fresh = false, page = window } = {}) {
  const { location, history } = page;
  if (fresh || !readCardEditIntent(location.search)) {
    pendingEdit = null;
    if (!fresh) return;
    clearAbandonedCardEditIntent();
  }
  if (readCardEditIntent(location.search, link)) return;
  const search = searchWithoutCardEditIntent(location.search);
  if (search === null) return;
  history.replaceState(history.state, '', `${location.pathname}${search}${location.hash}`);
  pendingEdit = null;
  clearAbandonedCardEditIntent();
}

// Patterns could not claim this intent. Record it so the card stops trying to
// hand it over on its own.
export function markCardEditIntentAbandoned(intent) {
  abandonedIntent = String(intent || '').trim();
}

export function isCardEditIntentAbandoned(intent) {
  const value = String(intent || '').trim();
  return value.length > 0 && value === abandonedIntent;
}

// A freshly issued authorization supersedes any past failure: the owner asked
// for this deliberately, so the handoff is allowed to proceed again.
export function clearAbandonedCardEditIntent() {
  abandonedIntent = '';
}

// The intent has been honoured and must not be replayed by a reload or a
// bookmark. Rewrites the query string only — the hash, and therefore the
// screen, is untouched.
export function searchWithoutCardEditIntent(search = '') {
  const params = new URLSearchParams(String(search || ''));
  let changed = false;
  for (const key of INTENT_PARAMS) {
    if (params.has(key)) {
      params.delete(key);
      changed = true;
    }
  }
  if (!changed) return null;
  const query = params.toString();
  return query ? `?${query}` : '';
}
