import { useEffect, useRef, useState } from 'react';
import { FloatingPanel } from './FloatingPanel.jsx';
import { buildFromSwatch, builtRecipeOfSwatch, duplicateSwatch, removeSwatch, swatchOf, updateSwatch } from '../../../lib/groupings.js';
import { lossSentence, toBuiltRecipe } from '../../../lib/patternConvert.js';
import { PatternBuilder } from './PatternBuilder.jsx';
import { REAL_PATTERN_BY_ID } from '../../../v3/v3-data.js';
import { LookSliders } from './PatternPanel.jsx';
import { FeelRow } from './FeelRow.jsx';
import { ColoursRow } from './ColoursRow.jsx';
import { SoundRow } from './SoundRow.jsx';
import { SoundLinks, hasSoundReaction } from './SoundLinks.jsx';
import { DeleteQuestion, SwatchWhereLine, deleteWhere } from './SwatchWhere.jsx';

// Swatch options: a floating panel like Pattern options (FloatingPanel.jsx), opened
// by double-clicking a swatch. It never dims the wall. A swatch is global, like a global swatch in Illustrator: its speed,
// brightness and hue are stored once, and every layer and strip using it follows.
// Make a copy makes an independent variant. Changes apply as they are made; Done
// and Escape close it.

// "Aurora copy", then "Aurora copy 2": the pattern's own label, not its id.
function uniqueCopyName(state, base) {
  const taken = new Set(Object.values(state.swatches || {}).map(entry => entry.name).filter(Boolean));
  let name = `${base} copy`;
  for (let n = 2; taken.has(name); n += 1) name = `${base} copy ${n}`;
  return name;
}

// A built pattern opens the Pattern Builder; any other pattern opens these
// options, with Build to make an editable pattern from its colours.
export function SwatchOptions(props) {
  return builtRecipeOfSwatch(props.groupings, props.swatchId)
    ? <PatternBuilder key="builder" {...props}/>
    : <CodedSwatchOptions key="coded" {...props}/>;
}

function CodedSwatchOptions({ groupings, update, swatchId, onSwitch, onClose, onExploreFrom = null, slot = null, playlist = null, stripNames = null }) {
  const nameRef = useRef(null);
  const focusName = useRef(false);
  const swatch = swatchOf(groupings, swatchId);
  const pattern = swatch ? REAL_PATTERN_BY_ID.get(swatch.patternId) : null;
  const gone = !swatch || !pattern;
  const [draft, setDraft] = useState(swatch?.name || '');
  const [asking, setAsking] = useState(false);

  // The swatch was removed from somewhere else: nothing to show.
  useEffect(() => { if (gone) onClose(); }, [gone]); // eslint-disable-line react-hooks/exhaustive-deps
  // The name field follows the swatch shown, and takes focus after a Duplicate.
  useEffect(() => {
    setDraft(swatch?.name || '');
    setAsking(false);
  }, [swatchId]); // eslint-disable-line react-hooks/exhaustive-deps
  // After a Duplicate the new name is selected, ready to type over. Checked on
  // every render because the field only exists once the new swatch has arrived.
  useEffect(() => {
    if (!focusName.current || !nameRef.current || nameRef.current.value !== (swatch?.name || '')) return;
    focusName.current = false;
    nameRef.current.focus();
    nameRef.current.select();
  });
  if (gone) return null;

  const label = swatch.custom ? swatch.name : pattern.label;
  const duration = Math.min(40, Math.max(0.6, 8 / Math.max(0.05, swatch.speed)));
  const degrees = (swatch.hueShift / 255) * 360;

  // One pattern format: a coded pattern converts through its colours, and the
  // note says what that leaves behind.
  const converted = toBuiltRecipe({ kind: 'coded', patternId: swatch.patternId, palette: pattern.pal });
  const lossNote = lossSentence(converted.lost);

  const rename = value => {
    setDraft(value);
    if (swatch.custom && value.trim()) update(current => updateSwatch(current, swatch.id, { name: value.trim() }));
  };
  const duplicate = () => {
    update(current => {
      const made = duplicateSwatch(current, swatch.id, uniqueCopyName(current, label));
      if (made.swatchId) { focusName.current = true; onSwitch(made.swatchId); }
      return made.state;
    });
  };
  // Build: a pattern of layers you can change, from this one's colours. Every
  // layer and strip that played this swatch moves onto the new one, so the
  // wall shows each change as it is made.
  const build = () => {
    update(current => {
      const made = buildFromSwatch(current, swatch.id, converted.recipe, `${label} built`);
      if (made.swatchId) onSwitch(made.swatchId);
      return made.state;
    });
  };
  // Explore the relatives of this pattern's colours. Swatch options close first.
  const exploreFromThis = () => onExploreFrom?.(converted.recipe, label);
  const reset = () => update(current => removeSwatch(current, swatch.id));
  const remove = () => update(current => removeSwatch(current, swatch.id));
  const whereUsed = deleteWhere(groupings, playlist, swatch.id, stripNames);
  const startDelete = () => { if (whereUsed.total === 0) remove(); else setAsking(true); };

  return (
    <FloatingPanel slot={slot} storageId="pattern-options" testId="swatch-options-dialog" title="Swatch options" titleId="swopt-title" onClose={onClose}>
      <div className="lopt-card">
        <div className="lopt-grid">
          <label className="lopt-label" htmlFor="swopt-name">Name</label>
          {swatch.custom
            ? <input id="swopt-name" ref={nameRef} className="lopt-input" type="text" value={draft} aria-label="Name" data-testid="swatch-name"
                     onChange={event => rename(event.target.value)}
                     onBlur={() => { if (!draft.trim()) setDraft(swatch.name); }}
                     onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); } }}/>
            : <span id="swopt-name" className="lopt-static" data-testid="swatch-name">{pattern.label}</span>}

          <span className="lopt-label">Preview</span>
          <div className="ptn-preview lopt-preview" data-testid="swatch-preview">
            <div className="ptn-preview-fill" aria-hidden="true" style={{
              background: `linear-gradient(90deg, ${[...(swatch.palette?.stops || pattern.pal), ...(swatch.palette?.stops || pattern.pal)].join(', ')})`,
              animationDuration: `${duration}s`,
              filter: `brightness(${swatch.brightness}) hue-rotate(${degrees}deg)`,
            }}/>
            <span className="ptn-name">{label}</span>
          </div>

          <span className="lopt-label">Look</span>
          <div className="lopt-sliders">
            <LookSliders prefix="lopt" look={swatch} testIds={false}
                         onChange={change => update(current => updateSwatch(current, swatch.id, change))}/>
            <ColoursRow swatch={swatch} groupings={groupings} ownColours={pattern.pal} update={update}/>
            <FeelRow swatch={swatch} update={update} bare/>
            <SoundRow swatch={swatch} update={update} bare tools/>
            {hasSoundReaction(swatch) && <SoundLinks swatch={swatch} update={update}/>}
          </div>
        </div>

        <div className="lopt-section">
          <SwatchWhereLine groupings={groupings} playlist={playlist} stripNames={stripNames} swatchId={swatch.id} tail=" A change here changes all of them."/>
          <div className="lopt-buttons">
            <button type="button" className="btn primary" data-testid="swatch-build" onClick={build}
                    title="Make a pattern of layers you can change, from these colours">Build from this</button>
            {onExploreFrom && <button type="button" className="btn" data-testid="swatch-explore" onClick={exploreFromThis}
                    title="See patterns like this one on a wall of tries">Explore from this</button>}
            <button type="button" className="btn" data-testid="swatch-duplicate" onClick={duplicate}>Make a copy</button>
            {!swatch.custom && swatch.changed && <button type="button" className="btn" data-testid="swatch-reset" onClick={reset}>Reset</button>}
            {swatch.custom && <button type="button" className="btn" data-testid="swatch-delete" onClick={startDelete}>Delete</button>}
          </div>
          {asking && <DeleteQuestion name={swatch.name} where={whereUsed} outcome={`go back to ${pattern.label}`}
                                              onConfirm={() => { setAsking(false); remove(); }} onCancel={() => setAsking(false)}/>}
          {lossNote && <p className="lopt-help" data-testid="swatch-loss-note">{lossNote}</p>}
        </div>

        <div className="lopt-foot">
          <button type="button" className="btn primary" data-testid="swatch-done" onClick={onClose}>Done</button>
        </div>
      </div>
    </FloatingPanel>
  );
}
