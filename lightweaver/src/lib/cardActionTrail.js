// Milestones only. No frames, polling, request bodies or arbitrary messages.
// This is observation, never a source of authority for a card operation.
const KEY = 'lw_card_action_trail_v1';
const LIMIT = 80;
const values = text => new Set(text.trim().split(/\s+/));
const kinds = values('switch pattern save group usb install restore release');
const steps = values('open port identity startup return wifi project selected sent accepted verified preview stored erase verify upload checking reply storing waiting');
const outcomes = values('ok failed blocked cancelled');
const fields = {
  screen: values('card cards install pattern patterns layout group discovery setup'),
  transport: values('usb direct bridge wifi local direct-lna'),
  // The common built-ins can be named. Never include a custom pattern name.
  patternId: values(`aurora plasma fire ocean ripple lava rainbow sparkle twinkle meteor chase scanner breathe candle
    ember lightning neon matrix heartbeat stained confetti warp pulse-ring blocks bloom calm drift wave forge
    warm-white warm-fade current-sections blackout`),
  code: values(`opened unavailable superseded not-ready preview-only frame-accepted command-accepted unconfirmed
    denied manual-save quiet-save stored save-needed partial all-verified no-reply usb-open-failed usb-hello-unverified
    usb-read-interrupted no-port card-busy network-denied wrong-card boot-changed restart-port-changed restart-usb-silent
    restart-usb-mismatch restart-wifi-lost restart-wifi-mismatch restarted-again restart-unverified wifi-pending
    network-prompt-timeout connection-superseded not-reached mismatch unverified unexpected controller-held
    controller-busy controller-changed controller-required controller-unconfirmed released same-choice
    readback-match readback-conflict`),
};
const number = value => Number.isSafeInteger(value) && value >= 0;
const validLabel = value => typeof value === 'string' && /^[A-F0-9]{8}$/.test(value);

// Short labels let a worker spot a change of card, boot or project without
// copying the identifier. The same card has a different label in another tab.
function alias(windowId, value) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,95}$/.test(value)) return '';
  let hash = parseInt(windowId, 16);
  for (let i = 0; i < value.length; i++) hash = Math.imul(hash ^ value.charCodeAt(i), 16777619);
  return (hash >>> 0).toString(16).padStart(8, '0').toUpperCase();
}

function allowed(source, windowId) {
  const result = {};
  try {
    for (const key of ['cardId', 'bootId', 'projectId']) {
      const value = source?.[key];
      const label = windowId ? alias(windowId, value) : value;
      if (validLabel(label)) result[key] = label;
    }
    for (const [key, allowedValues] of Object.entries(fields)) {
      const value = source?.[key];
      if (allowedValues.has(value)) result[key] = value;
    }
    const revision = source?.revision;
    if (number(revision) && revision <= 0xffffffff) result.revision = revision;
  } catch { /* diagnostics must never interrupt the caller */ }
  return result;
}

function restore(events) {
  if (!Array.isArray(events)) return [];
  return events.slice(-LIMIT).flatMap(event => {
    if (!event || !number(event.at) || event.at > 8640000000000000 || !number(event.elapsed)
      || !number(event.click) || !kinds.has(event.kind)
      || !(event.step === 'start' || steps.has(event.step) || outcomes.has(event.step))) return [];
    const { click, kind, at, step, elapsed } = event;
    return [{ click, kind, at, step, elapsed, ...allowed(event) }];
  });
}

function session() {
  try {
    const tab = globalThis.window;
    const storage = tab?.sessionStorage;
    // A popup can receive a copy of the opener's sessionStorage on launch.
    // Only discard this tab's inherited check, never touch the other window.
    if (tab?.opener && tab.performance?.getEntriesByType?.('navigation')?.[0]?.type === 'navigate') {
      storage?.removeItem(KEY);
    }
    return storage;
  } catch { return null; }
}

export function createCardActionTrail({ now = Date.now, storage = session() } = {}) {
  let saved;
  try {
    const raw = storage?.getItem(KEY);
    if (raw && raw.length <= 65536) saved = JSON.parse(raw);
  } catch { /* An unreadable history starts empty. */ }
  const windowId = validLabel(saved?.windowId)
    ? saved.windowId : Math.floor(Math.random() * 4294967296).toString(16).padStart(8, '0').toUpperCase();
  let recent = restore(saved?.recent);
  let frozen = restore(saved?.frozen);
  let click = Math.max(0, ...recent.map(e => e.click), ...frozen.map(e => e.click));
  const pending = new Map();
  const listeners = new Set();
  function publish() {
    try {
      if (recent.length) storage?.setItem(KEY, JSON.stringify({ windowId, recent, frozen }));
      else storage?.removeItem(KEY);
    } catch {
      try { storage.removeItem(KEY); } catch { /* keep the in-memory view */ }
      storage = null;
    }
    for (const listener of listeners) {
      try { listener(); } catch { /* observer failures stay local */ }
    }
  }
  function append(action, step, details, at) {
    const event = { at, click: action.click, kind: action.kind, step, elapsed: Math.max(0, at - action.start), ...details };
    recent.push(event);
    if (recent.length > LIMIT) recent.shift();
    if (step === 'failed' || step === 'blocked') {
      frozen = recent.filter(e => e.at >= at - 30000 && e.at <= at);
    }
    publish();
  }
  function begin(kind, context) {
    if (!kinds.has(kind)) return null;
    const id = Symbol();
    const action = { click: ++click, kind, start: now(), details: allowed(context, windowId) };
    if (pending.size >= LIMIT) pending.delete(pending.keys().next().value);
    pending.set(id, action);
    append(action, 'start', action.details, action.start);
    return id;
  }
  function note(id, step, context) {
    const action = pending.get(id);
    if (action && steps.has(step)) append(action, step, allowed(context, windowId), now());
  }
  function finish(id, outcome, context) {
    const action = pending.get(id);
    if (!action || !outcomes.has(outcome)) return;
    pending.delete(id);
    const details = allowed(context, windowId);
    // A reply can describe a different target from the start of the check.
    const base = action.details;
    if (details.cardId && details.cardId !== base.cardId) return append(action, outcome, details, now());
    if (details.bootId && details.bootId !== base.bootId) {
      delete base.projectId;
      delete base.revision;
    }
    if (details.projectId && details.projectId !== base.projectId) delete base.revision;
    append(action, outcome, { ...base, ...details }, now());
  }
  function clear() {
    recent = [];
    frozen = [];
    pending.clear();
    publish();
  }
  return { begin, note, finish, clear,
    read: () => ({ windowId, recent: recent.map(e => ({ ...e })), frozen: frozen.map(e => ({ ...e })), persistent: !!storage }),
    subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); } };
}

let shared;
const trail = () => shared ||= createCardActionTrail();
export const beginCardAction = (kind, context) => trail().begin(kind, context);
export const noteCardAction = (id, step, context) => trail().note(id, step, context);
export const finishCardAction = (id, outcome, context) => trail().finish(id, outcome, context);
export const readCardActionTrail = () => trail().read();
export const subscribeCardActionTrail = listener => trail().subscribe(listener);
export const clearCardActionTrail = () => trail().clear();

function describe(event) {
  const { at, click, kind, step, elapsed, cardId, bootId, projectId, revision, patternId, transport, screen, code } = event;
  return [new Date(at).toISOString(), '#' + click, kind, step, '+' + elapsed + 'ms', screen, transport,
    cardId && 'card ' + cardId, bootId && 'boot ' + bootId, projectId && 'project ' + projectId,
    revision != null && 'rev ' + revision, patternId, code].filter(Boolean).join(' · ');
}

export function formatCardActionTrail(snapshot = readCardActionTrail()) {
  const recent = restore(snapshot.recent);
  const frozen = restore(snapshot.frozen);
  const lines = ['Lightweaver · Window ' + (validLabel(snapshot.windowId) ? snapshot.windowId : 'unknown')];
  const failure = frozen.at(-1);
  if (failure) lines.push('Last issue · preceding 30 seconds', ...frozen.map(describe));
  const later = failure ? recent.slice(recent.findLastIndex(e => e.click === failure.click && e.step === failure.step) + 1) : recent;
  if (later.length) lines.push(failure ? 'Since then' : 'Recent actions', ...later.map(describe));
  return lines.join('\n');
}
