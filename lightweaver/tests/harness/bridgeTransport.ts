// The https lane.
//
// On http://localhost Studio fetches the card directly. On
// https://led.mandalacodes.com it cannot — mixed content — so it must open the
// card's own page in another tab and talk to it over postMessage. Different
// code, and until now nothing tested it: every walkthrough drove localhost,
// which is how bridge-only faults reached Adrian's phone.
//
// Two pieces, and both are needed:
//
//  1. Serve the real app at the real production origin, by fulfilling
//     https://led.mandalacodes.com/** from the local Vite server. Playwright
//     intercepts before TLS so no certificate is involved, and
//     canPushDirectlyToCard() becomes false HONESTLY — every one of its ~30
//     call sites takes the production branch, including the subtractive ones
//     that simply switch polling off. Stubbing the predicate would miss those.
//
//  2. A fake card tab, backed by the SAME simulator as the direct lane. One
//     card, two transports; the alternative is two fixtures that drift apart,
//     which is the drift that hid these faults in the first place.
import type { APIResponse, Page } from '@playwright/test';
import type { CardSimulator } from './cardSimulator';

export const STUDIO_ORIGIN = 'https://led.mandalacodes.com';

/** Serve the real app at the real production origin. */
export async function installHttpsStudio(page: Page, localBaseURL: string, { reuseModules = false } = {}) {
  // Routing disables Chromium's HTTP cache. Multi-reload tests can reuse just
  // this page's identical Vite scripts. Every document, card read and write
  // still crosses its normal route on every navigation.
  const scripts = new Map<string, APIResponse>();
  await page.route(`${STUDIO_ORIGIN}/**`, async route => {
    try {
      const requested = new URL(route.request().url());
      // page.request.fetch bypasses routing, so there is no loop. The hash never
      // reaches the server, so only pathname + search are forwarded.
      const method = route.request().method();
      const reusable = reuseModules && method === 'GET' && route.request().resourceType() === 'script'
        && /^\/(src|node_modules)\//.test(requested.pathname);
      const cached = reusable && scripts.get(requested.href);
      if (cached) return await route.fulfill({ response: cached });
      const upstream = await page.request.fetch(
        `${localBaseURL}${requested.pathname}${requested.search}`,
        {
          method,
          headers: route.request().headers(),
          // A reused Vite socket can reset during module loading. Retry only
          // read-only requests and only ECONNRESET (Playwright's bounded policy).
          // HTTP errors and writes must remain visible without replay.
          maxRetries: method === 'GET' || method === 'HEAD' ? 2 : 0,
        },
      );
      if (reusable && upstream.status() === 200 && /javascript/i.test(upstream.headers()['content-type'])
        && !upstream.headers()['set-cookie']) scripts.set(requested.href, upstream);
      await route.fulfill({ response: upstream });
    } catch (error) {
      // A request still on its way when the test ends has nobody to answer.
      if (!page.isClosed() && !/has been closed|has been disposed/.test(String(error))) throw error;
    }
  });
  // A second window is another page, so the route above does not cover it. This
  // is the dark page such a window waits on.
  await page.context().route(`${STUDIO_ORIGIN}/card-wait.html`, async route => {
    try {
      await route.fulfill({ response: await page.request.fetch(`${localBaseURL}/card-wait.html`) });
    } catch (error) {
      // The popup may still be opening when Playwright closes the test
      // context. Do not hide a fetch failure while the context is usable.
      if (!/Target page, context or browser has been closed|Request context disposed/.test(String(error))) throw error;
    }
  });
}

/**
 * Replace window.open with a card tab that answers from `card`.
 *
 * Every detail here is load-bearing (cardBridge.js handleBridgeMessage):
 * the reply must be asynchronous or it lands before the request is registered;
 * event.source must be the identical object window.open returned; event.origin
 * must be exactly http://<host>. Version 6 supports the ordinary commands.
 * Exact wiring order needs version 8. Only a `status` reply sets
 * runtimeCommandReady, without which every privileged command is refused.
 */
export async function installFakeCardBridge(page: Page, card: Pick<CardSimulator, 'relayBridge'>, host = 'lightweaver.local', version = 6) {
  await page.exposeFunction('__lwBridgeRequest', (type: string, payload: unknown) => card.relayBridge(type, payload));

  await page.addInitScript(({ cardHost, bridgeVersion }) => {
    const origin = `http://${cardHost}`;
    const tab: Record<string, unknown> = {
      closed: false,
      focus() {},
      close() { (tab as { closed: boolean }).closed = true; },
      location: { href: origin, host: cardHost },
    };

    // MessageEvent's constructor refuses a non-Window source, so the event is
    // built by hand. This is the same shape card-workspace.spec.ts uses.
    const emit = (data: unknown) => {
      const event = new Event('message');
      Object.defineProperties(event, {
        data: { value: data },
        origin: { value: origin },
        source: { value: tab },
      });
      window.dispatchEvent(event);
    };

    (tab as Record<string, unknown>).postMessage = (message: Record<string, unknown>) => {
      if (!message || message.app !== 'LightweaverStudioBridge') return;
      const request = (window as unknown as {
        __lwBridgeRequest: (type: string, payload: unknown) => Promise<Record<string, unknown>>;
      }).__lwBridgeRequest;
      void Promise.resolve(request(String(message.type), message.payload)).then(answer => {
        emit({
          app: 'LightweaverCardBridge',
          version: bridgeVersion,
          id: message.id,
          type: message.type,
          host: cardHost,
          ...answer,
        });
      });
    };

    (window as unknown as { open: unknown }).open = () => {
      // The handshake, once the opener has had a tick to start listening.
      setTimeout(() => emit({
        app: 'LightweaverCardBridge',
        type: 'ready',
        version: bridgeVersion,
        href: `${origin}/#studioBridge=1`,
        host: cardHost,
      }), 0);
      return tab;
    };
  }, { cardHost: host, bridgeVersion: version });
}

/** Exercise a real popup, WindowProxy and cross-origin message events without leaving the test machine. */
export async function installPracticeCardPopup(page: Page, card: Pick<CardSimulator, 'relayBridge'>, {
  hosts = ['lightweaver.local'],
  shouldServe = () => true,
}: {
  hosts?: string[];
  shouldServe?: (navigation: { host: string; attempt: number }) => boolean;
} = {}) {
  const navigations: { at: number; host: string; served: boolean }[] = [];
  const relays: { at: number; host: string; type: string }[] = [];
  await page.context().exposeBinding('__lwPracticePopupRelay', async ({ frame }, type: string, payload: unknown) => {
    const host = new URL(frame.url()).hostname;
    if (!hosts.includes(host)) throw new Error(`Unexpected practice popup host ${host}`);
    relays.push({ at: Date.now(), host, type });
    return card.relayBridge(type, payload);
  });
  for (const host of hosts) {
    await page.context().route(`http://${host}/**`, async route => {
      if (!route.request().isNavigationRequest()) return route.fallback();
      const served = shouldServe({ host, attempt: navigations.length + 1 });
      navigations.push({ at: Date.now(), host, served });
      if (!served) return route.fulfill({ status: 503, contentType: 'text/plain', body: 'Practice card is joining Wi-Fi.' });
      return route.fulfill({ contentType: 'text/html', body: `<!doctype html>
<meta charset="utf-8"><title>Practice card</title><p>Practice card page</p>
<script>
  const studio = ${JSON.stringify(STUDIO_ORIGIN)};
  const host = location.hostname;
  const send = message => window.opener?.postMessage({ app: 'LightweaverCardBridge', version: 6, host, ...message }, studio);
  window.addEventListener('message', async event => {
    const message = event.data;
    if (event.origin !== studio || event.source !== window.opener || message?.app !== 'LightweaverStudioBridge') return;
    const answer = await window.__lwPracticePopupRelay(message.type, message.payload);
    send({ id: message.id, type: message.type, ...answer });
    if (message.type === 'release-bridge' && answer.ok && answer.response?.released === true) {
      setTimeout(() => window.close(), 0);
    }
  });
  send({ type: 'ready', href: location.href });
</script>` });
    });
  }
  return { navigations, relays };
}

// What Chrome says about the local network after the person answered. Headless
// builds differ in what they report on their own, so a spec says which case it is.
export async function allowLocalNetwork(page: Page, state: 'granted' | 'denied' = 'granted') {
  await page.addInitScript(state => {
    const query = navigator.permissions.query.bind(navigator.permissions);
    navigator.permissions.query = ((descriptor: any) => (String(descriptor?.name).startsWith('local-network')
      ? Promise.resolve(Object.assign(new EventTarget(), { name: descriptor.name, state, onchange: null }))
      : query(descriptor))) as any;
  }, state);
}
