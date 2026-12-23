// The Lightweaver mark, drawn once: the app icon's stepped hexagon, lit from the
// middle. The top bar, the player and the loader all use this one drawing;
// index.html repeats the three paths because it paints before any script runs.
export const BRAND_PATHS = [
  'M12 1.4 21.2 6.7v10.6L12 22.6 2.8 17.3V6.7zm0 2.3L4.8 7.85v8.3L12 20.3l7.2-4.15v-8.3z',
  'M12 5.7 17.45 8.85v6.3L12 18.3 6.55 15.15v-6.3zm0 2L8.3 9.85v4.3L12 16.3l3.7-2.15v-4.3z',
  'M12 9.3 14.35 10.65v2.7L12 14.7 9.65 13.35v-2.7z',
];

export function BrandMark({ className = 'lw-mark' }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
      {[...BRAND_PATHS].reverse().map(d => <path key={d} d={d} fillRule="evenodd" />)}
    </svg>
  );
}
