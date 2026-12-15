// Retired 15 Dec 2026: #screen=mapper now opens Layout (lib/studioRoute.js), and
// Layout reads Mapper saves itself (lib/mapperImport.js). Kept for the standalone
// led-art-mapper tool and in case the embedded screen is ever wanted again.
import React, { useRef, useState } from 'react';
import { useProject } from '../state/ProjectContext.jsx';
import { mapperStripsToLayout, readMapperProject } from '../lib/mapperImport.js';
import './MapperScreen.css';
export default function MapperScreen() {
  const project = useProject();
  const frameRef = useRef(null);
  const [pending, setPending] = useState(null);
  const [error, setError] = useState('');
  React.useEffect(() => {
    const review = event => {
      if (event.source !== frameRef.current?.contentWindow || event.origin !== location.origin || event.data?.type !== 'lw-mapper-review') return;
      setError('');
      const read = readMapperProject(event.data.project);
      if (!read.ok) { setError(read.reason === 'This Mapper file has no paths.' ? 'Draw or import at least one mapped path first.' : read.reason); return; }
      setPending(read.project);
    };
    window.addEventListener('message', review);
    return () => window.removeEventListener('message', review);
  }, []);
  const artworkConflict = pending?.svgSource && project.svgText && !project.starterPending && pending.svgSource !== project.svgText;
  function addPaths() {
    if (!pending || artworkConflict) return;
    try {
      const strips = mapperStripsToLayout(pending.strips, project.starterPending ? [] : project.strips);
      project.pushLayoutHistory();
      project.replaceLayoutGeometry(strips);
      if (pending.svgSource && (!project.svgText || project.starterPending)) {
        project.setSvgText(pending.svgSource);
        const svg = new DOMParser().parseFromString(pending.svgSource, 'image/svg+xml').documentElement;
        project.setViewBox(svg.getAttribute('viewBox') || '0 0 640 400');
      }
      location.hash = '#screen=layout';
    } catch (error) { setError(error.message); }
  }
  return <section className="mapper-workspace" data-testid="mapper-workspace">
    <div className="mapper-heading"><a className="btn" href="#screen=layout">Back to Layout</a><p>Map paths and preview effects. Mapper saves keep their original format; add reviewed geometry to Studio.</p></div>
    {pending && <div className="mapper-handoff" data-testid="mapper-handoff-review">
      <span>{pending.strips.length} path{pending.strips.length === 1 ? '' : 's'} · {pending.strips.reduce((sum, strip) => sum + strip.pixelCount, 0)} LEDs. Effects stay in the saved Mapper project.</span>
      {artworkConflict && <span role="alert">This layout has different artwork. Start a new Studio project to keep both originals.</span>}
      <button className="btn" onClick={addPaths} disabled={Boolean(artworkConflict)}>Add to Layout</button><button className="btn" onClick={() => setPending(null)}>Cancel</button>
    </div>}
    {error && <p role="alert">{error}</p>}
    <iframe ref={frameRef} title="LED Mapper" src="/mapper.html" allow="serial 'none'; usb 'none'" />
  </section>;
}
