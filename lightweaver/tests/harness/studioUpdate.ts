import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import type { Page } from '@playwright/test';

const studioRevision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
export const studioBuild = Number(execFileSync('git', ['rev-list', '--count', 'HEAD'], { encoding: 'utf8' }).trim());

export function currentStudioMarker() {
  return {
    schemaVersion: 1,
    sourceRevision: studioRevision,
    buildId: studioRevision.slice(0, 12),
    buildNumber: studioBuild,
  };
}

function studioBuildGraph(marker: ReturnType<typeof currentStudioMarker>) {
  const markerText = `${JSON.stringify(marker)}\n`;
  return {
    schemaVersion: 1,
    files: [
      { path: 'assets/one-studio-ready.js', bytes: 1, sha256: '1'.repeat(64) },
      { path: 'index.html', bytes: 1, sha256: '2'.repeat(64) },
      { path: 'studio-release.json', bytes: Buffer.byteLength(markerText), sha256: createHash('sha256').update(markerText).digest('hex') },
    ],
  };
}

export async function installReleaseRoutes(page: Page, marker: ReturnType<typeof currentStudioMarker>) {
  // The route handler reads `marker` at fulfill time, not at route-install
  // time — mutating the object after load is how a test bumps the "live"
  // release out from under an already-open tab.
  await page.route('**/studio-release.json', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    headers: { 'cache-control': 'no-store' },
    body: `${JSON.stringify(marker)}\n`,
  }));
  await page.route('**/studio-build-graph.json', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    headers: { 'cache-control': 'no-store' },
    body: `${JSON.stringify(studioBuildGraph(marker))}\n`,
  }));
  await page.route('**/assets/one-studio-ready.js', route => route.fulfill({ status: 200, body: 'x' }));
}

export function bumpMarker(marker: ReturnType<typeof currentStudioMarker>) {
  // Must stay exactly 40 lowercase hex characters — see studioRelease.js's
  // SOURCE_REVISION validation. A mismatched length parses as 'invalid' and
  // the monitor never reaches 'update-ready', which reads as "no reload"
  // for an unrelated reason.
  const nextRevision = studioRevision.slice(0, 33) + 'f39beef';
  Object.assign(marker, {
    sourceRevision: nextRevision,
    buildId: nextRevision.slice(0, 12),
    buildNumber: studioBuild + 1,
  });
}
