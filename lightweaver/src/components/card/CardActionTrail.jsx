import React, { useEffect, useState } from 'react';
import {
  clearCardActionTrail, formatCardActionTrail, layoutSummary, readCardActionTrail, saveReasonText, subscribeCardActionTrail,
} from '../../lib/cardActionTrail.js';

const titles = {
  switch: 'Card switch', pattern: 'Pattern change', group: 'Group playback', save: 'Save to card',
  usb: 'USB check', install: 'Software installation', restore: 'Project restore', release: 'Release control',
};

function summary(event) {
  const outcome = event.step === 'ok' && event.code === 'preview-only' ? 'preview only'
    : event.step === 'ok' && event.code === 'opened' && event.kind === 'restore' ? 'project opened'
    : event.step === 'ok' && event.code === 'opened' && ['usb', 'install'].includes(event.kind) ? 'card identified'
    : event.step === 'ok' ? 'confirmed' : event.step === 'start' ? 'started' : event.step;
  const duration = event.elapsed < 1000 ? event.elapsed + ' ms' : (event.elapsed / 1000).toFixed(1) + ' s';
  const reason = saveReasonText(event.saveReason);
  const result = layoutSummary(event) || (event.step === 'timer' && reason ? reason : [titles[event.kind], outcome, reason].filter(Boolean).join(' · '));
  return '#' + event.click + ' · ' + result + ' · ' + duration;
}

export function CardActionTrail() {
  const [trail, setTrail] = useState(readCardActionTrail);
  const [message, setMessage] = useState('');
  useEffect(() => {
    const refresh = () => { setTrail(readCardActionTrail()); setMessage(''); };
    const unsubscribe = subscribeCardActionTrail(refresh);
    refresh();
    return unsubscribe;
  }, []);
  const latest = trail.recent.at(-1);
  const issue = trail.frozen.at(-1);
  const text = latest ? formatCardActionTrail(trail) : '';
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setMessage('Copied. Paste the check into a message.');
    } catch {
      setMessage('Select the text below and copy it by hand.');
    }
  };
  return (
    <section className="card-support-panel" aria-label="Recent check" data-testid="card-action-trail">
      <h2>Recent check</h2>
      <p data-testid="card-action-summary">{latest ? summary(latest) : 'No card actions recorded in this tab yet.'}</p>
      {issue && issue.click !== latest?.click && <p>Last issue · {summary(issue)}</p>}
      {latest && <p>Each number follows one action. A failed or blocked action keeps the previous 30 seconds.
        {' '}Card and project names stay private.</p>}
      {!trail.persistent && <p>Storage is unavailable. Copy the check before reloading.</p>}
      <div className="set-actions">
        <button type="button" className="btn primary" onClick={copy} disabled={!latest}>Copy recent check</button>
        <button type="button" className="btn" onClick={clearCardActionTrail} disabled={!latest}>Clear recent check</button>
      </div>
      {message && <p role="status">{message}</p>}
      {latest && <textarea readOnly className="set-json" data-testid="card-action-text" aria-label="Recent check details" value={text} />}
    </section>
  );
}
