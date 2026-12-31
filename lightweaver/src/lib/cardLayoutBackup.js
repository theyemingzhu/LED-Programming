// The card's small OFFLINE BACKUP of a project: strip positions and wiring only.
//
// The cloud library is the source of truth for projects and artwork. The card
// keeps just enough to reopen the layout at an install with no internet or
// sign-in: the strips, wiring, patch board, sections, looks and controller
// settings, with no artwork, no SVG and no image assets. It rides the card's
// EXISTING editable project store (/api/projects/*, 768 KB per project), so it
// needs no firmware change. Nothing here ever throws; a backup that cannot be
// written is a quiet "not saved", never a failed save.

import { cardNeedsTouch } from './cardNeedsTouch.js';
import { retryWhileTransient } from './cardTransientFailure.js';
import { withoutEmbeddedCustomPatterns } from './embeddedCustomPatterns.js';
import { createCardProjectRepository } from './cardProjectRepository.js';
import { saveProjectToCardFromGesture } from './cardProjectSave.js';
import { canonicalProjectJson, createProjectEnvelope, validateProjectEnvelope } from './projectRepository.js';

export const LAYOUT_BACKUP_KIND = 'layout-only';
/** The firmware's per-project limit (LW_PROJECT_MAX_BYTES). */
export const CARD_PROJECT_MAX_BYTES = 768 * 1024;
export const LAYOUT_BACKUP_TOO_BIG_SENTENCE = 'Saved. The offline backup did not fit on the card.';

function stripEmbeddedBlobs(value) {
  if (typeof value === 'string') return /^data:/i.test(value) ? '' : value;
  if (Array.isArray(value)) return value.map(stripEmbeddedBlobs);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, stripEmbeddedBlobs(entry)]));
  }
  return value;
}

function normalizeOwner(owner) {
  const accountId = String(owner?.accountId || '').trim();
  if (!accountId) return null;
  return { accountId, name: String(owner?.name || '').trim() };
}

/** A copy of the project with the artwork taken out and a `backup` marker added. Pure. */
export function layoutBackupFromProject(project, { owner = null, at = Date.now() } = {}) {
  // Embedded custom pattern source stays out: the card's copy has a hard size budget.
  const copy = stripEmbeddedBlobs(structuredClone(withoutEmbeddedCustomPatterns(project || {})));
  copy.layout = { ...(copy.layout || {}), svgText: null, layers: [], layerOrder: [] };
  // A recording is performance data, not layout.
  if (copy.live && typeof copy.live === 'object') copy.live = { ...copy.live, recording: false };
  copy.backup = { kind: LAYOUT_BACKUP_KIND, owner: normalizeOwner(owner), at: Number(at) || Date.now() };
  return copy;
}

function failureReasonOf(result) {
  if (result?.reason === 'quota-exceeded') return 'too-big';
  return result?.reason || 'failed';
}

// Keep only the final operation's cause. A failed read can be shared by the
// opening screen and a save. Never retain the error, response or request.
export function noteLayoutIssue(check, error, signal) {
  if (!check || check.issue) return;
  const status = error?.status;
  if ([408, 504].includes(status)) check.issue = 'timeout';
  else if (Number.isInteger(status) && status >= 400 && status < 500) check.issue = 'refused';
  else if (error?.name === 'TimeoutError' || ((!error || error.name === 'AbortError') && signal?.reason?.name === 'TimeoutError')
    || ['timeout', 'bridge-timeout'].includes(error?.reason)) check.issue = 'timeout';
  else if (error?.name === 'AbortError') check.issue = 'interrupted';
}

/**
 * Write the backup to the card's project store, as a quiet second stage after
 * a verified install. Resolves { ok, reason?, bytes }; never throws.
 * `card` is anything cardNeedsTouch can read (readiness, evidence); it falls
 * back to the authority itself.
 */
export async function writeCardLayoutBackup({
  authority, project, owner = null, expectedHead, signal, card, commissioningProof = 'owner-confirmed-physical-control',
  saveSource = saveProjectToCardFromGesture, now = Date.now, layoutCheck,
} = {}) {
  let bytes = 0;
  try {
    if (!authority) return { ok: false, reason: 'disconnected', bytes };
    if (cardNeedsTouch(card || authority)) return { ok: false, reason: 'touch-required', bytes };
    // The store's head moves only when a project is saved to it, so unless the
    // caller knows it, ask the card now rather than trust an older read.
    let head = expectedHead;
    if (head === undefined) {
      const status = await authority.request('/api/status');
      head = String(status?.projectHead || '') || null;
    }
    const stripped = layoutBackupFromProject(project, { owner, at: now() });
    const envelope = createProjectEnvelope(stripped, {
      parentHash: head || null,
      localRevision: 1,
      modifiedAt: now(),
      source: { kind: 'browser' },
    });
    bytes = new TextEncoder().encode(canonicalProjectJson(envelope)).byteLength;
    if (bytes > CARD_PROJECT_MAX_BYTES) return { ok: false, reason: 'too-big', bytes };
    const result = await saveSource({
      authority, envelope, expectedHead: head || null, commissioningProof, signal, reuseLayoutPermission: true, layoutCheck,
    });
    if (result?.ok) {
      // The repository returns this envelope only after verifying the
      // commit and reading the exact uploaded content back from the card.
      const copy = result.envelope;
      const verified = copy?.projectId === envelope.projectId && copy?.contentHash === envelope.contentHash;
      return { ok: true, bytes, ...(verified ? { verifiedHead: copy.contentHash } : {}) };
    }
    noteLayoutIssue(layoutCheck, result?.error, signal);
    return { ok: false, reason: failureReasonOf(result), bytes };
  } catch (error) {
    noteLayoutIssue(layoutCheck, error, signal);
    return { ok: false, reason: 'failed', bytes };
  }
}

/**
 * Read the stored backup (or a full envelope, treated as one) back off the card.
 * Resolves { projectId, revision, head, owner, project } or null. Never throws.
 * Needs an owner permission the caller already holds; one is requested when
 * the authority has none, which a no-touch card grants without a press.
 */
export async function readCardLayoutBackup({
  authority, card, commissioningProof = 'owner-confirmed-physical-control', repositoryFactory = createCardProjectRepository,
  emptyResult = null, layoutCheck, layoutLink,
} = {}) {
  let signal;
  try {
    if (!authority) return null;
    // A first save can keep the same boot and transport. Its permission
    // must name the layout head just reported by the installed project.
    if ((card?.cardId && card.cardId !== authority.cardId) || (card?.bootId && card.bootId !== authority.bootId)) return null;
    const binding = !card && layoutLink ? authority.layoutReadBinding?.(layoutLink) : null;
    if (binding?.reader) authority = binding.reader;
    const head = binding?.head ?? card?.projectHead;
    let grant;
    const current = () => !binding || (binding.readCurrent() && grant && grant === authority.ownerCapability);
    if (!String(authority.ownerCapability || '').trim()
      || (typeof head === 'string' && (authority.ownerCapabilityExpectedHead || '') !== head)) {
      if (cardNeedsTouch(card || authority) || !authority.issueOwnerCapability) return null;
      if (layoutCheck) layoutCheck.stage = 'permission';
      signal = AbortSignal.timeout(3000);
      grant = await authority.issueOwnerCapability({ commissioningProof, expectedProjectHead: head, signal,
        ...(card ? { controllerIntent: 'Save to card' } : { layoutRead: true, readCurrent: binding?.readCurrent }) });
    }
    const repository = repositoryFactory({ authority });
    // A lost layout GET used to look like an empty store to the first screen.
    // Keep the one shared opening in flight while that GET gets a second
    // chance. A new permission or a write is never part of the retry.
    const readPart = (timeout, get) => retryWhileTransient(async () => {
      if (authority.revoked || !current()) throw new Error('Card selection changed.');
      signal = AbortSignal.timeout(timeout);
      try { return await get(signal); }
      catch (error) {
        // A refusal can mention a network. Its status is authoritative.
        if ([401, 403, 404, 409].includes(error?.status)) {
          noteLayoutIssue(layoutCheck, error);
          return null;
        }
        throw error;
      }
    }, { attempts: 2, delayMs: 150 });
    if (layoutCheck) layoutCheck.stage = 'list';
    const listed = await readPart(3000, signal => repository.list({ strict: true, signal }));
    if (!current()) return null;
    if (binding?.checkEmpty) return Array.isArray(listed) && !listed.length ? emptyResult : null;
    if (Array.isArray(listed) && !listed.length) return binding ? null : emptyResult;
    const entry = listed?.[0];
    if (!entry?.projectId || (binding && (entry.head !== head || entry.projectId !== binding.projectId))) return null;
    if (layoutCheck) layoutCheck.stage = 'previous';
    const envelope = validateProjectEnvelope(await readPart(6000, signal =>
      repository.read(entry.projectId, { signal })));
    if (!current() || !envelope?.project || envelope.projectId !== entry.projectId
      || (entry.head && entry.head !== envelope.contentHash)) return null;
    const marker = envelope.project.backup;
    return {
      projectId: envelope.projectId,
      revision: envelope.localRevision,
      head: entry.head || envelope.contentHash,
      owner: marker?.kind === LAYOUT_BACKUP_KIND ? (marker.owner || null) : null,
      project: envelope.project,
    };
  } catch (error) {
    noteLayoutIssue(layoutCheck, error, signal);
    return null;
  }
}
