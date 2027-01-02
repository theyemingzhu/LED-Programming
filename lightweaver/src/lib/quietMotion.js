// How long a quiet move (a fold, a panel sliding to its place) takes, in ms: the --dur-quiet token,
// or 0 when the person asked their computer for less motion.
const FALLBACK_MS = 160;
export function quietMs() {
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return 0;
  // Production CSS may shorten 160ms to .16s. The caller always needs ms.
  const token = window.getComputedStyle(document.documentElement).getPropertyValue('--dur-quiet').trim();
  const value = parseFloat(token);
  if (!Number.isFinite(value)) return FALLBACK_MS;
  return token.endsWith('s') && !token.endsWith('ms') ? value * 1000 : value;
}
