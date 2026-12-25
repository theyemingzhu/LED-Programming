// The online library for a browser test, without a stand-in: Studio's calls go
// to the real routes over a throwaway copy of the database and document store
// (helpers/localCloud.mjs). Nothing here can reach the live library.
import type { Page } from '@playwright/test';

import { createLocalCloud } from '../helpers/localCloud.mjs';
import { ownerRecoverySql } from '../../scripts/studio-owner-recovery.mjs';
import { serializeSessionCookie } from '../../functions/api/library/_shared/accountAuth.js';
import { createD1AccountStore } from '../../functions/api/library/_shared/accountStore.js';
import { handleAccountPagesRequest } from '../../functions/api/account/[[path]].js';
import { handleLibraryPagesRequest } from '../../functions/api/library/[[path]].js';

const ORIGIN = 'https://led.mandalacodes.com';

export async function createPracticeLibrary({ owner = 'maker@example.test' } = {}) {
  const cloud = await createLocalCloud();
  const env: Record<string, any> = { ...cloud.env, STUDIO_PASSWORDLESS_AUTH_ENABLED: 'true' };
  // The only account is made the way a lost owner gets back in.
  for (const statement of ownerRecoverySql({ email: owner, name: 'Maker' })) await cloud.db.prepare(statement).run();
  const accounts = createD1AccountStore(env);
  const row: any = await cloud.db.prepare(
    'SELECT a.id, a.session_generation FROM accounts a JOIN account_sign_in_emails e ON e.account_id = a.id WHERE e.email = ?',
  ).bind(owner).first();
  const session = await accounts.createSession(row.id, { expectedGeneration: row.session_generation, passwordlessEmail: owner });
  const cookie = serializeSessionCookie(session.token).split(';')[0];

  const call = (path: string, init: { method?: string; body?: string | null; headers?: Record<string, string> } = {}) => (path.startsWith('/api/account/') ? handleAccountPagesRequest : handleLibraryPagesRequest)({
    request: new Request(new URL(path, ORIGIN), {
      method: init.method || 'GET', body: init.body || undefined, headers: { ...init.headers, origin: ORIGIN, cookie },
    }),
    env, params: {},
  } as any);

  return {
    ...cloud,
    call,
    async install(page: Page) {
      await page.route(url => url.hostname === 'localhost' && /^\/api\/(library|account)\//.test(url.pathname), async route => {
        const request = route.request();
        const url = new URL(request.url());
        const { 'content-type': type, 'idempotency-key': key } = request.headers();
        const response = await call(url.pathname + url.search, {
          method: request.method(), body: request.postData(),
          headers: { ...(type ? { 'content-type': type } : {}), ...(key ? { 'idempotency-key': key } : {}) },
        });
        await route.fulfill({
          status: response.status, contentType: response.headers.get('content-type') || 'application/json',
          body: Buffer.from(await response.arrayBuffer()),
        }).catch(() => {}); // The page moved on.
      });
    },
  };
}
