// How long a quiet move (a fold, a panel sliding to its place) takes, in ms: the --dur-quiet token,
// or 0 when the person asked their computer for less motion.
const FALLBACK_MS = 160;
export function quietMs() {
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return 0;
  const ms = parseFloat(window.getComputedStyle(document.documentElement).getPropertyValue('--dur-quiet'));
  return Number.isFinite(ms) ? ms : FALLBACK_MS;
}
