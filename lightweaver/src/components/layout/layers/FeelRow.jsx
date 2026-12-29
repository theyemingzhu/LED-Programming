import { updateSwatch } from '../../../lib/groupings.js';
import { FEELS } from '../../../lib/swatchFeel.js';
import { swatchPictureColours } from './choiceColours.js';
import { ChoiceTray, RowName, useChoiceTray } from './ChoiceCards.jsx';
import './flow-row.css';

// A feel is a slow movement laid over a swatch's pattern, chosen with one
// click: six icons in one row. It is stored on the swatch, so every layer and
// strip using that swatch follows. It plays on the card as the zone's breathe
// and drift settings (Evolve as its own field on cards that have it), with no recording.

const svg = path => <svg viewBox="0 0 16 16" aria-hidden="true">{path}</svg>;
const FeelIcon = {
  still: svg(<path d="M3 8h10"/>),
  breathe: svg(<path d="M2 9.500c1.500-4 3-4 4.500 0s3 4 4.500 0c.800-2 1.600-2.800 3-3"/>),
  'deep-breathe': svg(<path d="M2 11c1.800-8 3.600-8 6 0s4.200 0 6-6"/>),
  wander: svg(<path d="M13.200 8a5.200 5.200 0 1 1-1.500-3.700M13.500 2.500v2.500H11"/>),
  'breathe-wander': svg(<><path d="M2 9.500c1.200-3 2.400-3 3.600 0s2.400 3 3.600 0"/><path d="M13.500 6.500a3 3 0 1 1-1-2M13.500 3v2h-2"/></>),
  evolve: svg(<path d="M1.500 8c.700-2 1.400-2 2.100 0s1.100 2.600 2.200 0 1.800-3.400 3.400 0 2.700 4 4.800-1.500"/>),
};

export function FeelRow({ swatch, update, bare = false, onEdit = null, mixed = false, children = null }) {
  const [open, toggle, trayId, close] = useChoiceTray();
  if (!swatch) return null;
  const current = mixed ? '' : swatch.feel || 'still';
  const choose = feel => {
    if (feel === current) return;
    if (onEdit) onEdit({ feel }); else update(state => updateSwatch(state, swatch.id, { feel }));
  };
  return (
    <div className={bare ? 'ptn-feel ptn-feel-bare' : 'ptn-flow ptn-feel'} data-testid="feel-row" role="group" aria-label="Feel">
      <div className="ptn-flow-row">
        <RowName name="Feel" kind="feel" open={open} onToggle={toggle} trayId={trayId}/>
        <div className="ptn-flow-choices" role="group" aria-label="A slow movement over this pattern">
          {FEELS.map(feel => (
            <button key={feel.id} type="button" className="ptn-flow-choice" aria-pressed={current === feel.id}
                    data-testid={`feel-${feel.id}`} title={`${feel.name}. ${feel.description}`} aria-label={`${feel.name}. ${feel.description}`}
                    onClick={() => choose(feel.id)}>
              {FeelIcon[feel.id]}
            </button>
          ))}
        </div>
        <span className="ptn-flow-now" data-testid="feel-now">{mixed ? 'Mixed' : FEELS.find(feel => feel.id === current)?.name || ''}</span>
      </div>
      {open && (
        <ChoiceTray id={trayId} kind="feel" onClose={close} question="Does it also change slowly, all by itself?"
                    hint="Shown faster here, so you can see it."
                    items={FEELS.map(feel => ({ id: feel.id, name: feel.name, note: feel.description, icon: FeelIcon[feel.id] }))}
                    current={current} colours={swatchPictureColours(swatch)} onChoose={choose}>
          {children}
        </ChoiceTray>
      )}
    </div>
  );
}

