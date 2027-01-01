import './strip-start.css';
import { useEffect, useState } from 'react';
import { STARTER_PRIMITIVES } from '../../../lib/layoutPrimitives.js';
import { DENSITY_OPTIONS, clampLedCount } from '../../../lib/layoutGeometry.js';
import { LedChipsetSelect } from '../shared/LedChipsetSelect.jsx';

function PrimitiveIcon({ type }) {
  if (type === 'circle') return <circle cx="24" cy="14" r="9"/>;
  if (type === 'square') return <rect x="15" y="5" width="18" height="18" rx="1"/>;
  if (type === 'rings') return <><circle cx="24" cy="14" r="11"/><circle cx="24" cy="14" r="7"/><circle cx="24" cy="14" r="3"/></>;
  if (type === 'spiral') return <path d="M24 14 m0 -2 a2 2 0 0 1 2 2 a4 4 0 0 1 -4 4 a6.5 6.5 0 0 1 -6.5 -6.5 a9 9 0 0 1 9 -9 a11.5 11.5 0 0 1 11.5 11.5"/>;
  if (type === 'grid') return <path d="M9 5 H39 M39 11 H9 M9 17 H39 M39 23 H9"/>;
  if (type === 'free') return <path d="M7 20 C13 3 20 25 28 9 S39 8 42 18"/>;
  return <path d="M7 20 L41 8"/>;
}

const formatMetres = value => (Number(value) >= 10 ? Number(value).toFixed(1) : Number(value).toFixed(2));

export function PrimitiveStarter({ currentPixelCount, defaultDensity, ledType, onLedTypeChange, onCreate, onFreeDraw, onImport, onPreviewChange, compact = false }) {
  const [selected, setSelected] = useState('line');
  const [ledCount, setLedCount] = useState(currentPixelCount);
  const [density, setDensity] = useState(defaultDensity);
  const [lengthM, setLengthM] = useState(currentPixelCount / defaultDensity);
  const [lengthDraft, setLengthDraft] = useState(() => formatMetres(currentPixelCount / defaultDensity));
  const freeDraw = selected === 'free';

  // Surface the resolved values so the canvas can ghost-preview the primitive
  // live. onPreviewChange must be referentially stable (it is a state setter
  // upstream) — otherwise this effect would loop on every render.
  useEffect(() => {
    onPreviewChange?.({ shape: selected, ledCount: clampLedCount(ledCount), density, lengthM });
  }, [onPreviewChange, selected, ledCount, density, lengthM]);
  useEffect(() => () => onPreviewChange?.(null), [onPreviewChange]);

  const setLinkedCount = rawValue => {
    const count = clampLedCount(rawValue);
    const nextLength = count / density;
    setLedCount(count);
    setLengthM(nextLength);
    setLengthDraft(formatMetres(nextLength));
  };
  const setLinkedDensity = nextDensity => {
    const nextLength = clampLedCount(ledCount) / nextDensity;
    setDensity(nextDensity);
    setLengthM(nextLength);
    setLengthDraft(formatMetres(nextLength));
  };
  const commitLength = () => {
    const nextLength = Number(lengthDraft);
    if (!Number.isFinite(nextLength) || nextLength <= 0) {
      setLengthDraft(formatMetres(lengthM));
      return;
    }
    setLengthM(nextLength);
    setLedCount(clampLedCount(Math.round(nextLength * density)));
    setLengthDraft(formatMetres(nextLength));
  };

  return (
    <section className={`la-primitive-starter${compact ? ' is-compact' : ''}`} data-testid="layout-primitive-picker" aria-label="Start a layout">
      {/* On a phone the drawer's own bar carries the name and Import. */}
      {!compact && <><div className="la-primitive-heading">
        <strong>Start your layout</strong>
        {onImport && <button type="button" className="la-primitive-import" onClick={onImport}>Import SVG</button>}
      </div>
      <p className="la-primitive-intro">
        Import an SVG or choose a shape. Enter the real LED count to space the lights.
      </p></>}
      <div className="la-primitive-grid" role="group" aria-label="Layout shape">
        {STARTER_PRIMITIVES.map(primitive => (
          <button
            type="button"
            key={primitive.key}
            className={selected === primitive.key ? 'is-selected' : ''}
            aria-pressed={selected === primitive.key}
            aria-label={compact ? primitive.label : undefined}
            onClick={() => setSelected(primitive.key)}>
            <svg viewBox="0 0 48 28" aria-hidden="true">
              <PrimitiveIcon type={primitive.key}/>
            </svg>
            <span>{compact && primitive.key === 'free' ? 'Draw' : primitive.label}</span>
          </button>
        ))}
      </div>
      <div className="la-primitive-physical" role="group" aria-label="Strip dimensions">
        <strong className="la-dimensions-title">{STARTER_PRIMITIVES.find(shape => shape.key === selected).label} dimensions</strong>
        <div className="la-primitive-dimensions">
          <label>
            <span>LEDs</span>
            <input type="number" min="1" step="1"
                   value={ledCount}
                   aria-label="Starting strip LEDs"
                   inputMode="numeric"
                   onFocus={e => e.target.select()}
                   onChange={e => setLinkedCount(e.target.value)}/>
          </label>
          <label>
            <span>Length</span>
            <input type="number" min="0.001" step="0.001"
                   value={lengthDraft}
                   aria-label="Starting strip size in metres"
                   inputMode="decimal"
                   onFocus={e => e.target.select()}
                   onChange={e => setLengthDraft(e.target.value)}
                   onBlur={commitLength}
                   onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}/>
            <em>m</em>
          </label>
          {compact && (
            <select className="la-gpio-select" aria-label="Starting strip density" value={density}
                    onChange={e => setLinkedDensity(Number(e.target.value))}>
              {DENSITY_OPTIONS.map(option => <option key={option} value={option}>{option}/m</option>)}
            </select>
          )}
        </div>
        {!compact && <div className="la-primitive-density" data-testid="primitive-density-control"
             role="group" aria-label="Starting strip density">
          {DENSITY_OPTIONS.map(option => (
            <button key={option} type="button"
                    className={density === option ? 'is-selected' : ''}
                    aria-label={`${option} LEDs/m`}
                    aria-pressed={density === option}
                    onClick={() => setLinkedDensity(option)}>{option}/m</button>
          ))}
        </div>}
      </div>
      {onLedTypeChange && (
        <LedChipsetSelect value={ledType} onChange={onLedTypeChange}
                          groupLabel="Starting strip LED chipset"/>
      )}
      <div className="la-primitive-action">
        <span>{freeDraw ? 'Place points directly on the canvas.' : `${ledCount} LEDs · ${density}/m`}</span>
        <button
          type="button"
          className="btn primary"
          aria-label={freeDraw ? 'Start drawing' : `Create ${selected}`}
          onClick={() => freeDraw ? onFreeDraw() : onCreate(selected, clampLedCount(ledCount), density, lengthM)}>
          {freeDraw ? 'Start drawing' : `Create ${selected}`}
        </button>
      </div>
    </section>
  );
}
