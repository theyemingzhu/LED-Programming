// Pairing can replace the setup action with the playback screen. Keep
// keyboard users on the next visible action when their opener disappears.
const SETUP_FOCUS_TARGETS = ['play-patterns', 'installed-control-open', 'setup-continue-wifi', 'setup-lights-action', 'card-link-status'];

export function canReceiveFocus(element) {
  return typeof element?.focus === 'function' && element.isConnected
    && !element.matches(':disabled, [aria-disabled="true"]') && element.getClientRects().length > 0;
}

export function restoreSetupFocus(opener, doc = document) {
  const focusIsFree = () => !doc.activeElement || doc.activeElement === doc.body || doc.activeElement === doc.documentElement;
  if (!focusIsFree()) return;
  if (opener !== doc.body && canReceiveFocus(opener)) {
    opener.focus();
    return;
  }
  // A successful pair can close while the saved project is still opening.
  // The temporary controls underneath are about to be removed from the DOM.
  const opening = () => doc.querySelector('[data-testid="installed-project-opening"]');
  if (!opening()) return focusCurrentAction(doc);

  const view = doc.defaultView;
  const events = ['keydown', 'pointerdown', 'focusin'];
  const observer = new view.MutationObserver(() => {
    if (!opening()) finish();
  });
  const timer = view.setTimeout(finish, 2500);
  function cancel() {
    observer.disconnect();
    view.clearTimeout(timer);
    view.removeEventListener('blur', cancel);
    for (const type of events) doc.removeEventListener(type, cancel, true);
  }
  function finish() {
    cancel();
    if (focusIsFree()) focusCurrentAction(doc);
  }
  for (const type of events) doc.addEventListener(type, cancel, true);
  view.addEventListener('blur', cancel);
  observer.observe(doc.body, { childList: true, subtree: true });
}

function focusCurrentAction(doc) {
  for (const testId of SETUP_FOCUS_TARGETS) {
    const next = [...doc.querySelectorAll(`[data-testid="${testId}"]`)].find(canReceiveFocus);
    if (next) {
      next.focus();
      return;
    }
  }
}
