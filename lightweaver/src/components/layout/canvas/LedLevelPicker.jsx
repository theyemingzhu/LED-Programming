import { LED_PREVIEW_LEVELS } from '../../../lib/ledPreviewLevel.js';

// Four tiny bars in the status bar: how bright the LEDs look on the canvas.
export function LedLevelPicker({ level, onChange }) {
  return (
    <span className="lw-led-level" role="radiogroup" aria-label="LED brightness on the canvas" data-testid="led-level"
          title="How bright the LEDs look here. View only: the card is not changed.">
      {LED_PREVIEW_LEVELS.map((item, i) => (
        <button key={item.id} type="button" role="radio" aria-checked={level === item.id} aria-label={item.label}
                title={`${item.label} (view only)`} data-testid={`led-level-${item.id}`}
                data-on={LED_PREVIEW_LEVELS.findIndex(x => x.id === level) >= i || undefined}
                style={{ '--bar': i + 1 }} onClick={() => onChange(item.id)}/>
      ))}
    </span>
  );
}
