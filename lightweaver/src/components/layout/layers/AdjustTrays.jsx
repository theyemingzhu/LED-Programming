import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { removeSwatch, setSwatchRecipe, updateSwatch } from '../../../lib/groupings.js';
import { familyOf, shortSwatchName } from '../../../lib/adjust.js';
import { CHARACTERS, characterOf, freeName, keepAs, recipeFor, reworkRows, withCharacter } from '../../../lib/rework.js';
import { BUILT_LIMITS, isBuiltPatternId } from '../../../lib/builtPattern.js';
import { PALETTE_MAX_STOPS, canRecolour } from '../../../lib/lookPalette.js';
import { LAYER_KINDS, addLayer, kindOf, layerControls, removeLayerAt, updateLayer, withPalette } from '../../../lib/patternBuilder.js';
import { labRecipeFromBuilt } from '../../../lib/patternConvert.js';
import { writePatternLabEditHandoff } from '../../../lib/patternEditSession.js';
import { REACT_STRENGTH_MIN, normalizeReact, reactAtStrength, reactStrength, reactStyle } from '../../../lib/soundReaction.js';
import { TestSound } from './SoundRow.jsx';
import { soundSource } from '../../../lib/soundSourceControl.js';
import { INPUT_FILE_ACCEPT, inputBandNames, lightInput } from '../../../lib/lightInputs.js';
import { currentSoundLevels, sampleSound } from '../../../lib/soundLevelStore.js';
import { useProject } from '../../../state/ProjectContext.jsx';
import { useReorder } from './PatternBuilder.jsx';
import { DeleteQuestion, deleteWhere } from './SwatchWhere.jsx';

// What the rows of the Adjust panel open into: Colors, On top and Sound, and the
// row that keeps a pattern under a name. Each takes what the rows take and writes
// ordinary swatches (lib/rework.js), so both pages and the card read the same.

const gradient = stops => `linear-gradient(90deg, ${stops.length > 1 ? stops.join(', ') : `${stops[0]}, ${stops[0]}`})`;
const chevron = <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m6 4 4 4-4 4"/></svg>;

/** A row with an arrow at its end that opens more below it. */
export function OpenRow({ id, label, open, onToggle, children, tray }) {
  const ref = useRef(null);
  const was = useRef(open);
  // A short panel scrolls, so what opened below its edge comes into view.
  // Only that panel moves: scrollIntoView would pull the panels above it away too.
  useEffect(() => {
    if (open && !was.current) {
      const row = ref.current;
      let panel = row.parentElement;
      while (panel && !(/auto|scroll/.test(getComputedStyle(panel).overflowY) && panel.scrollHeight > panel.clientHeight)) panel = panel.parentElement;
      if (panel?.contains(row) && panel !== document.scrollingElement) {
        const at = row.getBoundingClientRect(); const view = panel.getBoundingClientRect();
        const below = at.bottom - view.bottom;
        if (below > 0) panel.scrollTop += Math.min(below, at.top - view.top);
      }
    }
    was.current = open;
  }, [open]);
  return (
    <div ref={ref} className="adj-row" data-open={open} data-testid={`adjust-row-${id}`}>
      {children}
      {onToggle && <button type="button" className="adj-open" aria-expanded={open} aria-label={`More for ${label}`} title={`More for ${label}`} data-testid={`adjust-open-${id}`}
              onClick={() => onToggle(open ? '' : id)}>{chevron}</button>}
      {open && <div className="adj-tray" data-testid={`adjust-tray-${id}`}>{tray}</div>}
    </div>
  );
}

/** Change the recipe of what plays: here, or in every pattern of its family. */
export function reworkEntry(state, { groupingId, refs, entry, scope, focused, options }, change) {
  if ((scope === 'every' || focused) && isBuiltPatternId(entry.patternId)) {
    const ids = focused ? [entry.id] : familyOf(state, entry.id, options.playlist);
    return ids.reduce((next, id) => {
      const before = recipeFor(next, id);
      const recipe = before && change(before);
      return recipe && recipe !== before ? updateSwatch(setSwatchRecipe(next, id, recipe), id, { palette: null }) : next;
    }, state);
  }
  return reworkRows(state, groupingId, refs, entry.id, change, options).state;
}

const NewVersion = ({ entry }) => <p className="adj-line" data-testid="adjust-new-version">{`${shortSwatchName(entry)} has a fixed design. Your first change makes a new version in its colors.`}</p>;


function ColorStops({ stops, most, onChange }) {
  const input = useRef(null);
  const [at, setAt] = useState(null);
  const reorder = useReorder((from, to) => {
    const next = [...stops];
    next.splice(to, 0, ...next.splice(from, 1));
    onChange(next);
    setAt(null);
  });
  const open = index => { setAt(index); requestAnimationFrame(() => input.current?.click()); };
  return (
    <div className="adj-group" data-testid="adjust-colors">
      <h4 className="adj-kicker">Colors, in order</h4>
      <div className="adj-gradient" style={{ background: gradient(stops) }} aria-hidden="true"/>
      <div className="adj-stops">
        {stops.map((color, index) => (
          // eslint-disable-next-line react/no-array-index-key
          <span key={index} className="adj-stop-wrap" {...reorder(index)}>
            <button type="button" className="adj-stop" style={{ background: color }} aria-pressed={at === index} data-testid={`adjust-color-${index}`}
                    aria-label={`Color ${index + 1}, ${color}`} title="Click to change it. Drag to move it." onClick={() => open(index)}/>
          </span>
        ))}
        {stops.length < most && <button type="button" className="adj-word" data-testid="adjust-color-add"
                                        onClick={() => { onChange([...stops, stops.at(-1)]); open(stops.length); }}>Add color</button>}
        {at !== null && at < stops.length && stops.length > BUILT_LIMITS.paletteMin && (
          <button type="button" className="adj-word" data-testid="adjust-color-remove" onClick={() => { onChange(stops.filter((_, index) => index !== at)); setAt(null); }}>Remove color</button>
        )}
        <input ref={input} type="color" className="adj-color-input" tabIndex={-1} aria-hidden="true" value={stops[at] || stops[0]} data-testid="adjust-color-input"
               onChange={event => { if (at !== null) onChange(stops.map((color, index) => (index === at ? event.target.value : color)), `color-${at}`); }}/>
      </div>
    </div>
  );
}

function Fader({ label, value, min, max, shown, testId, disabled, onChange }) {
  return (
    <label className="adj-group adj-fader">
      <span className="adj-kicker">{label}</span>
      <span className="adj-fader-row">
        <input type="range" min={min} max={max} step={1} value={value} disabled={disabled} aria-label={label} data-testid={testId} onChange={event => onChange(Number(event.target.value))}/>
        <output className="adj-value">{shown}</output>
      </span>
    </label>
  );
}

const Segments = ({ label, options, value, testId, onPick }) => (
  <div className="adj-segments" role="group" aria-label={label}>
    {options.map(option => (
      <button key={option.id} type="button" aria-pressed={value === option.id} data-testid={`${testId}-${option.id}`} title={option.title} onClick={() => onPick(option.id)}>{option.label}</button>
    ))}
  </div>
);


export function ColorsTray({ entries, groupings, palette, resetKey, rework, edit }) {
  const first = entries[0];
  const layered = entries.length === 1 && isBuiltPatternId(first.patternId);
  const direct = !layered && entries.some(item => canRecolour(item.patternId));
  const stops = layered || !direct ? recipeFor(groupings, first.id, palette).palette : (first.palette?.stops || palette).slice(0, PALETTE_MAX_STOPS);
  return <>
    {!layered && !direct && <NewVersion entry={first}/>}
    <ColorStops key={resetKey} stops={stops} most={direct ? PALETTE_MAX_STOPS : BUILT_LIMITS.paletteMax}
                onChange={(next, key) => (direct ? edit({ palette: { id: 'custom', stops: next } }, key) : rework(recipe => withPalette(recipe, next), key))}/>
  </>;
}

/** What lies on top of a pattern, in words, for the closed row. */
export function topWords(groupings, entry) {
  const recipe = isBuiltPatternId(entry.patternId) ? recipeFor(groupings, entry.id) : null;
  const names = recipe ? recipe.layers.slice(1).reverse().map(layer => kindOf(layer).label) : [];
  return names.length ? names.join(', ') : 'Nothing';
}

export function TopTray({ entry, groupings, palette, rework }) {
  const { projectId } = useProject();
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState('');
  const layered = isBuiltPatternId(entry.patternId);
  const recipe = recipeFor(groupings, entry.id, palette);
  const label = shortSwatchName(entry);
  const extras = layered ? recipe.layers.map((layer, index) => ({ layer, index })).slice(1).reverse() : [];
  const openFull = () => {
    const handed = writePatternLabEditHandoff(projectId, layered
      ? { id: '', label, patternLabRecipe: labRecipeFromBuilt(recipe, { name: label }) }
      : { id: '', label, defaultLook: { patternId: entry.patternId, speed: entry.speed, brightness: entry.brightness, hueShift: entry.hueShift } });
    if (handed.ok) window.location.hash = '#screen=pattern-lab'; else setError(handed.error);
  };
  return <>
    {!layered && <NewVersion entry={entry}/>}
    {extras.map(({ layer, index }) => {
      const { kind, amount, colorIndex } = layerControls(layer);
      const words = kindOf(layer).label;
      return (
        <div key={index} className="adj-layer" data-testid={`adjust-layer-${index}`}>
          <i style={{ background: kind === 'solid' || kind === 'sparkle' ? recipe.palette[colorIndex] : gradient(recipe.palette) }} aria-hidden="true"/>
          <span className="adj-layer-name">{words}</span>
          <input type="range" min="0" max="100" step="1" value={amount} aria-label={`How much ${words.toLowerCase()}`} title="How much of it shows" data-testid={`adjust-layer-amount-${index}`}
                 onChange={event => { const next = Number(event.target.value); rework(value => updateLayer(value, index, { amount: next }), `amount-${index}`); }}/>
          <button type="button" className="adj-word" data-testid={`adjust-layer-remove-${index}`} onClick={() => rework(value => removeLayerAt(value, index))}>Remove</button>
        </div>
      );
    })}
    {adding ? (
      <div className="adj-chips" role="group" aria-label="Add a layer">
        {LAYER_KINDS.filter(kind => kind.id !== 'solid').map(kind => (
          <button key={kind.id} type="button" className="adj-word" title={kind.hint} data-testid={`adjust-add-${kind.id}`}
                  onClick={() => { setAdding(false); rework(value => addLayer(value.layers.length < BUILT_LIMITS.layers ? value : removeLayerAt(value, value.layers.length - 1), kind.id)); }}>{kind.label}</button>
        ))}
      </div>
    ) : (!layered || recipe.layers.length < BUILT_LIMITS.layers) && (
      <div className="adj-chips"><button type="button" className="adj-word" data-testid="adjust-layer-add" onClick={() => setAdding(true)}>{extras.length ? 'Add another layer' : 'Add a layer'}</button></div>
    )}
    <span className="adj-kicker">Character</span>
    <Segments label="Character" testId="adjust-character" value={layered ? characterOf(recipe) : ''} options={CHARACTERS} onPick={id => rework(value => withCharacter(value, id))}/>
    <div className="adj-chips"><button type="button" className="adj-word" data-testid="adjust-open-lab" title="Every control, recordings and exports" onClick={openFull}>Open the full Lab</button></div>
    {error && <p className="adj-line" role="alert">{error}</p>}
  </>;
}

const LISTEN = [
  { id: 'mic', label: 'Microphone', title: lightInput('mic').hint },
  { id: 'file', label: 'A song', title: lightInput('file').hint },
  { id: 'tab', label: 'A browser tab', title: lightInput('tab').hint },
];

// Three bars of what is heard. They read the sound store from an animation frame, so React stays still.
function Levels({ names }) {
  const ref = useRef(null);
  useEffect(() => {
    let frame = 0;
    const tick = () => {
      sampleSound(performance.now());
      const { bass, mid, hi } = currentSoundLevels();
      [bass, mid, hi].forEach((level, index) => ref.current?.children[index]?.style.setProperty('--level', String(Math.max(0, Math.min(1, level || 0)))));
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, []);
  return <div ref={ref} className="adj-levels" data-testid="sound-levels">{names.map(name => <span key={name} className="adj-level"><i aria-hidden="true"/><b>{name}</b></span>)}</div>;
}

export function SoundTray({ entries, edit }) {
  const source = useSyncExternalStore(soundSource.subscribe, soundSource.getState, soundSource.getState);
  const chooser = useRef(null);
  const reacts = entries.map(entry => normalizeReact(entry.react));
  const same = reacts.every(react => JSON.stringify(react) === JSON.stringify(reacts[0]));
  const styles = [...new Set(reacts.map(react => (react ? reactStyle(react) || 'custom' : 'off')))];
  const does = styles.length === 1 ? styles[0] : '';
  const strength = reactStrength(reacts[0]);
  const listen = id => {
    if (source.mode === id) { soundSource.stop(); return; }
    if (INPUT_FILE_ACCEPT[id]) { chooser.current.value = ''; chooser.current.click(); return; }
    void soundSource.startInput(id);
  };
  const other = source.mode !== 'off' && !LISTEN.some(item => item.id === source.mode);
  return (
    <>
        <div className="adj-group">
          <h4 className="adj-kicker">Listen to</h4>
          <Segments label="Listen to" testId="sound-from" value={source.mode} options={LISTEN} onPick={listen}/>
          <input ref={chooser} type="file" hidden accept={INPUT_FILE_ACCEPT.file} data-testid="sound-song"
                 onChange={event => { const file = event.target.files?.[0]; if (file) void soundSource.startInput('file', { file }); }}/>
          {source.error ? <p className="adj-line" role="alert" data-testid="sound-panel-error">{source.error}</p>
            : (source.mode === 'file' || other) && <p className="adj-line">{other ? `Following ${lightInput(source.mode)?.name || 'a silent test sound'}.` : source.label}</p>}
        </div>
        <Levels names={source.mode === 'off' || source.mode === 'test' ? ['Deep', 'Middle', 'High'] : ['mic', 'file', 'tab'].includes(source.mode) ? ['Deep', 'Middle', 'High'] : inputBandNames(source.mode)}/>
        {styles.includes('custom') && <p className="adj-line">This one has its own mix, set in Layout's Swatch options.</p>}
        <Fader label="How strongly" testId="sound-strength" min={REACT_STRENGTH_MIN} max={100} value={strength} disabled={!does || does === 'off' || does === 'custom'}
               shown={same ? `${strength}%` : 'Mixed'} onChange={value => edit({ react: reactAtStrength(does, value) }, 'strength')}/>
        <div className="adj-chips"><TestSound word="Test sound" className="adj-word"/><button type="button" className="adj-word" data-testid="adjust-open-show" onClick={() => { window.location.hash = '#screen=show'; }}>Open the live show</button></div>
    </>
  );
}

/** Keep what plays under a name of its own, and what else can be done with one that has a name. */
export function KeepRow({ entry, groupings, groupingId, refs, options, stripNames = null, update }) {
  const mine = Boolean(entry.custom && shortSwatchName(entry) === entry.name);
  const [naming, setNaming] = useState('');
  const [name, setName] = useState('');
  const [asking, setAsking] = useState(false);
  useEffect(() => { setNaming(''); setAsking(false); }, [entry.id]);
  const start = what => { setName(what === 'rename' ? entry.name : freeName(groupings, mine ? entry.name : `My ${shortSwatchName(entry)}`)); setNaming(what); setAsking(false); };
  const save = event => {
    event.preventDefault();
    const label = name.trim();
    if (!label) return;
    setNaming('');
    if (naming === 'rename') { if (label !== entry.name) update(state => updateSwatch(state, entry.id, { name: freeName(state, label) })); return; }
    update(state => keepAs(state, groupingId, refs, entry.id, freeName(state, label), options).state);
  };
  const remove = () => { setAsking(false); update(state => removeSwatch(state, entry.id)); };
  const where = asking ? deleteWhere(groupings, options.playlist, entry.id, stripNames) : null;
  if (naming) {
    return (
      <form className="adj-keep" onSubmit={save} onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setNaming(''); } }}>
        <input type="text" className="adj-name-field" value={name} aria-label="Name" maxLength={48} autoFocus data-testid="adjust-keep-name" onFocus={event => event.target.select()} onChange={event => setName(event.target.value)}/>
        <button type="submit" className="adj-word is-main" data-testid="adjust-keep-save" disabled={!name.trim()}>{naming === 'rename' ? 'Rename' : 'Keep'}</button>
        <button type="button" className="adj-word" onClick={() => setNaming('')}>Cancel</button>
      </form>
    );
  }
  return <>
    <div className="adj-keep">
      {mine && <button type="button" className="adj-word" data-testid="adjust-rename" onClick={() => start('rename')}>Rename</button>}
      {mine && <button type="button" className="adj-word" data-testid="adjust-delete" onClick={() => { if (deleteWhere(groupings, options.playlist, entry.id).total) setAsking(true); else remove(); }}>Delete</button>}
      <button type="button" className={`adj-word${mine ? '' : ' is-main'}`} data-testid="adjust-keep" onClick={() => start('keep')}>{mine ? 'Keep a copy' : 'Keep in Yours'}</button>
    </div>
    {where && <DeleteQuestion name={entry.name} where={where} outcome="lose this pattern" onConfirm={remove} onCancel={() => setAsking(false)}/>}
  </>;
}
