import { cardSwitchPending, subscribeCardSwitch } from './cardSwitch.js';

// Even a read can replace the active writer's permission on older cards.
// Defer only an automatic lookup, never an owner's action or its readback.
export function whenPickupVisible(start, page = globalThis.document) {
  const ready = () => !page?.hidden && !page?.prerendering
    && page?.visibilityState !== 'hidden' && page?.visibilityState !== 'prerender';
  if (ready() && !cardSwitchPending()) {
    start();
    return;
  }
  let unsubscribe;
  const cancel = () => {
    unsubscribe?.();
    page?.removeEventListener('visibilitychange', resume);
    page?.removeEventListener('prerenderingchange', resume);
  };
  const resume = () => {
    if (!ready()) return;
    // The foreground action may have started a switch before React commits.
    // Wait for its outcome, then let the caller recheck the original target.
    if (cardSwitchPending()) {
      unsubscribe ??= subscribeCardSwitch(resume);
      return;
    }
    cancel();
    start();
  };
  page?.addEventListener('visibilitychange', resume);
  page?.addEventListener('prerenderingchange', resume);
  if (ready()) resume();
  return cancel;
}
