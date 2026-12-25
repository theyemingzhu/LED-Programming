// The planned song of this Stage visit: its parts, the look of each, and the
// player. In-session only, like Paint live's store: the file is never uploaded
// or saved. The same <audio> element is heard in the room and by Music.
import { useSyncExternalStore } from 'react';
import { createBeatDetector } from '../../lib/beatDetector.js';
import { createLiveAudioBands } from '../../lib/liveAudioBands.js';
import { assignLooks, planSong, songEnvelope } from '../../lib/stageSong.js';
import { partIndexAt } from '../../lib/stageSongShow.js';
import { pushSoundLevels, setSoundSource } from '../../lib/soundLevelStore.js';
import { soundSource } from '../../lib/soundSourceControl.js';
import { lightInput } from '../../lib/lightInputs.js';
import { feedSong, setSongHeard } from './musicDriver.js';
import { playPad } from './StagePads.jsx';

const UNREADABLE = 'This browser could not read that file. Choose an MP3, M4A or WAV.';
const NONE = Object.freeze({ name: '', plan: null, looks: {}, playing: false, time: 0, selected: null, busy: false, error: '' });
let state = NONE;
const listeners = new Set();
const set = patch => { state = { ...state, ...patch }; listeners.forEach(listener => listener()); };
const subscribe = listener => { listeners.add(listener); return () => listeners.delete(listener); };
export const getSong = () => state;
export const useSong = () => useSyncExternalStore(subscribe, getSong, getSong);

let element = null;
let url = '';
let engine = null;
let visit = 0; // closing while a file is still being read drops it

function release() {
  engine?.stop();
  engine = null;
  if (element) {
    element.pause();
    element.removeAttribute('src');
    element = null;
  }
  if (url) URL.revokeObjectURL(url);
  url = '';
  setSongHeard(false);
}

export function closeSong() {
  visit += 1;
  release();
  state = NONE;
  listeners.forEach(listener => listener());
}

/** Read the file, find its parts and give each a look. `lookIds` in pad order. */
export async function planShow(file, lookIds) {
  closeSong();
  const mine = visit;
  set({ busy: true });
  let context = null;
  try {
    const Ctor = window.AudioContext || window.webkitAudioContext;
    context = new Ctor();
    const audio = await context.decodeAudioData(await file.arrayBuffer());
    const mono = new Float32Array(audio.length);
    for (let channel = 0; channel < audio.numberOfChannels; channel += 1) {
      const data = audio.getChannelData(channel);
      for (let i = 0; i < mono.length; i += 1) mono[i] += data[i] / audio.numberOfChannels;
    }
    const plan = planSong(songEnvelope(mono, audio.sampleRate));
    if (mine !== visit) return;
    if (!plan.parts.length) throw new Error('empty');
    plan.durationS = audio.duration;
    plan.parts[plan.parts.length - 1].endS = audio.duration;
    url = URL.createObjectURL(file);
    element = new Audio(url);
    element.preload = 'auto';
    element.addEventListener('timeupdate', () => set({ time: element?.currentTime || 0 }));
    element.addEventListener('ended', () => pauseSong());
    set({ busy: false, name: file.name, plan, looks: assignLooks(plan, lookIds) });
  } catch {
    if (mine === visit) set({ busy: false, error: UNREADABLE });
  } finally {
    context?.close?.().catch(() => {});
  }
}

function listen() {
  if (engine) return;
  const detector = createBeatDetector();
  let last = null;
  const player = element;
  engine = createLiveAudioBands({
    AudioContextCtor: window.AudioContext || window.webkitAudioContext,
    openInput: async context => {
      const source = context.createMediaElementSource(player);
      source.connect(context.destination);
      return { source };
    },
    onBands: bands => {
      const at = performance.now() / 1000;
      const step = detector.step(bands.bass, at, last === null ? 0 : at - last);
      last = at;
      feedSong(bands, step.kick);
      // The looks hear the song through the same levels as any other input.
      if (state.playing) pushSoundLevels({ bass: Math.max(bands.bass, step.kick), mid: bands.mid, hi: bands.hi, ...(Number.isInteger(bands.note) ? { note: bands.note } : {}) });
    },
  });
  // Made in the tap that pressed Play, so the browser lets it sound.
  void engine.start();
}

export function playSong() {
  if (!element) return;
  if (element.ended) element.currentTime = 0;
  listen();
  setSongHeard(true);
  setSoundSource({ kind: 'mic' });
  element.play().catch(() => pauseSong());
  set({ playing: true, time: element.currentTime, error: '' });
}

export function pauseSong() {
  element?.pause();
  setSongHeard(false);
  // Back to the chosen input, or to rest when nothing else listens.
  if (state.playing && !lightInput(soundSource.getState().mode)) setSoundSource({ kind: null });
  if (state.playing) set({ playing: false });
}

export const selectPart = index => set({ selected: state.selected === index ? null : index });

/** A pad tapped while a part is selected gives that part the look. True when the tap was taken. */
export function pickSongLook(columnId, grouping, update) {
  const index = state.selected;
  if (index === null || !state.plan) return false;
  set({ looks: { ...state.looks, [index]: columnId }, selected: null });
  if (partIndexAt(state.plan, state.time) === index) playPad(update, grouping, columnId);
  return true;
}
