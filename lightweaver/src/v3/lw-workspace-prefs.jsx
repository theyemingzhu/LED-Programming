import { IconLayout } from '../components/card/CardIcons.jsx';
import { useEffect, useId, useState } from 'react';
import {
  WORKSPACE_PREFS_EVENT, readDensity, readLightsDownLevel, readShowSelectionPref, readTextSize,
  setDensity, setLightsDownLevel, setShowSelectionPref, setTextSize,
} from '../lib/workspacePrefs.js';

// Preferences > Workspace: how roomy, how large and how quiet the workspace is.
// Each choice is kept in this browser and applied at once. The View menu's
// "Lights down while playing" and "Show selection on canvas" are the same settings.

function Choice({ label, hint, options, value, onChange, testId }) {
  const labelId = useId();
  return (
    <div className="set-row" data-testid={testId}>
      <div className="set-k"><span className="kk" id={labelId}>{label}</span>{hint && <span className="hh">{hint}</span>}</div>
      <div className="set-v">
        <div className="mini-seg" role="group" aria-labelledby={labelId}>
          {options.map(([id, text]) => (
            <button type="button" key={id} className={value === id ? 'on' : ''} aria-pressed={value === id}
                    data-testid={`${testId}-${id}`} onClick={() => onChange(id)}>{text}</button>
          ))}
        </div>
      </div>
    </div>
  );
}

export function WorkspacePrefsSection({ children }) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const sync = () => setTick(count => count + 1);
    window.addEventListener(WORKSPACE_PREFS_EVENT, sync);
    return () => window.removeEventListener(WORKSPACE_PREFS_EVENT, sync);
  }, []);
  return (
    <section className="card set-card" data-testid="workspace-prefs">
      <div className="sec-h"><IconLayout /><span className="t">Workspace</span><span className="m">Kept in this browser</span></div>
      {children}
      <Choice testId="pref-density" label="Panel density" hint="Row height in the Layout panels"
              options={[['compact', 'Compact'], ['comfortable', 'Comfortable']]} value={readDensity()} onChange={setDensity}/>
      <Choice testId="pref-text" label="Text size" hint="Panel and field text"
              options={[['standard', 'Standard'], ['larger', 'Larger']]} value={readTextSize()} onChange={setTextSize}/>
      <Choice testId="pref-lights-down" label="Lights down strength" hint="How far the panels dim while a look plays"
              options={[['off', 'Off'], ['gentle', 'Gentle'], ['deep', 'Deep']]} value={readLightsDownLevel()} onChange={setLightsDownLevel}/>
      <Choice testId="pref-show-selection" label="Show selection on canvas" hint="Off keeps only a thin line beside the strip"
              options={[['on', 'On'], ['off', 'Off']]} value={readShowSelectionPref() ? 'on' : 'off'} onChange={id => setShowSelectionPref(id === 'on')}/>
    </section>
  );
}
