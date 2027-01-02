import React, { useEffect, useRef, useState } from 'react';
import {
  cardActionLabel, clearCardActionTrail, formatCardActionTrail, layoutSummary, readCardActionTrail,
  betweenPreviewText, earlierPreviewText, frameCountText, frameTimeoutText, pauseText, recentSaveTiming, saveReasonText, subscribeCardActionTrail, tabReasonText, timingHeading,
} from '../../lib/cardActionTrail.js';
import { CURRENT_BOOT_MAX_AGE_MS, currentBootReport } from '../../lib/cardCrashReport.js';
import './card-action-trail.css';

const titles = {
  switch: 'Card switch', pattern: 'Pattern change', composition: 'Composition change', 'layout-edit': 'Layout edit', group: 'Group playback', save: 'Save to card',
  usb: 'USB check', install: 'Software installation', restore: 'Project restore', release: 'Release control',
};

function summary(event) {
  const outcome = event.step === 'ok' && event.code === 'preview-only' ? 'preview only'
    : event.kind === 'switch' && event.step === 'draft'
      ? event.code === 'mismatch' ? 'editing a separate draft' : 'editing a draft · match unverified'
    : event.step === 'ok' && event.code === 'opened' && event.kind === 'restore' ? 'project opened'
    : event.step === 'ok' && event.code === 'opened' && ['usb', 'install'].includes(event.kind) ? 'card identified'
    : event.step === 'ok' ? 'confirmed' : event.step === 'start' ? 'started' : event.step;
  const duration = event.elapsed < 1000 ? event.elapsed + ' ms' : (event.elapsed / 1000).toFixed(1) + ' s';
  const reason = saveReasonText(event.saveReason) || tabReasonText(event);
  const result = layoutSummary(event) || (event.step === 'timer' && reason ? reason : [titles[event.kind], outcome, reason].filter(Boolean).join(' · '));
  return ['#' + event.click, result, duration, event.studioBuild && 'Studio ' + event.studioBuild].filter(Boolean).join(' · ');
}

const durationLabel = ms => ms < 1000 ? ms + ' ms' : (ms / 1000).toFixed(1) + ' s';

function SaveTiming({ timing }) {
  const between = betweenPreviewText(timing.betweenCounts);
  const title = timing.kind === 'composition' ? 'Composition'
    : timing.patternId && timing.patternId[0].toUpperCase() + timing.patternId.slice(1);
  return (
    <div className="check-timing" data-testid="save-timing">
      <strong>{timingHeading(timing)}</strong>
      <p>{title && title + ' · '}Card {timing.cardId}</p>
      <dl>
        {timing.firstFrameMs != null && <div><dt>First frame</dt><dd>{durationLabel(timing.firstFrameMs)}</dd></div>}
        <div><dt>Wait before save</dt><dd>{durationLabel(timing.untilWriteMs)}</dd></div>
        {timing.pausedMs > 0 && <div><dt>Paused</dt><dd>{durationLabel(timing.pausedMs)}</dd></div>}
        <div><dt>Save step</dt><dd>{durationLabel(timing.completionMs)}</dd></div>
      </dl>
      {!timing.verified && <p>{timing.result}</p>}
      {timing.pauseCount > 0 && <p>{pauseText(timing)}</p>}
      {timing.pausedMs > 0 && <p>Pauses in the final countdown are part of the wait before saving.</p>}
      {timing.reset && <p>{timing.reset} · {durationLabel(timing.resetAt)} after {timing.kind === 'layout-edit' ? 'edit' : 'selection'}.</p>}
      {timing.earlierCounts !== undefined && <p>{earlierPreviewText(timing.earlierCounts)}</p>}
      {between && <p>{between}</p>}
      {timing.counts && <>
        <p>Final preview · {frameCountText(timing.counts)}</p>
        {timing.counts.frameTimeouts > 0 && <p>{frameTimeoutText(timing.counts)}</p>}
        <p>Long gaps exceed 1.5 s between confirmations. A gap can include several timeouts. Errors count final frame attempts.</p>
        {timing.counts.frameTimeouts > 0 &&
          <p>“After headers” means the card started replying. Checks can overlap the same frame without causing the delay.</p>}
        {timing.counts.gaps > 0 && timing.counts.slowSends != null &&
          <p>“During send” means a send took over 1.5 s. “Before send” means Studio waited that long to start the next send.</p>}
      </>}
    </div>
  );
}

// A quiet tab may receive no further events. Expire the display locally
// on the first millisecond outside this reply's inclusive freshness window.
function useBootReading(link) {
  const [, refresh] = useState(0);
  const now = Date.now();
  const boot = currentBootReport(link, now);
  const repliedAt = Date.parse(link?.acknowledgedAt);
  const expiresAt = repliedAt + CURRENT_BOOT_MAX_AGE_MS + 1;
  const deadline = boot ? expiresAt : null;
  useEffect(() => {
    if (deadline == null) return;
    const expire = () => refresh(value => value + 1);
    const onVisibility = () => {
      if (!document.hidden && Date.now() >= deadline) expire();
    };
    const timer = setTimeout(expire, Math.max(0, deadline - Date.now()));
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [deadline]);
  return { boot, stale: now >= expiresAt && Boolean(currentBootReport(link, repliedAt)) };
}

// This line is only shown in Studio. Never include it in the stored trail
// or clipboard text. Match the current boot before labeling the selection.
function ActiveCard({ link, trail, boot, stale }) {
  const status = link?.readiness;
  const id = link?.card?.id;
  if (!id || !link.validatedBootId || status?.bootId !== link.validatedBootId || status.cardId !== id ||
    (link.expectedCard?.id && link.expectedCard.id !== id)) return <p>No current card verified.</p>;
  const pattern = status.currentPatternId;
  return <p className="check-current" data-testid="check-current">
    <strong>Selected card</strong> {id} · log label {cardActionLabel(trail, id)}
    {status.buildNumber > 0 && <> · firmware build {status.buildNumber}</>}
    {status.projectRevision != null && <> · revision {status.projectRevision}</>}
    {status.projectName && <><br />Installed project · {status.projectName}</>}
    {pattern && <><br />Last reported pattern · {pattern}</>}
    {stale && <><br />Last reply is out of date. Card details may have changed.</>}
    {boot && <span data-testid="check-current-boot">
      <br />Current boot · <strong>{boot.bootLabel}</strong>
      <br />Reported reset · {boot.reset}
      <br />Uptime at last reply · {boot.uptime}
    </span>}
  </p>;
}

// A successful save can itself restart the card. Compare only the final
// stored receipt with a later reading. Short labels can disprove a match,
// never establish one.
function earlierSaveReason(trail, latest, link) {
  if (latest?.kind !== 'save' || !['ok', 'layout'].includes(latest.step)) return '';
  const stored = trail.recent.findLast(event => event.click === latest.click && event.kind === 'save'
    && event.step === 'ok' && event.code === 'stored');
  if (!stored || Date.parse(link.acknowledgedAt) < stored.at) return '';
  const status = link.readiness;
  const differs = key => {
    const label = cardActionLabel(trail, status[key]);
    return label && stored[key] && label !== stored[key];
  };
  if (differs('cardId')) return 'Different card';
  if (differs('projectId')) return 'Different project';
  if (stored.revision != null && Number.isSafeInteger(status.projectRevision) && status.projectRevision >= 0
    && stored.revision !== status.projectRevision) return 'Different revision';
  return differs('bootId') ? 'Different boot' : '';
}

export function CardActionTrail({ onClose, link }) {
  const [trail, setTrail] = useState(readCardActionTrail);
  const [message, setMessage] = useState('');
  useEffect(() => {
    const refresh = () => { setTrail(readCardActionTrail()); setMessage(''); };
    const unsubscribe = subscribeCardActionTrail(refresh);
    refresh();
    return unsubscribe;
  }, []);
  const latest = trail.recent.at(-1);
  const { boot, stale } = useBootReading(onClose ? link : null);
  const earlier = boot && earlierSaveReason(trail, latest, link);
  const issue = trail.frozen.at(-1);
  const timing = recentSaveTiming(trail);
  const text = latest ? formatCardActionTrail(trail) : '';
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setMessage('Copied. Paste the check into a message.');
    } catch {
      setMessage('Select the text below and copy it by hand.');
    }
  };
  if (!onClose && !latest && !issue && !trail.firstIssue) {
    return (
      <section className="card-support-panel check-empty" aria-label="Latest check" data-testid="card-action-trail">
        <p data-testid="card-action-summary">No card actions recorded in this tab.</p>
        {!trail.persistent && <p>Storage is unavailable.</p>}
      </section>
    );
  }
  return (
    <section className="card-support-panel" aria-label="Recent check" data-testid="card-action-trail">
      <div className="check-heading">
        <h2>Recent check</h2>
        {onClose && <button type="button" className="btn" onClick={onClose}>Close</button>}
      </div>
      {onClose && <ActiveCard link={link} trail={trail} boot={boot} stale={stale} />}
      {latest && <div className="trail-ident">
        <h3>Action history</h3>
        <time dateTime={new Date(latest.at).toISOString()}>{new Date(latest.at).toLocaleString()}</time>
        {latest.cardId && <span>Card {latest.cardId}</span>}
      </div>}
      {earlier && <p><strong>Earlier save</strong> · {earlier}</p>}
      <p data-testid="card-action-summary">{latest ? summary(latest) : 'No card actions recorded in this tab yet.'}</p>
      {timing && <SaveTiming timing={timing} />}
      {trail.firstIssue && trail.firstIssue.click !== issue?.click && <p>First issue in this tab · {summary(trail.firstIssue)}</p>}
      {issue && issue.click !== latest?.click && <p>Last issue · {summary(issue)}</p>}
      {latest && <p>Each number follows one action. A failure, blocked action or unverified offline copy keeps the previous 30 seconds.
        {' '}Card and project names stay private.</p>}
      {!trail.persistent && <p>Storage is unavailable. Copy the check before reloading.</p>}
      <div className="set-actions">
        <button type="button" className="btn primary" onClick={copy} disabled={!latest}>Copy recent check</button>
        {!onClose && <button type="button" className="btn history-clear" onClick={clearCardActionTrail} disabled={!latest}>Clear recent check</button>}
      </div>
      {message && <p role="status">{message}</p>}
      {latest && <textarea readOnly className="set-json" data-testid="card-action-text" aria-label="Recent check details" value={text} />}
    </section>
  );
}

// Keep Patterns mounted. Visiting Support during a quiet save would
// release the stream and lose the very countdown being inspected.
export function CardCheckDialog({ onClose, link }) {
  const ref = useRef(null);
  useEffect(() => {
    const node = ref.current;
    node.showModal();
    return () => node.close();
  }, []);
  return (
    <dialog ref={ref} className="card-check-dialog" aria-label="Recent check"
            onCancel={onClose} onKeyDown={event => event.stopPropagation()}>
      <CardActionTrail onClose={onClose} link={link} />
    </dialog>
  );
}
