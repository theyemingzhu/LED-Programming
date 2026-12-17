import { useMemo } from 'react';
import { physicalStrips } from '../../../lib/stripTwins.js';
import { useProject } from '../../../state/ProjectContext.jsx';
import { LED_MAP_FORMATS, download, ledMapPixels } from '../../../lib/export.js';

// The LED map for other software: where each LED sits on the artwork, by the
// number the card gives it. WLED, Pixelblaze-style mappers, FastLED sketches
// and spreadsheets each want a different file, so each format is one button.
// The numbers follow the wiring when it compiles, so the file matches the
// card; before any wiring exists they follow the drawing order, and the
// summary says which.

const DOWNLOAD_ICON = (
  <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
    <path d="M8 2.5v8M4.5 7 8 10.5 11.5 7M3 13.5h10"/>
  </svg>
);

function describe(format) {
  return `${format.hint} (${format.key === 'wled' ? format.filename : format.filename.split('.').pop()})`;
}

function fileStem(projectName) {
  const stem = String(projectName || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return stem ? `${stem}-` : '';
}

export function LedMapExport({ state }) {
  const strips = physicalStrips(state.strips);
  const { compiledWiring, projectName } = useProject();
  const map = useMemo(() => ledMapPixels(compiledWiring, strips), [compiledWiring, strips]);
  if (!map.pixels.length) return null;

  const save = format => {
    // ledmap.json keeps its exact name: WLED looks the file up by it.
    const filename = format.key === 'wled' ? format.filename : `${fileStem(projectName)}${format.filename}`;
    download(format.make(map.pixels), filename, format.mime);
  };

  return (
    <details className="lwbs lwbs-sheet lwbs-summary lw-ledmap" data-testid="led-map-export">
      <summary className="panel-head">
        <span className="ttl">LED map</span>
        <span className="meta" data-testid="led-map-order">
          {map.pixels.length} LEDs · {map.order === 'wiring' ? 'wire order' : 'drawing order'}
        </span>
      </summary>
      <div className="lw-ledmap-formats" role="group" aria-label="Download the LED map">
        {LED_MAP_FORMATS.map(format => (
          <button key={format.key} type="button" className="btn"
                  data-testid={`led-map-${format.key}`}
                  title={describe(format)}
                  data-tooltip={describe(format)}
                  onClick={() => save(format)}>
            {DOWNLOAD_ICON}{format.label}
          </button>
        ))}
      </div>
      {map.order === 'drawing' && (
        <p className="lwbs-note" data-testid="led-map-unwired">
          No wiring yet, so LEDs are numbered in the order they were drawn.
        </p>
      )}
    </details>
  );
}
