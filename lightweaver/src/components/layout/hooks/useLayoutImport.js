import { isOverlayMediaFile } from '../../../lib/overlayMediaLoad.js';
import { useState, useRef, useCallback } from 'react';
import {
  getPxPerMm,
  measureLayers,
} from '../../../lib/layoutGeometry.js';
import { normalizePatchBoard } from '../../../lib/patchBoard.js';
import { prepareSvgDocumentForImport } from '../../../lib/svgImportGeometry.js';
import { isCardPlaceholderStrip } from '../../../lib/cardPlaceholderStrip.js';
import { mapperStripsToLayout, readMapperProject } from '../../../lib/mapperImport.js';
import { useProject } from '../../../state/ProjectContext.jsx';

// SVG artwork import from the file picker or canvas drop.
// `ctx` is the shared layout bundle; view-state resets flow in via `deps`.
export function useLayoutImport(ctx, deps) {
  const {
    strips, setStrips,
    layers, setLayers,
    setEditCounts,
    setHidden,
    svgText, setSvgText, starterLayoutActive,
    setViewBox,
    setPxPerMm,
    setLayerGroups, setLayerOrder, setWoodStack,
    setSectionFamilies,
    setPatchBoard,
    pushLayoutHistory,
    clearLayoutSelection,
    colorIdxRef, nextColor,
  } = ctx;

  const { resetView, setDrawMode, setWaypoints } = deps;

  const [error, setError]       = useState(null);
  const [dragOver, setDragOver] = useState(false);
  const fileRef = useRef(null);
  const { replaceLayoutGeometry } = useProject();

  // Artwork from SVG text: measured into layers, replacing the artwork. With
  // `forStrips`, the caller brings its own strips and has already asked.
  const processSvgText = useCallback(async (text, { forStrips = false } = {}) => {
    if (!text.includes('<svg') && !text.includes('<SVG')) {
      setError('This does not appear to be a valid SVG file.');
      return false;
    }
    const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
    const srcSvg = doc.querySelector('svg');
    if (!srcSvg) { setError('Could not parse SVG.'); return; }
    const parseErr = doc.querySelector('parsererror');
    if (parseErr) { setError('SVG parse error: ' + parseErr.textContent.slice(0, 120)); return; }

    const vb = srcSvg.getAttribute('viewBox') || '0 0 640 400';
    const newPxPerMm = getPxPerMm(srcSvg);
    // Bake `<g transform>` and expand `<use>` instancing into plain absolute
    // path geometry BEFORE measuring. `measureLayers`/`shapeToD` read raw
    // geometry attributes and match no `<use>`, so without this a mandala
    // drawn as one wedge plus rotated copies — the normal way a vector editor
    // builds one — imports as a fraction of itself, and any transformed group
    // lands at the wrong coordinates. Mutates `doc` in place; a failure here
    // is non-fatal and simply measures the document exactly as before.
    const prepared = prepareSvgDocumentForImport(doc);
    if (!prepared.ok && prepared.reason) {
      console.warn('[layout import] falling back to unflattened SVG geometry:', prepared.reason);
    }
    if (prepared.warnings?.length) {
      console.warn('[layout import] SVG notes:', prepared.warnings.join(' '));
    }
    // `vb`/`newPxPerMm` were read off the root above and are unaffected by
    // flattening (it never touches viewBox/width/height).
    const parsed = measureLayers(doc);
    if (!parsed.length) {
      setError('No layers found. In Illustrator use File → Export As → SVG (not Save As).');
      return false;
    }
    // Strips that came from the card and have no place yet are the card's own
    // wiring: artwork is loaded under them, and they are then traced onto it.
    const keepCardStrips = !forStrips && strips.length > 0 && strips.every(isCardPlaceholderStrip);
    if (forStrips) {
      // The caller asked already.
    } else if (keepCardStrips) {
      if ((svgText || layers.length) && !window.confirm(
        'Replace the current artwork? The strips from your card and their wiring are kept. Choose Cancel to keep this artwork.',
      )) return false;
    } else if ((svgText || layers.length || (!starterLayoutActive && strips.length)) && !window.confirm(
      'Replace the current artwork and LED strips? This clears the existing layout and its strip connections. Review affected looks before installing again. Choose Cancel to keep this layout.',
    )) return false;
    colorIdxRef.current = 0;
    const newLayers = parsed.map(l => ({ ...l, _color: nextColor(), _emit: 'dir', _angle: 0 }));
    const newLayerOrder = parsed.map(l => ({ type: 'layer', id: l.layerId }));
    pushLayoutHistory();
    setViewBox(vb);
    setPxPerMm(newPxPerMm);
    setSvgText(text);
    setLayers(newLayers);
    if (!keepCardStrips) {
      setStrips([]);
      setPatchBoard(normalizePatchBoard(null, []));
      setSectionFamilies([]);
    }
    setEditCounts({});
    setHidden({});
    setLayerGroups([]);
    setLayerOrder(newLayerOrder);
    setWoodStack(null);
    clearLayoutSelection();
    setDrawMode(false);
    setWaypoints([]);
    if (!forStrips) resetView();
    return true;
  }, [strips, layers, svgText, starterLayoutActive, pushLayoutHistory, setPatchBoard, clearLayoutSelection]);

  // A Mapper save: its artwork (when it has one) and its paths, as one change.
  const processMapperFile = useCallback(async (file) => {
    const read = readMapperProject(await file.text());
    if (!read.ok) { setError(read.reason); return; }
    const mapper = read.project;
    let next;
    try { next = mapperStripsToLayout(mapper.strips, []); }
    catch (cause) { setError(cause.message); return; }
    const hasWork = svgText || layers.length || (!starterLayoutActive && strips.length);
    if (hasWork && !window.confirm(
      `Replace the current layout with this Mapper design (${next.length} path${next.length === 1 ? '' : 's'})? The strips here and their wiring are cleared. Choose Cancel to keep this layout.`,
    )) return;
    if (mapper.svgSource) {
      const applied = await processSvgText(mapper.svgSource, { forStrips: true });
      if (!applied) return;
    } else {
      pushLayoutHistory();
    }
    setSectionFamilies([]);
    replaceLayoutGeometry(next);
    clearLayoutSelection();
    resetView();
  }, [svgText, layers, starterLayoutActive, strips, processSvgText, pushLayoutHistory, replaceLayoutGeometry, clearLayoutSelection]); // eslint-disable-line react-hooks/exhaustive-deps // eslint-disable-line react-hooks/exhaustive-deps

  // ── File processing (shared by button + drag-drop) ─────────────────────────
  const processFile = useCallback(async (file) => {
    setError(null);
    if (file.name.toLowerCase().endsWith('.json')) {
      await processMapperFile(file);
      return;
    }
    if (!file.name.toLowerCase().endsWith('.svg')) {
      setError('Choose an .svg file (in Illustrator: File, Export As, SVG) or a Mapper save (.json).');
      return;
    }
    await processSvgText(await file.text());
  }, [processSvgText, processMapperFile]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleFile = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    e.target.value = '';
    await processFile(file);
  };

  const handleDragOver = (e) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    setDragOver(true);
  };
  const handleDragLeave = (e) => {
    if (!e.currentTarget.contains(e.relatedTarget)) setDragOver(false);
  };
  const handleDrop = async (e) => {
    e.preventDefault();
    setDragOver(false);
    const files = [...e.dataTransfer.files];
    const file = files[0];
    // A video or a GIF dropped on the artwork is an overlay: the Layers panel loads it.
    const clips = files.filter(isOverlayMediaFile);
    if (clips.length) {
      const asked = new CustomEvent('lw:overlay-files', { cancelable: true, detail: { files: clips } });
      if (!window.dispatchEvent(asked)) return;
      setError('Open Arrange first, then drop the video on the artwork.');
      return;
    }
    if (file) await processFile(file);
  };

  return {
    error, setError,
    dragOver,
    fileRef,
    processFile,
    handleFile,
    handleDragOver,
    handleDragLeave,
    handleDrop,
  };
}
