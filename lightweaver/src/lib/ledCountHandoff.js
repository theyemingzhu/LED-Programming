// Layout owns the way a new total is distributed across the drawn strips.
// Carry the request through this in-page navigation only. A reload, duplicate
// tab or project switch must not replay the previous user's Save to card.
const FRESH_MS = 15_000;
let pending = null;

function saveTarget(link, projectId) {
  const live = link?.readiness;
  if (!live?.cardId || live.cardId !== link.card?.id || live.projectId !== projectId
    || !live.bootId || live.bootId !== link.validatedBootId || !live.commandReady
    || live.provisionalSetup || live.safeMode || link.missedPings || link.requiresStableRevalidation
    || (link.expectedCard?.id && link.expectedCard.id !== live.cardId)
    || !['connected-direct', 'connected-bridge'].includes(link.state)) return null;
  return JSON.stringify([live.cardId, live.bootId, live.projectRevision, live.projectFingerprint, link.disconnectGeneration]);
}

export function requestLedTotal(total, { projectId, lifecycle, saveTo = null, now = Date.now() } = {}) {
  pending = null;
  const value = Number(total);
  if (!Number.isSafeInteger(value) || value < 1 || !projectId
    || !Number.isSafeInteger(lifecycle?.generation) || !Number.isSafeInteger(lifecycle?.editedRevision)) return false;
  const target = saveTarget(saveTo, projectId);
  if (saveTo && !target) return false;
  pending = { total: value, projectId, generation: lifecycle.generation, revision: lifecycle.editedRevision, target, at: now };
  return true;
}

function sameProject(request, projectId, lifecycle, now) {
  return request && request.projectId === projectId && request.generation === lifecycle?.generation
    && now >= request.at && now - request.at <= FRESH_MS;
}

export function takeLedTotal({ projectId, lifecycle, now = Date.now() } = {}) {
  const request = pending;
  pending = null;
  return sameProject(request, projectId, lifecycle, now) && request.revision === lifecycle.editedRevision ? request : null;
}

// Applying a count edits the project. Recheck everything except that revision
// after Layout has settled, just before entering the existing install flow.
export function canSaveLedTotal(request, projectId, lifecycle, link, now = Date.now()) {
  return Boolean(request?.target && sameProject(request, projectId, lifecycle, now)
    && request.target === saveTarget(link, projectId));
}
