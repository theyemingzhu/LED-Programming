import { fileURLToPath } from 'node:url';
import { defineConfig } from '@playwright/test';
import base from '../playwright.config';
import { quickCases } from '../../scripts/lightweaver-feedback.mjs';

// Inherit the standard browser, isolated server and global network guard.
// Failure evidence stays under test-results in this checkout.
export default defineConfig({
  ...base,
  testDir: '.',
  // The config lives under tests/. Vite needs Studio's root and plugins.
  webServer: { ...base.webServer, cwd: fileURLToPath(new URL('..', import.meta.url)) },
  // An unfiltered config inspection must never collect the Node tests that
  // themselves launch Playwright to list every browser configuration.
  testMatch: [...new Set(Array.from(quickCases.values(), ([file]) => file + '.spec.ts'))],
  use: { ...base.use, screenshot: 'only-on-failure' },
});
