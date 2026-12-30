import { useCallback, useMemo, useState } from 'react';
import { useProject } from '../../../state/ProjectContext.jsx';
import { normalizePatchBoard } from '../../../lib/patchBoard.js';
import { deriveSectionTargets, normalizeSavedLooks, saveCurrentLookToController } from '../../../lib/sectionLookModel.js';
import { getCardPatternById } from '../../../lib/cardPatternBank.js';
import { normalizeCardVisualLook } from '../../../lib/cardVisualLook.js';
import { MAX_TIMELINE_FADE_MS, makeComboPlaylistItem, normalizeCardPlaylist, normalizePlaylistTiming } from '../../../lib/cardPlaylist.js';
import { stampArrangement } from '../../../lib/playlistArrangements.js';
import { controllerWithPlaylist } from '../../../lib/playlistWrite.js';
import { connectedCardTableLimits } from '../../../lib/cardCapabilityEvidence.js';
import { LwIcon } from '../../icons/lwIcons.jsx';
import { MenuHead, MenuItem, PopMenu } from './TimelineMenus.jsx';
import { useTimelineStore } from './useTimelineStore.js';

const sectionIsOff = section => !section?.patternId || section.patternId === 'blackout' || section.patternId === 'off'
  || Number(section.look?.brightness) === 0;

/**
 * The sections a cue can light, and `add` to make its Moment. A "section cue" is a Moment that lights one named section of the piece and keeps
 * the others dark. It was the Playlist screen's "Add section cue" form; the
 * choice of section is now a small menu beside the plus button.
 */
export function useSectionCues(onAdded) {
  const store = useTimelineStore();
  const {
    strips, patchBoard, wiring, compiledWiring, layoutSymmetry, sidesMirrored, sectionTargets,
    standaloneController, setStandaloneController, layoutGroupings,
  } = useProject();
  const [message, setMessage] = useState('');
  const liveSidesMirrored = sidesMirrored !== false;
  const board = useMemo(() => normalizePatchBoard(patchBoard, strips), [patchBoard, strips]);
  const targets = useMemo(() => {
    const all = layoutSymmetry
      ? deriveSectionTargets({ strips, patchBoard: board, wiring, compiledWiring, symmetry: layoutSymmetry, sidesMirrored: !liveSidesMirrored, defaultLook: standaloneController?.defaultLook })
      : sectionTargets;
    return (liveSidesMirrored ? all : sectionTargets).filter(target => target.kind === 'section' && target.pixelCount > 0);
  }, [board, compiledWiring, layoutSymmetry, liveSidesMirrored, sectionTargets, standaloneController?.defaultLook, strips, wiring]);
  const add = target => {
    const limits = connectedCardTableLimits();
    const timing = normalizePlaylistTiming(standaloneController?.controls?.playlist, { maxFadeMs: MAX_TIMELINE_FADE_MS });
    const list = store.implicit ? [] : store.playlist;
    const limit = timing.enabled ? limits.playlistEntries : limits.looks;
    if (list.filter(entry => entry.enabled !== false).length >= limit) {
      setMessage(`Remove a Moment before adding another. This card plays ${limit}.`);
      return;
    }
    const fallback = normalizeCardVisualLook();
    const dark = { ...fallback, brightness: 0 };
    const current = target.look;
    const lit = sectionIsOff({ patternId: current?.patternId, look: current }) || !getCardPatternById(current?.patternId) ? fallback : current;
    try {
      // Save the look and its Moment together without selecting the new look or changing the artwork's own section looks.
      const next = saveCurrentLookToController(standaloneController, {
        label: target.label,
        defaultLook: dark,
        targets: targets.map(item => ({ ...item, look: item.id === target.id ? lit : dark })),
        sidesMirrored: false,
      });
      const item = stampArrangement(makeComboPlaylistItem(next.looks.at(-1)), store.arrangements, layoutGroupings);
      const sequenceAssets = (standaloneController?.sequenceAssets || []).filter(asset => asset?.mediaRef?.kind === 'indexeddb-sha256' && asset.mediaRef.sha256 === asset?.manifest?.lwseqSha256);
      const normalized = normalizeCardPlaylist([...list, item], {
        savedLooks: normalizeSavedLooks(next.looks), sequenceAssets, allowEmpty: true,
        groupingIds: store.arrangements.groupings.map(grouping => grouping.id), groupings: store.arrangements,
      });
      const result = setStandaloneController(prev => controllerWithPlaylist(prev, normalized, next.looks));
      if (result?.ok === false) throw new Error('Check this project’s wiring before adding the cue.');
      // ProjectContext saves the committed edit, including on pagehide.
      // A flush from this closing menu still holds the pre-cue playlist
      // and can cancel the new draft's save.
      setMessage('');
      onAdded?.();
    } catch (error) {
      setMessage(error.message);
    }
  };

  return { targets, add, message };
}

export function SectionCueMenu({ at, onClose }) {
  const { targets, add, message } = useSectionCues(onClose);
  return (
    <PopMenu at={at} label="Add a section cue" testId="timeline-section-cue-menu" onClose={onClose}>
      <MenuHead>Light only</MenuHead>
      {targets.map(target => (
        <MenuItem key={target.id} testId={`timeline-section-cue-${target.id}`} onClick={() => add(target)}>{target.label}</MenuItem>
      ))}
      {message && <p className="tl-note">{message}</p>}
    </PopMenu>
  );
}

export function SectionCueButton() {
  const [menu, setMenu] = useState(null);
  const close = useCallback(() => setMenu(null), []);
  const { targets } = useSectionCues();
  if (!targets.length) return null;
  return (
    <>
      <button type="button" className="tl-btn" aria-haspopup="menu" aria-label="Add a section cue" title="Add a Moment that lights only one section"
              data-testid="timeline-section-cue" onClick={event => { const box = event.currentTarget.getBoundingClientRect(); setMenu({ x: box.left, y: box.bottom }); }}>
        <LwIcon name="section" size={16}/>
      </button>
      {menu && <SectionCueMenu at={menu} onClose={close}/>}
    </>
  );
}
