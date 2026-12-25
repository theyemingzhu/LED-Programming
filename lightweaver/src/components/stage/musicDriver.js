// The one set of ears for Stage's Music: it hears the chosen input, or the
// planned song while that plays, and turns it into light (lib/stageMusic.js).
import { createStageMusic, WARM_PALETTE } from '../../lib/stageMusic.js';

const music = createStageMusic();
let palette = WARM_PALETTE;
let songPlaying = false;

const clock = () => performance.now();
const feed = (bands, kick) => music.feed(clock(), { bass: bands.bass, mid: bands.mid, hi: bands.hi, kick, note: null });

/** The input's levels. Ignored while the song plays: the song is heard directly. */
export const feedInput = (bands, kick) => { if (!songPlaying) feed(bands, kick); };
export const feedSong = (bands, kick) => { if (songPlaying) feed(bands, kick); };
export const setSongHeard = on => { songPlaying = on; };

// The place to swap in soundMotion's motionAt (lib/soundMotion.js) when it lands:
// same arguments, [[r, g, b]] per place or null.
export const musicLight = (places, nowMs) => music.render(places, nowMs, palette);

export const musicLevels = () => music.levels();
export const setMusicStrength = value => music.setStrength(value);
export const setMusicPalette = colours => { palette = colours.length ? colours : WARM_PALETTE; };
