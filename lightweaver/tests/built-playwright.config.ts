import base from '../playwright.config';
import { testPort as port } from './testPort.mjs';

// The same specs against the production build. The build may leave out code that the test server
// keeps: on 2026-12-25 it dropped the camera map's worker replies, and only the live site showed it.
const out = 'node_modules/.cache/lw-built';
export default {
  ...base,
  testDir: '.',
  webServer: {
    ...base.webServer,
    command: `npx vite build --outDir ${out} --emptyOutDir --logLevel warn && npx vite preview --outDir ${out} --port ${port} --strictPort`,
    cwd: '..',
    env: process.env as Record<string, string>,
    reuseExistingServer: false,
    timeout: 120_000,
  },
};
