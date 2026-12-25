// The steps of a guide as picture cards, one at a time: moved with Next, Back, a
// swipe, the arrow keys and the dots. The Wi-Fi walk (WifiSteps.jsx) and the
// picture guides (OwnerGuide.jsx) are both this. `picture` draws a step.
// With `onShow` every card has one main button that goes to the real control;
// without it Next is the main button.
import { useEffect, useRef, useState } from 'react';

import { GUIDE_SHOW } from '../../lib/ownerGuide.js';
import './guide.css';

const SWIPE = 40;

export function GuideSteps({ steps, picture, testId, titleId, nextRef = null, doneLabel = 'Done', onDone, onShow = null }) {
  const [index, setIndex] = useState(0);
  const [dir, setDir] = useState('next');
  const touch = useRef(null);
  const last = index === steps.length - 1;
  const step = steps[index];
  const go = to => {
    if (to < 0 || to >= steps.length || to === index) return;
    setDir(to > index ? 'next' : 'back');
    setIndex(to);
  };
  const goRef = useRef(go);
  goRef.current = go;
  const indexRef = useRef(index);
  indexRef.current = index;
  useEffect(() => {
    const onKeyDown = event => {
      if (event.key === 'ArrowRight') { event.preventDefault(); goRef.current(indexRef.current + 1); }
      else if (event.key === 'ArrowLeft') { event.preventDefault(); goRef.current(indexRef.current - 1); }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);
  return (
    <>
      <div className="guide-walk-stage" data-testid={testId}
        onTouchStart={event => { touch.current = event.changedTouches[0]?.clientX ?? null; }}
        onTouchEnd={event => {
          const start = touch.current;
          touch.current = null;
          const end = event.changedTouches[0]?.clientX;
          if (start === null || end === undefined) return;
          if (end - start <= -SWIPE) go(index + 1);
          else if (end - start >= SWIPE) go(index - 1);
        }}>
        <div className="guide-slide" key={step.id || step.pointer} data-dir={dir} data-testid="owner-guide-card" data-step={step.id || step.pointer}
          role="group" aria-roledescription="step" aria-label={`Step ${index + 1} of ${steps.length}`}>
          {picture(step)}
          <div className="guide-card-copy" aria-live="polite">
            <h2 id={titleId}>{step.headline}</h2>
            <p>{step.line}</p>
          </div>
        </div>
      </div>
      <div className="guide-dots" role="group" aria-label="Steps">
        {steps.map((item, at) => (
          <button key={item.id || item.pointer} type="button" className="guide-dot" aria-label={`Step ${at + 1} of ${steps.length}`}
            aria-current={at === index ? 'step' : undefined} data-testid={`owner-guide-dot-${at + 1}`} onClick={() => go(at)} />
        ))}
      </div>
      {onShow && (
        <div className="guide-card-actions">
          <button ref={nextRef} type="button" className="btn primary" data-testid="owner-guide-show" onClick={() => onShow(step)}>{GUIDE_SHOW}</button>
        </div>
      )}
      <div className="guide-walk-nav" data-even={onShow ? 'yes' : undefined}>
        <button type="button" className="btn" data-testid="owner-guide-back" disabled={index === 0} onClick={() => go(index - 1)}>Back</button>
        <button ref={onShow ? null : nextRef} type="button" className={onShow ? 'btn' : 'btn primary'} data-testid="owner-guide-next"
          onClick={() => (last ? onDone() : go(index + 1))}>{last ? doneLabel : 'Next'}</button>
      </div>
    </>
  );
}
