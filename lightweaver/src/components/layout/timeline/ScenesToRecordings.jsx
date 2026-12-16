import { useEffect, useMemo, useRef, useState } from 'react';
import { useProject } from '../../../state/ProjectContext.jsx';
import { recordScenes, scenesNeedingRecording } from '../../../lib/sceneRecordingConversion.js';

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

/**
 * The old Show › Scenes tab is gone; its scenes play in the Timeline as
 * recordings. A project that still holds scenes without a recording shows this
 * one card at the top of the Timeline until they are recorded.
 */
export function ScenesToRecordings({ onRecorded }) {
  const project = useProject();
  const pending = useMemo(
    () => scenesNeedingRecording(project.expressionScenes, project.standaloneController),
    [project.expressionScenes, project.standaloneController],
  );
  const [run, setRun] = useState({ status: 'idle' });
  const abortRef = useRef(null);
  const projectRef = useRef(project);
  projectRef.current = project;
  // Recording takes a while; the save must use the project as it is when it ends.
  const onRecordedRef = useRef(onRecorded);
  onRecordedRef.current = onRecorded;
  useEffect(() => () => abortRef.current?.abort(), []);

  const busy = run.status === 'recording';
  if (!pending.length && run.status !== 'done' && !busy) return null;

  async function start() {
    const controller = new AbortController();
    abortRef.current = controller;
    setRun({ status: 'recording', index: 0, total: pending.length, name: pending[0]?.name });
    const result = await recordScenes({
      items: pending, project: projectRef.current, controller: projectRef.current.standaloneController,
      signal: controller.signal,
      onProgress: progress => setRun({ status: 'recording', ...progress }),
    });
    abortRef.current = null;
    const added = result.recorded.length ? onRecordedRef.current(result.controller, result.recorded) : 0;
    setRun({ status: 'done', recorded: result.recorded.length, added, failed: result.failed, cancelled: result.cancelled });
  }

  const changed = pending.filter(item => item.state === 'changed').length;
  return (
    <div className="tl-scenes" role="region" aria-label="Scenes from the old Scenes tab" data-testid="timeline-scenes">
      {run.status === 'idle' && <>
        <div className="tl-scenes-text">
          <strong>{pending.length === 1 ? 'One scene to bring into the Timeline' : `${pending.length} scenes to bring into the Timeline`}</strong>
          <span>
            Scenes now play here as recordings, one Moment each, exactly as they looked.
            {changed ? ` ${changed === 1 ? 'One was' : `${changed} were`} edited since its last recording and will be recorded again.` : ''}
          </span>
        </div>
        <button type="button" className="btn primary" data-testid="timeline-scenes-record" onClick={() => { void start(); }}>
          {pending.length === 1 ? 'Record it' : `Record all ${pending.length}`}
        </button>
      </>}
      {busy && <>
        <div className="tl-scenes-text" aria-live="polite">
          <strong>Recording {run.index + 1} of {run.total}</strong>
          <span>{run.name}</span>
        </div>
        <button type="button" className="btn" data-testid="timeline-scenes-cancel" onClick={() => abortRef.current?.abort()}>Stop</button>
      </>}
      {run.status === 'done' && <>
        <div className="tl-scenes-text" aria-live="polite" data-testid="timeline-scenes-result">
          <strong>{run.recorded
            ? `${plural(run.recorded, 'scene')} recorded${run.added ? `, ${plural(run.added, 'Moment')} added at the end` : ''}.`
            : run.cancelled ? 'Stopped before anything was recorded.' : 'Nothing was recorded.'}</strong>
          {run.failed.map(item => <span key={item.id}>{item.name}: {item.reason}</span>)}
          {run.cancelled && run.recorded > 0 && <span>Stopped. The rest can be recorded later from here.</span>}
        </div>
        <button type="button" className="btn" data-testid="timeline-scenes-done" onClick={() => setRun({ status: 'idle' })}>
          {pending.length ? 'Try again' : 'Done'}
        </button>
      </>}
    </div>
  );
}
