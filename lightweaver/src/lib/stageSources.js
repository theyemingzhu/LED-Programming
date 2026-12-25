// Stage's sources: what is playing the piece while an artist performs. Pure.
//
// State { on: { hands, music, voice, room, breath }, panel, say }
//   panel   the source whose side panel shows, or null (Hands has none)
//   say     one sentence when a rule switched something off, else ''
// Rules: Hands is always on. Music and Room never run together (both listen to
// the microphone). Breath is the only thing meant to change brightness, so it
// switches Music and Room off, and either of them switches Breath off. Voice
// is independent.

export const STAGE_SOURCES = Object.freeze([
  Object.freeze({ id: 'hands', name: 'Hands' }),
  Object.freeze({ id: 'music', name: 'Music' }),
  Object.freeze({ id: 'voice', name: 'Voice' }),
  Object.freeze({ id: 'room', name: 'Room' }),
  Object.freeze({ id: 'breath', name: 'Breath' }),
]);

export const initialStageSources = () => ({
  on: { hands: true, music: false, voice: false, room: false, breath: false },
  panel: null,
  say: '',
});

const nameOf = id => STAGE_SOURCES.find(source => source.id === id)?.name || id;

const CLASHES = Object.freeze({ music: ['room', 'breath'], room: ['music', 'breath'], breath: ['music', 'room'] });

function reasonFor(turnedOn, off) {
  const names = off.map(nameOf).join(' and ');
  const was = off.length > 1 ? 'were' : 'was';
  if (turnedOn === 'breath') return `${names} ${was} switched off, because Breath is the only thing that should change brightness.`;
  if (off.length === 1 && off[0] === 'breath') return `Breath was switched off, because ${nameOf(turnedOn)} would change the brightness too.`;
  return `${names} ${was} switched off, because ${nameOf(turnedOn)} listens to the same microphone.`;
}

export function reduceStageSources(state, action) {
  const id = action?.id ?? null;
  const known = STAGE_SOURCES.some(source => source.id === id);
  if (action?.type === 'panel') {
    // Show the panel of a source that is on; anything else closes the panel.
    const panel = known && id !== 'hands' && state.on[id] ? id : null;
    return { ...state, panel, say: '' };
  }
  if (action?.type !== 'toggle' || !known) return state;
  // Hands cannot be turned off; tapping it puts the other panel away.
  if (id === 'hands') return { ...state, panel: null, say: '' };
  if (!state.on[id]) {
    const off = (CLASHES[id] || []).filter(other => state.on[other]);
    const on = { ...state.on, [id]: true };
    for (const other of off) on[other] = false;
    return { on, panel: id, say: off.length ? reasonFor(id, off) : '' };
  }
  if (state.panel !== id) return { ...state, panel: id, say: '' };
  return { on: { ...state.on, [id]: false }, panel: null, say: '' };
}

export const stageSourceSentence = state => state?.say || '';
