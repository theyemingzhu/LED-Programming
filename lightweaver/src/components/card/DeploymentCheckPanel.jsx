import React, { useCallback, useState } from 'react';
import { CardStatusIcon } from './CardIcons.jsx';
import { releaseSignal } from './cardPresentation.js';
import { runDeploymentSelfCheck } from '../../lib/deploymentSelfCheck.js';

/* Verify the deployment from the page itself — no repo clone, no Node.
   Runs on demand only (a support visit must not generate network traffic
   by itself), and never claims success it did not measure. */
export function DeploymentCheckPanel() {
  const [state, setState] = useState({ status: 'idle', outcome: null });

  const run = useCallback(async () => {
    setState({ status: 'running', outcome: null });
    try {
      const outcome = await runDeploymentSelfCheck();
      setState({ status: 'done', outcome });
    } catch (error) {
      setState({
        status: 'done',
        outcome: {
          ok: false,
          summary: null,
          results: [{ id: 'run', label: 'Deployment check', ok: false, detail: String(error?.message || error).split('\n')[0].slice(0, 300) }],
        },
      });
    }
  }, []);

  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  const { status, outcome } = state;
  const signal = releaseSignal(status, outcome);

  return (
    <section className="card-support-panel" data-testid="deployment-check-panel">
      <h2>Release status</h2>
      <p className="release-origin"><strong>{origin || 'This site'}</strong></p>
      {status !== 'done' && <p className="card-signal" role="status"><CardStatusIcon tone={signal.tone} />{signal.label}</p>}
      <details className="card-tool-detail">
        <summary>What Studio checks</summary>
        <p>Studio checks the firmware signature and factory image, matches the build to its source, and verifies production files and cache settings.</p>
      </details>
      <div className="set-actions">
        <button type="button" className="btn primary" onClick={run} disabled={status === 'running'}>
          {status === 'running' ? 'Checking…' : status === 'done' ? 'Run again' : 'Run deployment check'}
        </button>
      </div>

      {status === 'done' && outcome && (
        <div className="deploy-check-results" data-testid="deployment-check-results" role="status" aria-live="polite">
          <p className={`deploy-check-verdict card-signal ${outcome.ok ? 'is-ok' : 'is-err'}`}>
            <CardStatusIcon tone={signal.tone} />{signal.label}
          </p>
          {outcome.summary && (
            <p className="deploy-check-summary">
              Firmware v{outcome.summary.firmwareVersion} · {outcome.summary.buildNumber > 0
                ? `Build ${outcome.summary.buildNumber}`
                : `build ${String(outcome.summary.buildId).slice(0, 12)}`} ·
              source {String(outcome.summary.sourceRevision).slice(0, 12)} · {outcome.summary.jobCount} signed
              production job{outcome.summary.jobCount === 1 ? '' : 's'}
            </p>
          )}
          <ul className="deploy-check-rows">
            {outcome.results.map(result => (
              <li key={result.id} data-check-ok={result.ok ? 'true' : 'false'}>
                <span><CardStatusIcon tone={result.ok ? 'ok' : 'warning'} /><span className="lw-sr">{result.ok ? 'Passed' : 'Failed'}</span></span>
                <span className="deploy-check-label">{result.label}</span>
                <span className="deploy-check-detail">{result.detail}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <p className="deploy-check-note">
        This checks the files served by this site. For an independent comparison with the repository, run <code>npm run check:prod</code>.
      </p>
    </section>
  );
}
