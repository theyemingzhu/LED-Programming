// Reports on the Artworks list: every piece someone told you is dark, what it
// most likely means, and the two answers to it. The email links here with
// report=<id>, and with seen=1 when its "I've seen it" was pressed.
// Contract: docs/dark-piece.md.
import { useEffect, useRef, useState } from 'react';

import { likelyCause, reportTitle, triedText } from '../../lib/darkPiece.js';
import './dark-reports.css';

function linkedReport() {
  const params = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  return { id: params.get('report') || '', seen: params.get('seen') === '1' };
}

function dayText(iso) {
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? '' : at.toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}

// What was tried and what the card did, as one line of plain sentences.
function factsLine(report) {
  return [
    report.restarted ? 'They restarted its power.' : 'They have not restarted it.',
    report.answered === true ? 'The card answers.' : report.answered === false ? 'The card is not answering.' : '',
    report.brownouts ? `It lost power ${report.brownouts} times.` : '',
  ].filter(Boolean).join(' ');
}

function mailto(report) {
  const body = [
    '', '', `About: ${reportTitle(report)}`, ...(report.note ? [`You wrote: ${report.note}`] : []), `Tried: ${triedText(report)}`,
  ].join('\n');
  return `mailto:${report.replyEmail}?subject=${encodeURIComponent(report.name || 'Your piece')}&body=${encodeURIComponent(body)}`;
}

// Read when the list opens and after a press, never on a timer.
export function useDarkReports(library, allowed) {
  const [reports, setReports] = useState(null);
  const [problem, setProblem] = useState('');
  const answered = useRef(false);
  const live = useRef(true);
  const answer = async (id, kind) => {
    const result = await library.answerReport(id, kind);
    if (!live.current) return;
    if (!result.ok) { if (result.reason !== 'stale-session') setProblem(result.error?.message || 'That could not be done. Try again.'); return; }
    setProblem('');
    const list = await library.listReports();
    if (live.current && list.ok) setReports(list.value);
  };
  useEffect(() => {
    live.current = true;
    if (!allowed) return undefined;
    library.listReports().then(result => {
      if (!live.current) return;
      if (!result.ok) { if (result.reason !== 'stale-session') setProblem('Reports from owners could not be read.'); return; }
      setReports(result.value);
      const linked = linkedReport();
      if (linked.seen && !answered.current && result.value.some(report => report.id === linked.id && !report.seenAt)) {
        answered.current = true;
        void answer(linked.id, 'seen');
      }
    });
    return () => { live.current = false; };
    // The account decides a read. The library object changes with every refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allowed]);
  return { reports, problem, answer };
}

function ReportCard({ report, linked, onAnswer }) {
  const [busy, setBusy] = useState(false);
  const act = async kind => { setBusy(true); await onAnswer(report.id, kind); setBusy(false); };
  const photo = `/api/library/reports/${encodeURIComponent(report.id)}/photo`;
  return (
    <article className="dark-report" data-testid="dark-report" data-seen={report.seenAt ? 'yes' : 'no'} data-linked={linked ? 'yes' : undefined}
      tabIndex={linked ? -1 : undefined} aria-label={reportTitle(report)}>
      {report.hasPhoto && <a href={photo} target="_blank" rel="noopener"><img src={photo} alt={`Photo of ${report.name || 'the piece'} from its owner`} /></a>}
      <div className="dark-report-copy">
        <h4>{reportTitle(report)}</h4>
        <p className="dark-report-meta">{[report.placeName || report.registryCode, dayText(report.createdAt)].filter(Boolean).join(', ')}</p>
        <p className="dark-report-cause">{likelyCause(report)}</p>
        {report.note && <blockquote>{report.note}</blockquote>}
        <p>{factsLine(report)}</p>
        <div className="dark-report-actions">
          {report.seenAt ? <span className="dark-report-meta">Seen {dayText(report.seenAt)}</span>
            : <button type="button" className="btn primary" disabled={busy} data-testid="dark-report-seen" onClick={() => void act('seen')}>I’ve seen it</button>}
          <a className="btn" href={mailto(report)} data-testid="dark-report-write">Write to the owner</a>
          <button type="button" className="btn" disabled={busy} data-testid="dark-report-back" onClick={() => void act('back-on')}>It’s back on</button>
        </div>
      </div>
    </article>
  );
}

function showReports(panel) {
  const target = panel?.querySelector('[data-linked="yes"]') || panel;
  target?.focus({ preventScroll: true });
  target?.scrollIntoView({ block: 'start' });
}

// The slot is the same size before and after the request, even on a wrapped header.
export function DarkReportsButton({ reports, problem, panelRef }) {
  const count = reports?.length || 0;
  const label = problem ? 'Reports need attention'
    : count === 1 ? `Reports from owners, 1 open. ${reportTitle(reports[0])}` : `Reports from owners, ${count} open`;
  return (
    <span className="dark-reports-slot" aria-live="polite" aria-atomic="true">
      {(count > 0 || problem) && (
        <button type="button" className="btn ghost-sm" data-testid="dark-reports-open" aria-label={label}
          title={label} onClick={() => showReports(panelRef.current)}>
          Reports {problem ? '!' : count > 99 ? '99+' : count}
        </button>
      )}
    </span>
  );
}

export function DarkReports({ reports, problem, onAnswer, panelRef }) {
  const [linked] = useState(() => linkedReport().id);
  const visited = useRef(false);
  useEffect(() => {
    // Follow an explicit email link once. A normal list refresh or an answer
    // must not take the keyboard away from the worker.
    if (!linked || visited.current || !reports?.some(report => report.id === linked)) return;
    visited.current = true;
    if (document.activeElement === document.body) showReports(panelRef.current);
  }, [linked, reports, panelRef]);
  if (!reports?.length && !problem) return null;
  return (
    <div className="dark-reports" data-testid="dark-reports" ref={panelRef} tabIndex={-1} role="region" aria-label="Reports from owners">
      {problem && <p className="cloud-library-notice" role="alert">{problem}</p>}
      {reports?.map(report => <ReportCard key={report.id} report={report} linked={report.id === linked} onAnswer={onAnswer} />)}
    </div>
  );
}
