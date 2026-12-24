// The Wi-Fi walk itself: five drawn cards, moved with Next, Back, a swipe, the
// arrow keys and the dots. The guide shows it in a dialog (OwnerGuide.jsx) and
// the phone player in its own page (client/ClientWifi.jsx). The words are in
// lib/ownerGuide.js. The last button is the way on, not an ending: whoever
// shows the walk says what it does.
import { useEffect, useRef, useState } from 'react';

import { wifiSteps } from '../../lib/ownerGuide.js';
import { GuideArt } from './guideArt.jsx';
import './guide.css';

const SWIPE = 40;

export function WifiSteps({ cardId = '', titleId, nextRef = null, doneLabel = 'Done', onDone }) {
  const steps = wifiSteps(cardId);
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
      <div className="guide-walk-stage" data-testid="owner-guide-wifi"
        onTouchStart={event => { touch.current = event.changedTouches[0]?.clientX ?? null; }}
        onTouchEnd={event => {
          const start = touch.current;
          touch.current = null;
          const end = event.changedTouches[0]?.clientX;
          if (start === null || end === undefined) return;
          if (end - start <= -SWIPE) go(index + 1);
          else if (end - start >= SWIPE) go(index - 1);
        }}>
        <div className="guide-slide" key={step.id} data-dir={dir} data-testid="owner-guide-card" data-step={step.id}
          role="group" aria-roledescription="step" aria-label={`Step ${index + 1} of ${steps.length}`}>
          <div className="guide-card-art"><GuideArt id={step.art} network={step.network} /></div>
          <div className="guide-card-copy" aria-live="polite">
            <h2 id={titleId}>{step.headline}</h2>
            <p>{step.line}</p>
          </div>
        </div>
      </div>
      <div className="guide-dots" role="group" aria-label="Steps">
        {steps.map((item, at) => (
          <button key={item.id} type="button" className="guide-dot" aria-label={`Step ${at + 1} of ${steps.length}`}
            aria-current={at === index ? 'step' : undefined} data-testid={`owner-guide-dot-${at + 1}`} onClick={() => go(at)} />
        ))}
      </div>
      <div className="guide-walk-nav">
        <button type="button" className="btn" data-testid="owner-guide-back" disabled={index === 0} onClick={() => go(index - 1)}>Back</button>
        <button ref={nextRef} type="button" className="btn primary" data-testid="owner-guide-next"
          onClick={() => (last ? onDone() : go(index + 1))}>{last ? doneLabel : 'Next'}</button>
      </div>
    </>
  );
}
