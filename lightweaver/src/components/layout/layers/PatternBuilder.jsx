import { useEffect, useMemo, useRef, useState } from 'react';
import {
  builtRecipeOfSwatch, duplicateSwatch, removeSwatch, setSwatchRecipe, swatchOf, updateSwatch,
} from '../../../lib/groupings.js';
import { BUILT_LIMITS, normalizeBuiltPattern } from '../../../lib/builtPattern.js';
import {
  BLENDS, GRADIENTS, LAYER_KINDS, SIZE_LABEL, STARTERS, addLayer, kindOf, layerControls, moveLayer,
  removeLayerAt, setLayerKind, sizeWords, speedFromSlider, speedWords, starterRecipe, surpriseFrom,
  updateLayer, withPalette,
} from '../../../lib/patternBuilder.js';
import { useProject } from '../../../state/ProjectContext.jsx';
import { labRecipeFromBuilt } from '../../../lib/patternConvert.js';
import { writePatternLabEditHandoff } from '../../../lib/patternEditSession.js';
import { LookSliders } from './PatternPanel.jsx';
import { FloatingPanel } from './FloatingPanel.jsx';
import { FeelRow } from './FeelRow.jsx';
import { ColoursRow } from './ColoursRow.jsx';
import { SoundRow } from './SoundRow.jsx';
import { SoundLinks, hasSoundReaction } from './SoundLinks.jsx';
import { RECIPE_RECORDING_NOTE, useCardLacks } from './FlowRow.jsx';
import { DeleteQuestion, SwatchWhereLine, deleteWhere } from './SwatchWhere.jsx';
import { RecipeStrip } from './RecipeStrip.jsx';
import './pattern-builder.css';

// Pattern options for a built pattern: the Pattern Builder. Opened by
// double-clicking a swatch of one. It is a floating panel over the canvas stage
// (FloatingPanel.jsx) with no dimming, so the wall is visible while it changes. Every change is stored at once on the
// swatch (lib/groupings.js setSwatchRecipe), and every layer and strip using the
// swatch follows. Escape or Done closes it.
//
// Quick first: a row of starters and a dice make a whole pattern in one click.
// Then the colours (up to 8 stops), then up to 3 layers, top first as in the
// Layers panel, and the selected layer's few controls.

const svg = path => <svg viewBox="0 0 16 16" aria-hidden="true">{path}</svg>;
const Icon = {
  close: svg(<path d="m4 4 8 8M12 4l-8 8"/>),
  dice: svg(<><rect x="2.5" y="2.5" width="11" height="11" rx="2.5"/><circle cx="5.8" cy="5.8" r=".9" fill="currentColor"/><circle cx="10.2" cy="10.2" r=".9" fill="currentColor"/><circle cx="8" cy="8" r=".9" fill="currentColor"/></>),
  chevron: svg(<path d="m4 6 4 4 4-4"/>),
  plus: svg(<path d="M8 3v10M3 8h10"/>),
  grip: svg(<><circle cx="6" cy="4" r=".9" fill="currentColor"/><circle cx="10" cy="4" r=".9" fill="currentColor"/><circle cx="6" cy="8" r=".9" fill="currentColor"/><circle cx="10" cy="8" r=".9" fill="currentColor"/><circle cx="6" cy="12" r=".9" fill="currentColor"/><circle cx="10" cy="12" r=".9" fill="currentColor"/></>),
  left: svg(<path d="M13 8H3m4-4L3 8l4 4"/>),
  right: svg(<path d="M3 8h10M9 4l4 4-4 4"/>),
  both: svg(<path d="M8 8H2m3-3L2 8l3 3M8 8h6m-3-3 3 3-3 3"/>),
  still: svg(<path d="M4 8h8"/>),
};
const TRAVELS = [
  { id: 'left', label: 'Travels left' },
  { id: 'right', label: 'Travels right' },
  { id: 'both', label: 'Travels out from the middle' },
  { id: 'still', label: 'Holds still' },
];

// One layer alone, as its row's little strip shows it.
const layerAlone = (recipe, layer) => normalizeBuiltPattern({ palette: recipe.palette, layers: [{ ...layer, blend: 'crossfade', opacity: Math.max(0.35, layer.opacity) }] });

function Slider({ label, value, shown, onChange, testId, disabled }) {
  return (
    <label className="pb-slider">
      <span className="pb-label">{label}</span>
      <input type="range" min={0} max={100} step={1} value={value} disabled={disabled} aria-label={label}
             data-testid={testId} onChange={event => onChange(Number(event.target.value))}/>
      <span className="pb-value">{shown}</span>
    </label>
  );
}

// Where: two handles on one track. The stretch between them plays the layer.
function WhereRange({ where, onChange }) {
  const start = Math.round((where?.start ?? 0) * 100);
  const end = Math.round((where?.end ?? 1) * 100);
  const whole = start === 0 && end === 100;
  return (
    <div className="pb-slider">
      <span className="pb-label">Where</span>
      <div className="pb-where" style={{ '--a': `${start}%`, '--b': `${end}%` }}>
        <input type="range" min={0} max={100} step={1} value={start} aria-label="Where it starts" data-testid="builder-where-start"
               onChange={event => onChange({ start: Math.min(Number(event.target.value), end - 5) / 100, end: end / 100 })}/>
        <input type="range" min={0} max={100} step={1} value={end} aria-label="Where it ends" data-testid="builder-where-end"
               onChange={event => onChange({ start: start / 100, end: Math.max(Number(event.target.value), start + 5) / 100 })}/>
      </div>
      <button type="button" className="pb-value pb-link" disabled={whole} title="Play it along the whole line"
              onClick={() => onChange(null)}>{whole ? 'all' : 'reset'}</button>
    </div>
  );
}

// A small drag-to-reorder helper for the stops and the layer rows: no buttons to move things.
function useReorder(onMove) {
  const [drag, setDrag] = useState(null); // { from, over }
  const props = index => ({
    draggable: true,
    onDragStart: event => { event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', String(index)); setDrag({ from: index, over: index }); },
    onDragOver: event => { if (!drag) return; event.preventDefault(); if (drag.over !== index) setDrag({ ...drag, over: index }); },
    onDrop: event => { event.preventDefault(); if (drag && drag.from !== index) onMove(drag.from, index); setDrag(null); },
    onDragEnd: () => setDrag(null),
    'data-drop': drag && drag.over === index && drag.from !== index ? 'true' : undefined,
  });
  return props;
}

export function PatternBuilder({ groupings, update, swatchId, onSwitch, onClose, onExploreFrom = null, slot = null, playlist = null, stripNames = null }) {
  const { projectId } = useProject();
  const [labError, setLabError] = useState('');
  const [asking, setAsking] = useState(false);
  const lacksRecipes = useCardLacks('layerRecipes');
  const swatch = swatchOf(groupings, swatchId);
  const recipe = builtRecipeOfSwatch(groupings, swatchId);
  const gone = !swatch || !recipe;
  const [draft, setDraft] = useState(swatch?.name || '');
  const [selected, setSelected] = useState(() => Math.max(0, (recipe?.layers.length || 1) - 1));
  const [stop, setStop] = useState(null);
  const [adding, setAdding] = useState(false);
  const [roll, setRoll] = useState(1);
  // The starters fold starts open for a fresh pattern and closed once it is yours.
  const [startersOpen, setStartersOpen] = useState(() => swatch?.name === 'My pattern');
  const colourInput = useRef(null);
  // A stop added with + opens the colour picker; cancelling that picker takes
  // the copied stop away again instead of leaving a duplicate behind.
  const pendingStop = useRef(null);
  const lastEdit = useRef({ control: null, at: 0 });
  const dropPendingStop = useRef(() => {});
  useEffect(() => {
    const input = colourInput.current;
    if (!input) return undefined;
    const onCancel = () => dropPendingStop.current();
    input.addEventListener('cancel', onCancel);
    return () => input.removeEventListener('cancel', onCancel);
  }, [gone]);

  useEffect(() => { if (gone) onClose(); }, [gone]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setDraft(swatch?.name || ''); setAsking(false); }, [swatchId]); // eslint-disable-line react-hooks/exhaustive-deps

  const layerCount = recipe?.layers.length || 0;
  useEffect(() => { if (selected >= layerCount) setSelected(Math.max(0, layerCount - 1)); }, [layerCount, selected]);

  const reorderStops = useReorder((from, to) => {
    const palette = [...recipe.palette];
    const [moved] = palette.splice(from, 1);
    palette.splice(to, 0, moved);
    change(withPalette(recipe, palette));
    setStop(to);
  });
  // Rows are listed top first; the recipe stores the base first.
  const reorderRows = useReorder((fromRow, toRow) => {
    const from = layerCount - 1 - fromRow;
    const to = layerCount - 1 - toRow;
    change(moveLayer(recipe, from, to));
    setSelected(to);
  });
  const starterTiles = useMemo(() => STARTERS.map(starter => ({ ...starter, recipe: starterRecipe(starter.id) })), []);

  if (gone) return null;

  // One drag of a slider or the colour picker is one undo step: further moves of
  // the same control within a moment join the step the first move made.
  const change = (next, control = null) => {
    if (!next || next === recipe) return;
    const now = Date.now();
    const joins = control !== null && lastEdit.current.control === control && now - lastEdit.current.at < 800;
    lastEdit.current = { control, at: now };
    update(current => setSwatchRecipe(current, swatch.id, next), joins ? { history: false } : undefined);
  };
  const whereUsed = deleteWhere(groupings, playlist, swatch.id, stripNames);
  const layer = recipe.layers[selected] || recipe.layers[0];
  const controls = layerControls(layer);
  const kind = controls.kind;

  const rename = value => {
    setDraft(value);
    if (value.trim()) update(current => updateSwatch(current, swatch.id, { name: value.trim() }));
  };
  const setColour = (index, hex) => {
    const palette = [...recipe.palette];
    palette[index] = hex.toLowerCase();
    change(withPalette(recipe, palette), `colour-${index}`);
  };
  const addStop = () => {
    if (recipe.palette.length >= BUILT_LIMITS.paletteMax) return;
    const index = stop ?? recipe.palette.length - 1;
    const palette = [...recipe.palette];
    palette.splice(index + 1, 0, recipe.palette[index]);
    change(withPalette(recipe, palette));
    setStop(index + 1);
    pendingStop.current = index + 1;
    requestAnimationFrame(() => colourInput.current?.click());
  };
  const removeStop = index => {
    if (recipe.palette.length <= BUILT_LIMITS.paletteMin) return;
    change(withPalette(recipe, recipe.palette.filter((_, i) => i !== index)));
    setStop(null);
  };
  dropPendingStop.current = () => {
    const index = pendingStop.current;
    pendingStop.current = null;
    if (index !== null && index === stop) removeStop(index);
  };
  const surprise = () => {
    const next = roll + 1;
    setRoll(next);
    change(surpriseFrom(recipe, next * 7919 + recipe.seed));
  };
  const useStarter = id => {
    const next = starterRecipe(id);
    if (!next?.layers?.length) return;
    change(next);
    setSelected(next.layers.length - 1);
  };
  const duplicate = () => {
    update(current => {
      const made = duplicateSwatch(current, swatch.id, `${swatch.name} copy`);
      if (made.swatchId) onSwitch(made.swatchId);
      return made.state;
    });
  };
  const remove = () => update(current => removeSwatch(current, swatch.id));
  const startDelete = () => { if (whereUsed.total === 0) remove(); else setAsking(true); };

  // Explore from this: the wall of relatives of this recipe. The Builder closes first (the panel owner does it).
  const exploreFromThis = () => onExploreFrom?.(recipe, swatch.name);
  // Open in Pattern Lab: hand the recipe over as the Lab's base, then go there by the hash.
  const openInLab = () => {
    let lab;
    try { lab = labRecipeFromBuilt(recipe, { name: swatch.name }); } catch { setLabError('This pattern could not be opened in Pattern Lab.'); return; }
    const result = writePatternLabEditHandoff(projectId, { id: '', label: swatch.name, patternLabRecipe: lab });
    if (!result.ok) { setLabError(result.error); return; }
    window.location.hash = '#screen=pattern-lab';
  };

  const rows = recipe.layers.map((entry, index) => ({ entry, index })).reverse();

  const nameField = (
    <input className="pb-name" type="text" value={draft} aria-label="Name" data-testid="swatch-name"
           onChange={event => rename(event.target.value)}
           onBlur={() => { if (!draft.trim()) setDraft(swatch.name); }}
           onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); } }}/>
  );

  return (
    <FloatingPanel slot={slot} storageId="pattern-options" testId="pattern-builder" title="Swatch options" titleId="pb-title"
                   className="pb" head={<><span className="pb-subtitle" data-testid="builder-subtitle">Built pattern</span>{nameField}</>} closeTestId="builder-close" onClose={onClose}>
      <div className="pb-card">
        <RecipeStrip recipe={swatch.palette ? normalizeBuiltPattern({ ...recipe, palette: swatch.palette.stops }) : recipe} lights={90} className="pb-hero" testId="builder-preview" label={`${swatch.name}, playing`}/>

        <section className="pb-section" aria-label="Start from">
          <div className="pb-section-head">
            <button type="button" className="pb-fold" aria-expanded={startersOpen} data-testid="builder-starters-fold"
                    title={startersOpen ? 'Hide the starters' : 'Show the starters'} onClick={() => setStartersOpen(!startersOpen)}>
              {Icon.chevron}<span className="pb-kicker">Start from</span>
            </button>
            <span className="pb-hint"/>
            <button type="button" className="pb-icon pb-dice" data-testid="builder-surprise" aria-label="Surprise me"
                    title="Surprise me: a close variation of this pattern" onClick={surprise}>{Icon.dice}</button>
          </div>
          {startersOpen && <div className="pb-starters" role="group" aria-label="Start from">
            {starterTiles.map(starter => (
              <button key={starter.id} type="button" className="pb-starter" data-testid={`builder-starter-${starter.id}`}
                      title={`Start from ${starter.name}`} onClick={() => useStarter(starter.id)}>
                <RecipeStrip recipe={starter.recipe} lights={24}/>
                <span>{starter.name}</span>
              </button>
            ))}
          </div>}
        </section>

        <section className="pb-section" aria-labelledby="pb-colour">
          <div className="pb-section-head">
            <span id="pb-colour" className="pb-kicker">Colour</span>
            <span className="pb-hint">{recipe.palette.length} of {BUILT_LIMITS.paletteMax} stops</span>
          </div>
          <div className="pb-gradient" style={{ background: `linear-gradient(90deg, ${recipe.palette.join(', ')})` }} aria-hidden="true"/>
          <div className="pb-stops" role="group" aria-label="Colour stops. Drag one to move it.">
            {recipe.palette.map((hex, index) => (
              // eslint-disable-next-line react/no-array-index-key
              <span key={index} className="pb-stop-wrap" {...reorderStops(index)}>
                <button type="button" className="pb-stop" style={{ background: hex }} aria-pressed={stop === index}
                        data-testid={`builder-stop-${index}`} aria-label={`Colour ${index + 1}, ${hex}`}
                        title="Click to change. Drag to move. Right-click to remove."
                        onClick={() => { setStop(index); requestAnimationFrame(() => colourInput.current?.click()); }}
                        onContextMenu={event => { event.preventDefault(); removeStop(index); }}/>
                {stop === index && recipe.palette.length > BUILT_LIMITS.paletteMin && (
                  <button type="button" className="pb-stop-x" aria-label={`Remove colour ${index + 1}`} data-testid="builder-stop-remove"
                          onClick={() => removeStop(index)}>{Icon.close}</button>
                )}
              </span>
            ))}
            {recipe.palette.length < BUILT_LIMITS.paletteMax && (
              <button type="button" className="pb-icon pb-stop-add" aria-label="Add a colour" title="Add a colour" data-testid="builder-stop-add"
                      onClick={addStop}>{Icon.plus}</button>
            )}
            <input ref={colourInput} type="color" className="pb-colour-input" tabIndex={-1} aria-hidden="true"
                   value={recipe.palette[stop ?? 0] || recipe.palette[0]} data-testid="builder-colour-input"
                   onChange={event => { pendingStop.current = null; if (stop !== null) setColour(stop, event.target.value); }}/>
          </div>
          <div className="pb-gradients" role="group" aria-label="Colour sets">
            {GRADIENTS.map(gradient => (
              <button key={gradient.id} type="button" className="pb-gradient-chip" data-testid={`builder-gradient-${gradient.id}`}
                      title={gradient.name} aria-label={`${gradient.name} colours`}
                      style={{ background: `linear-gradient(90deg, ${gradient.palette.join(', ')})` }}
                      onClick={() => { change(withPalette(recipe, gradient.palette)); setStop(null); }}/>
            ))}
          </div>
          <ColoursRow swatch={swatch} groupings={groupings} ownColours={recipe.palette} update={update}/>
        </section>

        <section className="pb-section" aria-labelledby="pb-layers">
          <div className="pb-section-head">
            <span id="pb-layers" className="pb-kicker">Layers</span>
            <span className="pb-hint">{layerCount} of {BUILT_LIMITS.layers}, top covers what is under it</span>
            {layerCount < BUILT_LIMITS.layers && (
              <button type="button" className="pb-icon" aria-label="Add a layer" title="Add a layer" data-testid="builder-layer-add"
                      aria-expanded={adding} onClick={() => setAdding(!adding)}>{Icon.plus}</button>
            )}
          </div>
          {adding && (
            <div className="pb-kinds" role="group" aria-label="Add a layer">
              {LAYER_KINDS.map(entry => (
                <button key={entry.id} type="button" className="pb-chip" data-testid={`builder-add-${entry.id}`} title={entry.hint}
                        onClick={() => { const next = addLayer(recipe, entry.id); change(next); setSelected(next.layers.length - 1); setAdding(false); }}>
                  {entry.label}
                </button>
              ))}
            </div>
          )}
          <ul className="pb-rows">
            {rows.map(({ entry, index }, row) => {
              const rowControls = layerControls(entry);
              return (
                <li key={`${index}-${entry.source.node}`} className="pb-row" aria-current={index === selected ? 'true' : undefined}
                    data-testid={`builder-layer-${index}`} {...reorderRows(row)} onClick={() => setSelected(index)}>
                  <span className="pb-grip" title="Drag to change the order" aria-hidden="true">{Icon.grip}</span>
                  <select className="pb-select pb-kind" aria-label={`Layer ${row + 1} kind`} value={rowControls.kind}
                          data-testid={`builder-kind-${index}`}
                          onChange={event => { change(setLayerKind(recipe, index, event.target.value)); setSelected(index); }}>
                    {LAYER_KINDS.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
                  </select>
                  <RecipeStrip recipe={layerAlone(recipe, entry)} lights={40} className="pb-row-strip"/>
                  {index === 0
                    ? <span className="pb-base" title="The bottom layer covers black">Base</span>
                    : (
                      <select className="pb-select" aria-label={`Layer ${row + 1} blend`} value={entry.blend} data-testid={`builder-blend-${index}`}
                              onChange={event => change(updateLayer(recipe, index, { blend: event.target.value }))}>
                        {BLENDS.map(option => <option key={option.id} value={option.id} title={option.title}>{option.label}</option>)}
                      </select>
                    )}
                  <span className="pb-amount" title="Amount">{rowControls.amount}</span>
                  {layerCount > 1 && (
                    <button type="button" className="pb-icon pb-row-x" aria-label={`Remove layer ${row + 1}`} title="Remove this layer"
                            data-testid={`builder-layer-remove-${index}`}
                            onClick={event => { event.stopPropagation(); change(removeLayerAt(recipe, index)); }}>{Icon.close}</button>
                  )}
                </li>
              );
            })}
          </ul>

          <div className="pb-controls" data-testid="builder-controls" aria-label={`${kindOf(layer).label} settings`} role="group">
            {kind === 'solid'
              ? (
                <div className="pb-slider">
                  <span className="pb-label">Colour</span>
                  <div className="pb-solid" role="group" aria-label="Which colour">
                    {recipe.palette.map((hex, index) => (
                      // eslint-disable-next-line react/no-array-index-key
                      <button key={index} type="button" className="pb-stop" style={{ background: hex }} aria-pressed={controls.colorIndex === index}
                              aria-label={`Colour ${index + 1}`} onClick={() => change(updateLayer(recipe, selected, { colorIndex: index }))}/>
                    ))}
                  </div>
                  <span className="pb-value"/>
                </div>
              )
              : (
                <>
                  <Slider label={SIZE_LABEL[kind]} value={controls.size} shown={sizeWords(kind, layer)} testId="builder-size"
                          onChange={size => change(updateLayer(recipe, selected, { size }), `size-${selected}`)}/>
                  <Slider label="Speed" value={controls.speed} shown={speedWords(controls.travels === 'still' ? 0 : speedFromSlider(controls.speed))}
                          testId="builder-speed" disabled={controls.travels === 'still'}
                          onChange={speed => change(updateLayer(recipe, selected, { speed }), `speed-${selected}`)}/>
                  <div className="pb-slider">
                    <span className="pb-label">Travels</span>
                    <div className="pb-seg" role="group" aria-label="Travels">
                      {TRAVELS.map(option => (
                        <button key={option.id} type="button" className="pb-seg-btn" aria-pressed={controls.travels === option.id}
                                aria-label={option.label} title={option.label} data-testid={`builder-travels-${option.id}`}
                                onClick={() => change(updateLayer(recipe, selected, { travels: option.id }))}>{Icon[option.id]}</button>
                      ))}
                    </div>
                    <span className="pb-value"/>
                  </div>
                  {kind === 'wave' && (
                    <Slider label="Softness" value={controls.softness} shown={String(controls.softness)} testId="builder-softness"
                            onChange={softness => change(updateLayer(recipe, selected, { softness }), `softness-${selected}`)}/>
                  )}
                </>
              )}
            {selected > 0 && (
              <Slider label="Amount" value={controls.amount} shown={String(controls.amount)} testId="builder-amount"
                      onChange={amount => change(updateLayer(recipe, selected, { amount }), `amount-${selected}`)}/>
            )}
            <WhereRange where={controls.where} onChange={where => change(updateLayer(recipe, selected, { where }), `where-${selected}`)}/>
          </div>
        </section>

        <details className="pb-section pb-fold">
          <summary className="pb-kicker">Brightness, hue, feel and sound</summary>
          <div className="lopt-sliders">
            <LookSliders prefix="lopt" look={swatch} testIds={false} speedLabel="Overall speed"
                         onChange={patch => update(current => updateSwatch(current, swatch.id, patch))}/>
            <FeelRow swatch={swatch} update={update} bare/>
            <SoundRow swatch={swatch} update={update} bare tools/>
            {hasSoundReaction(swatch) && <SoundLinks swatch={swatch} update={update}/>}
          </div>
        </details>

        {labError && <p className="pb-note" role="alert" data-testid="builder-lab-error">{labError}</p>}
        {lacksRecipes && <p className="pb-note" role="status" data-testid="builder-card-update">{RECIPE_RECORDING_NOTE}</p>}
        {asking && <DeleteQuestion name={swatch.name} where={whereUsed} outcome="lose this pattern"
                                   onConfirm={() => { setAsking(false); remove(); }} onCancel={() => setAsking(false)}/>}
        <footer className="pb-foot">
          <SwatchWhereLine groupings={groupings} playlist={playlist} stripNames={stripNames} swatchId={swatch.id} empty="Not used yet. Drag it onto a layer."/>
          {onExploreFrom && <button type="button" className="btn" data-testid="builder-explore" onClick={exploreFromThis}
                  title="See patterns like this one on a wall of tries">Explore from this</button>}
          <button type="button" className="btn" data-testid="builder-open-lab" onClick={openInLab}
                  title="Keep working on this pattern in Pattern Lab">Open in Pattern Lab</button>
          <button type="button" className="btn" data-testid="swatch-duplicate" onClick={duplicate}>Make a copy</button>
          <button type="button" className="btn" data-testid="swatch-delete" onClick={startDelete}>Delete</button>
          <button type="button" className="btn primary" data-testid="swatch-done" autoFocus onClick={onClose}>Done</button>
        </footer>
      </div>
    </FloatingPanel>
  );
}
