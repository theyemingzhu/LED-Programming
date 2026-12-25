// The one set of ears for Stage's Music: it hears the chosen input, or the
// planned song while that plays, and turns it into light (lib/stageMusic.js).
import { createStageMusic } from '../../lib/stageMusic.js';

const music = createStageMusic();
let songPlaying = false;

const clock = () => performance.now();
const feed = (bands, kick) => music.feed(clock(), { bass: bands.bass, mid: bands.mid, hi: bands.hi, kick, note: null });

/** The input's levels. Ignored while the song plays: the song is heard directly. */
export const feedInput = (bands, kick) => { if (!songPlaying) feed(bands, kick); };
export const feedSong = (bands, kick) => { if (songPlaying) feed(bands, kick); };
export const setSongHeard = on => { songPlaying = on; };

// The light itself comes from the looks answering sound (lib/stageReact.js and
// lib/soundMotion.js). This file only keeps the panel's four meters moving.
export const musicLevels = () => music.levels();
