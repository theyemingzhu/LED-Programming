import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const componentUrl = new URL('../components/layout/shared/CardPushControl.jsx', import.meta.url);

async function source() {
  return readFile(componentUrl, 'utf8');
}

test('a second tab sees the specific install owner before the general controller check can refuse its press', async () => {
  const text = await source();
  const start = text.indexOf('const pushToCard =');
  const lease = text.indexOf("withCardWriteOwnership('install-project'", start);
  const control = text.indexOf('await prepareEditorSave(selected)', start);
  const install = text.indexOf("withStudioHardwareOperation('install-project'", start);
  assert.ok(start >= 0 && lease > start && control > lease && install > control);
  assert.match(text.slice(install), /if \(stillOurs && !stillOurs\(\)\)/);
});

test('card install preflights wiring state and classifies it before any config mutation', async () => {
  const text = await source();
  assert.match(text, /assertCardDeploymentPreflightIdentity/);
  assert.match(text, /orchestrateCardDeploymentStart/);
  assert.match(text, /getCardWiringStatus/);
  const preflight = text.indexOf('getCardWiringStatus({ host: cleanHost, transport: getCardLinkState().transport, timeoutMs: readMs })');
  const identity = text.indexOf('assertCardDeploymentPreflightIdentity(');
  const classify = text.indexOf('orchestrateCardDeploymentStart(');
  const mutate = text.indexOf('pushConfigToCard(');
  assert.ok(preflight >= 0 && identity > preflight && classify > identity && mutate > classify);
});

test('matching candidates resume in place and conflicts give non-mutating rollback or replace guidance', async () => {
  const text = await source();
  assert.match(text, /resumeAction === 'resume-activation'/);
  assert.match(text, /attempt\.resumeAction === 'resume-physical-test' \|\| attempt\.resumeAction === 'resume-confirmation'/);
  assert.match(text, /candidate-conflict[\s\S]{0,500}roll back[\s\S]{0,200}replace/i);
  assert.match(text, /Nothing (?:was sent|was changed)/);
  const resumeStart = text.indexOf("if (attempt.resumeAction !== 'stage-new')");
  const stageStart = text.indexOf('const response = deploymentStart.response', resumeStart);
  assert.ok(resumeStart >= 0 && stageStart > resumeStart);
  assert.match(text.slice(resumeStart, stageStart), /return;/);
});

test('installed state requires combined exact project and readiness readback', async () => {
  const text = await source();
  assert.match(text, /readCardProjectEvidence[\s\S]{0,500}readCardStatusEnvelope/);
  assert.match(text, /correlateCardDeploymentReadinessEvidence\(project, status\)/);
  assert.match(text, /requireReady:\s*true/);
});
