import { useEffect, useRef, useSyncExternalStore } from 'react';
import { updateSwatch } from '../../../lib/groupings.js';
import { REACTIONS, SOUND_MOTION_UPDATE_MESSAGE, SOUND_REACTIONS_UPDATE_MESSAGE, cardPlaysMotion, cardPlaysReactions, normalizeReact, reactAtStrength, reactStrength, reactStyle } from '../../../lib/soundReaction.js';
import { soundSource, testSoundName } from '../../../lib/soundSourceControl.js';
import { currentSoundLevels, sampleSound } from '../../../lib/soundLevelStore.js';
import { getCardLinkState, isCardLinkConnected, subscribeCardLink } from '../../../lib/cardLink.js';
import { InputMenu } from './InputMenu.jsx';
import { KICK_INPUTS } from '../../../lib/lightInputs.js';
import { swatchPictureColours } from './choiceColours.js';
import { ChoiceTray, RowName, useChoiceTray } from './ChoiceCards.jsx';
import './flow-row.css';

// A sound reaction is how a swatch answers the room: six ready-made choices in
// one row, stored on the swatch like the Feel. Listen uses this computer's
// microphone, or whatever is picked in its "Listens to" menu (a music or video
// file, a video's picture, the camera, a brainwave headband, Drift); Test sound
// is a silent stand-in that feeds the lights the same way, so a reaction can be
// tried with no music and no permission.

const svg = path => <svg viewBox="0 0 16 16" aria-hidden="true">{path}</svg>;
const SoundIcon = {
  off: svg(<path d="M3 8h10"/>),
  pulse: svg(<path d="M2 11h3.500l1.500-7 1.500 9 1.500-2H14"/>),
  kick: svg(<><circle cx="8" cy="8" r="2.400"/><path d="M8 1.800v1.600M8 12.600v1.600M1.800 8h1.600M12.600 8h1.600"/></>),
  swell: svg(<path d="M2 12c2 0 2.500-7 6-7s4 7 6 7"/>),
  bloom: svg(<><circle cx="8" cy="8" r="1.600"/><path d="M8 2.500a2.200 2.200 0 0 1 0 3.400M8 13.500a2.200 2.200 0 0 1 0-3.400M2.500 8a2.200 2.200 0 0 1 3.400 0M13.500 8a2.200 2.200 0 0 0-3.400 0"/></>),
  sparkle: svg(<path d="M8 2c.600 3.600 1.400 4.400 5 6-3.600 1.600-4.400 2.400-5 6-.600-3.600-1.400-4.400-5-6 3.600-1.600 4.400-2.400 5-6z"/>),
  full: svg(<path d="M4 13V7M8 13V3M12 13V9"/>),
};
const CUSTOM_ICON = svg(<path d="M3 5h5.500M11.500 5H13M3 11h1.500M7.500 11H13M10 3.500v3M6 9.500v3"/>);
const WAVE_ICON = svg(<path d="M1.500 8h2l1.500-4.500 2.500 9L10 5l1.500 3h3"/>);

// The live three-bar meter. It reads the shared sound store from an animation
// frame and sets CSS variables, so React never re-renders at 30 Hz.
export function SoundMeter({ kick: showKick = false } = {}) {
  const ref = useRef(null);
  const kickRef = useRef(null);
  useEffect(() => {
    let frame = 0;
    const tick = () => {
      sampleSound(globalThis.performance?.now?.() ?? Date.now());
      const levels = currentSoundLevels();
      const el = ref.current;
      if (el) {
        el.style.setProperty('--b', String(Math.max(0, Math.min(1, levels.bass))));
        el.style.setProperty('--m', String(Math.max(0, Math.min(1, levels.mid))));
        el.style.setProperty('--h', String(Math.max(0, Math.min(1, levels.hi))));
      }
      const kick = kickRef.current;
      if (kick) {
        const beat = soundSource.getBeat();
        kick.style.setProperty('--k', String(Math.max(0, Math.min(1, beat.kick || 0))));
        const words = beat.bpm ? `Beat: ${beat.bpm} a minute` : 'Listening for a beat';
        if (kick.title !== words) kick.title = words;
        kick.dataset.bpm = String(beat.bpm || 0);
      }
      frame = globalThis.requestAnimationFrame(tick);
    };
    frame = globalThis.requestAnimationFrame(tick);
    return () => globalThis.cancelAnimationFrame(frame);
  }, []);
  return (
    <span className="ptn-sound-levels">
      <span ref={ref} className="ptn-sound-meter" data-testid="sound-meter" aria-hidden="true"><i/><i/><i/></span>
      {showKick && <span ref={kickRef} className="ptn-sound-kick" data-testid="sound-beat"/>}
    </span>
  );
}

// A tiny three-bar glyph on a chip whose swatch reacts to sound.
// `band` ('bass' | 'mid' | 'high') lights the one bar the swatch answers; without it all three show.
const BAND_BAR = { bass: 0, mid: 1, high: 2 };
export const SoundMark = ({ inline = false, band = null }) => {
  const lit = Object.hasOwn(BAND_BAR, band) ? BAND_BAR[band] : null;
  return (
    <span className={`ptn-sound-mark${inline ? ' is-inline' : ''}`} data-testid="sound-mark" data-band={lit === null ? undefined : band}
          role="img" aria-label={lit === null ? 'Reacts to sound' : `Answers the ${band === 'high' ? 'highs' : band === 'mid' ? 'mids' : 'bass'}`}>
      {[0, 1, 2].map(bar => <i key={bar} data-lit={lit === null || lit === bar ? undefined : 'off'}/>)}
    </span>
  );
};
export const reactsToSound = look => normalizeReact(look?.react) !== null;

// `tools` shows Listen and Test sound in a bare row too (the options windows).
export function SoundRow({ swatch, update, bare = false, tools = false, onOpenOptions = null, onEdit = null, mixed = false, children = null }) {
  const [open, toggle, trayId, close] = useChoiceTray();
  const source = useSyncExternalStore(soundSource.subscribe, soundSource.getState, soundSource.getState);
  const cardLink = useSyncExternalStore(subscribeCardLink, getCardLinkState, getCardLinkState);
  if (!swatch) return null;
  const react = normalizeReact(swatch.react);
  const current = mixed ? '' : react === null ? 'off' : reactStyle(react) || 'custom';
  const choose = id => {
    if (id === current) return;
    // Another reaction keeps how strongly this one answered.
    const next = id === 'off' ? id : reactAtStrength(id, reactStrength(react));
    if (onEdit) onEdit({ react: next }); else update(state => updateSwatch(state, swatch.id, { react: next }));
  };
  const testing = source.mode === 'test';
  const on = source.mode !== 'off';
  const testTitle = testing
    ? `Test sound: ${testSoundName(source.testKind)}. Silent, it only feeds the lights. Press for the next.`
    : 'Test sound: off. Silent, it only feeds the lights. Press to start.';
  const connected = isCardLinkConnected(cardLink);
  const needsUpdate = Boolean(react) && connected && Boolean(cardLink?.readiness)
    && !cardPlaysReactions(cardLink.readiness.capabilities);

  // Not a fault, so it stays in the row's hover words and takes no space.
  const simpler = Boolean(reactStyle(react)) && connected && Boolean(cardLink?.readiness) && !needsUpdate
    && !cardPlaysMotion(cardLink.readiness.capabilities);

  return (
    <div className={bare ? 'ptn-feel ptn-feel-bare' : 'ptn-flow ptn-feel'} data-testid="sound-row" role="group" aria-label="Sound">
      <div className="ptn-flow-row">
        <RowName name="Sound" kind="sound" open={open} onToggle={toggle} trayId={trayId}/>
        <div className="ptn-flow-choices ptn-sound-choices" role="group" aria-label="How this pattern answers sound">
          {REACTIONS.map(reaction => (
            <button key={reaction.id} type="button" className="ptn-flow-choice" aria-pressed={current === reaction.id}
                    data-testid={`sound-${reaction.id}`} title={`${reaction.name}. ${reaction.description}`} aria-label={`${reaction.name}. ${reaction.description}`}
                    onClick={() => choose(reaction.id)}>
              {SoundIcon[reaction.id]}
            </button>
          ))}
          {current === 'custom' && (
            <button type="button" className="ptn-flow-choice" aria-pressed="true" data-testid="sound-custom"
                    title="Custom. Set in Swatch options." aria-label="Custom. Set in Swatch options."
                    onClick={() => onOpenOptions?.(swatch.id)}>
              {CUSTOM_ICON}
            </button>
          )}
        </div>
        <span className="ptn-flow-now ptn-sound-now" data-testid="sound-now"
              title={simpler ? SOUND_MOTION_UPDATE_MESSAGE : undefined}>{mixed ? 'Mixed' : current === 'custom' ? 'Custom' : REACTIONS.find(reaction => reaction.id === current)?.name || ''}</span>
        {(!bare || tools) && (
          <div className="ptn-sound-tools">
            {on && <SoundMeter kick={KICK_INPUTS.includes(source.mode)}/>}
            <InputMenu/>
            <button type="button" className="ptn-sound-tool" aria-pressed={testing} data-testid="sound-test"
                    data-test-kind={testing ? source.testKind : 'off'} title={testTitle} aria-label={testTitle}
                    onClick={() => soundSource.cycleTest()}>
              {WAVE_ICON}
            </button>
          </div>
        )}
      </div>
      {open && (
        <ChoiceTray id={trayId} kind="sound" onClose={close} question="Does it answer music?"
                    hint="These pictures answer a made-up beat."
                    items={REACTIONS.map(reaction => ({ id: reaction.id, name: reaction.name, note: reaction.description, icon: SoundIcon[reaction.id] }))}
                    current={current} colours={swatchPictureColours(swatch)} onChoose={choose}>
          {children}
        </ChoiceTray>
      )}
      {(source.error || needsUpdate) && (
        <div className="ptn-sound-notes">
          {source.error && <p className="ptn-sound-note" role="status" data-testid="sound-error">{source.error}</p>}
          {needsUpdate && <p className="ptn-sound-note" role="status" data-testid="sound-card-update">{SOUND_REACTIONS_UPDATE_MESSAGE}</p>}
        </div>
      )}
    </div>
  );
}
