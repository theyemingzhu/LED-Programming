import { isOverlayMediaFile } from '../../../lib/overlayMediaLoad.js';
import { useState, useRef, useCallback, useLayoutEffect, useMemo, useSyncExternalStore } from 'react';
import { parseLayoutSvg } from '../../../lib/parseLayoutSvg.js';
import { normalizePatchBoard } from '../../../lib/patchBoard.js';
import { isCardPlaceholderStrip } from '../../../lib/cardPlaceholderStrip.js';
import { getCardLinkState, subscribeCardLink } from '../../../lib/cardLink.js';
import { cardSwitchPending } from '../../../lib/cardSwitch.js';
import { layoutArtworkInput } from '../../../lib/editorControl.js';
import { chooseSvgFile, connectedSvgArtwork, readSvgConnection, sameSvg, svgImportTarget } from '../../../lib/reconnectSvg.js';
import { mapperStripsToLayout, readMapperProject } from '../../../lib/mapperImport.js';
import { useOptionalCloudLibrary } from '../../../state/CloudLibraryContext.jsx';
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
    layerGroups, layerOrder, setLayerGroups, setLayerOrder, setWoodStack,
    setSectionFamilies,
    setPatchBoard, wiring, mapArtworkStrips,
    pushLayoutHistory,
    clearLayoutSelection,
    colorIdxRef,
  } = ctx;

  const { resetView, setDrawMode, setWaypoints, showNote } = deps;

  const [error, setError]       = useState(null);
  const [dragOver, setDragOver] = useState(false);
  const fileRef = useRef(null);
  const { replaceLayoutGeometry, serializeProject, projectLifecycle, isProjectLifecycleMarkerCurrent, origin } = useProject();
  const library = useOptionalCloudLibrary();
  const link = useSyncExternalStore(subscribeCardLink, getCardLinkState, getCardLinkState);
  const partial = useMemo(() => origin?.kind === 'card-partial' && !svgText && !layers.length && strips.length
    ? serializeProject() : null, [origin, svgText, layers, strips, serializeProject]);
  const target = useMemo(() => svgImportTarget(library, link, partial), [library, link, partial]);
  const latestLibrary = useRef(library);
  const active = useRef(null);
  const picker = useRef(null);
  useLayoutEffect(() => { latestLibrary.current = library; }, [library]);
  useLayoutEffect(() => () => { active.current = null; }, []);

  const beginImport = useCallback(() => {
    chooseSvgFile(partial);
    const marker = { generation: projectLifecycle.generation, revision: projectLifecycle.editedRevision };
    const token = {};
    active.current = token;
    const current = () => {
      if (active.current !== token) return false;
      if (!isProjectLifecycleMarkerCurrent(marker) || cardSwitchPending()
        || svgImportTarget(latestLibrary.current, getCardLinkState(), partial).key !== target.key) {
        active.current = null;
        showNote('The project, card or account changed. Check the open project and try again.');
        return false;
      }
      return true;
    };
    return { partial, target, library, token, current };
  }, [projectLifecycle, partial, target, library, isProjectLifecycleMarkerCurrent, showNote]);

  // Capture before the native file chooser opens. A second chooser, even
  // when cancelled, supersedes any earlier read. Drops start their own read.
  useLayoutEffect(() => {
    const input = fileRef.current;
    const open = () => { picker.current = beginImport(); };
    const cancel = () => {
      if (active.current === picker.current?.token) active.current = null;
      picker.current = null;
    };
    input?.addEventListener('click', open);
    input?.addEventListener('cancel', cancel);
    return () => {
      input?.removeEventListener('click', open);
      input?.removeEventListener('cancel', cancel);
    };
  }, [beginImport]);

  // Artwork from SVG text: measured into layers, replacing the artwork. With
  // `forStrips`, the caller brings its own strips and has already asked.
  const processSvgText = useCallback(async (text, request, { forStrips = false } = {}) => {
    if (!forStrips && sameSvg(svgText, text) && strips.some(strip => !isCardPlaceholderStrip(strip))) {
      resetView();
      showNote('This SVG is already loaded. Strip connections kept.');
      return true;
    }
    const parsed = parseLayoutSvg(text);
    if (parsed.error) { setError(parsed.error); return false; }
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
    let drawing;
    if (keepCardStrips && request.target.record) {
      showNote('Checking saved strip positions…');
      drawing = await readSvgConnection(request, text);
    }
    if (!request.current()) return false;
    if (keepCardStrips && !request.artworkOnly()) {
      showNote('The editor changed while opening the SVG. Check the drawing and try again.');
      return false;
    }
    const artwork = connectedSvgArtwork(parsed, request.partial?.layout, drawing);
    colorIdxRef.current = artwork.layers.length;
    pushLayoutHistory();
    setViewBox(artwork.viewBox);
    setPxPerMm(artwork.pxPerMm);
    setSvgText(text);
    setLayers(artwork.layers);
    if (!keepCardStrips) {
      setStrips([]);
      setPatchBoard(normalizePatchBoard(null, []));
      setSectionFamilies([]);
      setHidden({});
      setLayerGroups([]);
      setLayerOrder(artwork.layerOrder);
    } else {
      // Strip groups can carry the card's section ranges and saved looks.
      const groups = layerGroups.filter(group => group.type === 'strip');
      setLayerGroups(groups);
      setLayerOrder(drawing ? artwork.layerOrder : [...layerOrder.filter(item => item.type === 'strip' ||
        (item.type === 'group' && groups.some(group => group.groupId === item.id))), ...artwork.layerOrder]);
    }
    setEditCounts({});
    setWoodStack(null);
    if (keepCardStrips) {
      // The regular scale/count setters reopen verified wiring. Both ways of
      // loading under the card's strips leave every original wire unchanged.
      mapArtworkStrips(drawing?.strips || strips, wiring, { history: false });
      showNote(drawing
        ? 'Reconnected ' + strips.length + (strips.length === 1 ? ' strip' : ' strips') + ' to the SVG. Wiring unchanged.'
        : 'SVG loaded. No exact placement found. Use Wiring to place your strips.', { undo: true });
    }
    clearLayoutSelection();
    setDrawMode(false);
    setWaypoints([]);
    if (!forStrips) resetView();
    return true;
  }, [strips, layers, svgText, starterLayoutActive, pushLayoutHistory, setPatchBoard, clearLayoutSelection,
    layerGroups, layerOrder, mapArtworkStrips, wiring, showNote, resetView]);

  // A Mapper save: its artwork (when it has one) and its paths, as one change.
  const processMapperFile = useCallback(async (text, request) => {
    const read = readMapperProject(text);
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
      const applied = await processSvgText(mapper.svgSource, request, { forStrips: true });
      if (!applied) return;
    } else {
      pushLayoutHistory();
    }
    setSectionFamilies([]);
    replaceLayoutGeometry(next);
    clearLayoutSelection();
    resetView();
  }, [svgText, layers, starterLayoutActive, strips, processSvgText, pushLayoutHistory, replaceLayoutGeometry, clearLayoutSelection, resetView]);

  // ── File processing (shared by button + drag-drop) ─────────────────────────
  const processFile = useCallback(async (file, request = beginImport()) => {
    setError(null);
    const mapper = file.name.toLowerCase().endsWith('.json');
    request.artworkOnly = layoutArtworkInput();
    if (!mapper && !file.name.toLowerCase().endsWith('.svg')) {
      setError('Choose an .svg file (in Illustrator: File, Export As, SVG) or a Mapper save (.json).');
      return;
    }
    let text;
    try { text = await file.text(); }
    catch {
      if (request.current()) setError('Studio could not read this file. Choose the file again.');
      return;
    }
    if (!request.current()) return;
    if (mapper) await processMapperFile(text, request);
    else await processSvgText(text, request);
  }, [beginImport, processSvgText, processMapperFile]);

  const handleFile = async (e) => {
    const file = e.target.files[0];
    const request = picker.current || beginImport();
    picker.current = null;
    if (!file) { active.current = null; return; }
    e.target.value = '';
    await processFile(file, request);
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
