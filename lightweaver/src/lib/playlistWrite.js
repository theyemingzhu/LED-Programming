// How a playlist is written into the standalone controller. The Playlist
// screen and the Timeline both write through these, so the two can never store
// the same Moments two ways. Pure: each takes the previous controller.

import { derivePlaylistLookIds } from './cardPlaylist.js';

/** The controller with `normalized` as its playlist; the dial's cycle follows, as every playlist write does. */
export function controllerWithPlaylist(prev, normalized, nextLooks = null) {
  const current = prev || {};
  return {
    ...current,
    ...(nextLooks ? { looks: nextLooks } : {}),
    playlist: normalized,
    controls: {
      ...(current.controls || {}),
      encoder: {
        ...(current.controls?.encoder || {}),
        patternCycleIds: derivePlaylistLookIds(normalized),
      },
    },
  };
}

/** The controller with some of `controls.playlist` changed ({ enabled, fadeMs, end }). `end: 'repeat'` removes the key. */
export function controllerWithPlaylistControls(prev, patch = {}) {
  const current = prev || {};
  const next = { ...(current.controls?.playlist || {}), ...patch };
  if (next.end === 'repeat' || next.end === undefined) delete next.end;
  return { ...current, controls: { ...(current.controls || {}), playlist: next } };
}
