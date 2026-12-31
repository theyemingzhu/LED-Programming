import { test, expect, type Page } from '@playwright/test';

// Mount only the preview and its real isolation service. Starting the full
// Studio would start unrelated card discovery and project restoration.
test.beforeEach(async ({ page }) => {
  await page.route('**/preview-recovery-harness', route => route.fulfill({
    body: '<!doctype html><title>Preview recovery</title><body></body>', contentType: 'text/html',
  }));
  await page.goto('/preview-recovery-harness');
  await page.evaluate(async () => {
    const refresh = await import('/@react-refresh');
    refresh.default.injectIntoGlobalHook(window);
    (window as any).$RefreshReg$ = () => {};
    (window as any).$RefreshSig$ = () => (type: any) => type;
    (window as any).__vite_plugin_react_preamble_installed__ = true;
  });
});

async function mountSavedLayout(page: Page) {
  await page.evaluate(async () => {
    const React = (await import('/node_modules/.vite/deps/react.js')).default;
    const client = await import('/node_modules/.vite/deps/react-dom_client.js');
    const { ProjectProvider, useProject } = await import('/src/state/ProjectContext.jsx');
    const { createDefaultProject } = await import('/src/lib/projectModel.js');
    const { usePlayingLayoutFrame } = await import('/src/components/layout/hooks/useIsolatedLayoutFrame.js');
    const { useFrameStore } = await import('/src/components/layout/hooks/frameStore.js');
    const project = createDefaultProject();
    project.id = 'saved-layout';
    localStorage.setItem('lw_autosave_v3', JSON.stringify(project));
    const host = document.createElement('div');
    document.body.replaceChildren(host);
    let starts = 0;
    new MutationObserver(records => {
      for (const record of records) for (const node of record.addedNodes) {
        if (node instanceof HTMLIFrameElement && node.hasAttribute('data-pattern-isolation')) {
          host.dataset.starts = String(++starts);
        }
      }
    }).observe(document.body, { childList: true });
    function Canvas() {
      const { projectId, projectLoading } = useProject();
      const inputs = React.useMemo(() => {
        const count = projectId === project.id ? 553 : 44;
        const pts = Array.from({ length: count }, (_, x) => ({ x, y: 1, p: x / (count - 1) }));
        return { options: { patternId: 'plasma', strips: [{ id: 'line', pts }] }, mapping: { renderSegments: [] } };
      }, [projectId]);
      const { store, error } = usePlayingLayoutFrame(projectLoading ? null : inputs, { playing: false, lit: false, projectId });
      const count = useFrameStore(store).get('line')?.leds.length ?? 0;
      return React.createElement('output', { 'data-loaded': projectId === project.id && !projectLoading }, error?.message || String(count));
    }
    const root = (client.createRoot || client.default.createRoot)(host);
    root.render(React.createElement(ProjectProvider, null, React.createElement(Canvas)));
  });
}

test('a saved Layout starts its first renderer on the restored project, never the placeholder', async ({ page }) => {
  await mountSavedLayout(page);
  await expect(page.locator('output')).toHaveText('553');
  await expect(page.locator('[data-starts]')).toHaveAttribute('data-starts', '1');
});

test('an initially hidden Layout gets its first picture on activation without Retry', async ({ page }) => {
  // A page can load from the address bar before the worker presses Enter.
  // Model a suspended frame handshake without changing the real startup timer.
  await page.evaluate(() => {
    Object.defineProperties(document, {
      hidden: { configurable: true, value: true },
      visibilityState: { configurable: true, value: 'hidden' },
      prerendering: { configurable: true, value: true },
    });
    window.MessageChannel = class extends MessageChannel {
      constructor() {
        super();
        this.port1.addEventListener('message', event => {
          if (document.hidden && event.data?.ready === true) event.stopImmediatePropagation();
        });
      }
    };
  });
  await mountSavedLayout(page);
  const picture = page.locator('output');
  await expect(picture).toHaveAttribute('data-loaded', 'true');
  await page.waitForTimeout(7358);
  const before = await picture.textContent();
  const starts = await page.locator('[data-starts]').count();
  await page.evaluate(() => {
    for (const name of ['hidden', 'visibilityState', 'prerendering']) Reflect.deleteProperty(document, name);
    document.dispatchEvent(new Event('prerenderingchange'));
    document.dispatchEvent(new Event('visibilitychange'));
  });
  expect.soft(before).toBe('0');
  expect.soft(starts).toBe(0);
  await expect(picture).toHaveText('553', { timeout: 6000 });
  await expect(page.locator('[data-starts]')).toHaveAttribute('data-starts', '1');
});

test('the first paused 553-light Layout paints the same still when renderer startup stalls', async ({ page }) => {
  await page.evaluate(async () => {
    const React = (await import('/node_modules/.vite/deps/react.js')).default;
    const client = await import('/node_modules/.vite/deps/react-dom_client.js');
    const { usePlayingLayoutFrame } = await import('/src/components/layout/hooks/useIsolatedLayoutFrame.js');
    const { useFrameStore } = await import('/src/components/layout/hooks/frameStore.js');
    const host = document.createElement('div');
    document.body.replaceChildren(host);
    const strips = Array.from({ length: 12 }, (_, index) => {
      const size = index ? 46 : 47;
      return { id: 'strip' + index, patternId: 'plasma',
        pts: Array.from({ length: size }, (_, x) => ({ x, y: index, p: x / (size - 1) })) };
    });
    const inputs = { options: { patternId: 'aurora', strips }, mapping: { renderSegments: [] } };
    function Still({ data = inputs, lit = false }) {
      const { store, error } = usePlayingLayoutFrame(data, { playing: false, lit });
      const frame = useFrameStore(store);
      React.useEffect(() => {
        if (frame.size) host.dataset.painted = String(Number(host.dataset.painted || 0) + 1);
      }, [frame]);
      const leds = Array.from(frame.values()).flatMap((strip: any) => strip.leds);
      return React.createElement('output', { 'data-count': leds.length }, error?.message || JSON.stringify(leds));
    }
    const root = (client.createRoot || client.default.createRoot)(host);
    root.render(React.createElement(Still));
    (window as any).stallOpenings = () => {
      let starts = 0;
      window.MessageChannel = class extends MessageChannel {
        constructor() {
          super();
          this.port1.addEventListener('message', event => {
            if (event.data?.ready !== true) return;
            host.dataset.held = String(++starts);
            event.stopImmediatePropagation();
          });
        }
      };
    };
    (window as any).refreshStill = (mode: string) => {
      const data = structuredClone(inputs);
      if (mode === 'edit') data.options.strips[0].patternId = 'ocean';
      root.render(React.createElement(Still, { data, lit: mode === 'paused', key: mode === 'fresh' ? 'cold' : undefined }));
    };
  });
  const still = page.locator('output');
  await expect(still).toHaveAttribute('data-count', '553');
  const normal = await still.textContent();
  // The project can finish restoring after the first picture has painted.
  // The very same mounted canvas receives a new object with identical data.
  await page.evaluate(() => { (window as any).stallOpenings(); (window as any).refreshStill('restore'); });
  const held = page.locator('[data-held]');
  await expect(held).toHaveAttribute('data-held', '1');
  await expect(held).toHaveAttribute('data-painted', '2', { timeout: 8000 });
  expect(await still.textContent()).toBe(normal);
  await expect(page.locator('iframe[data-pattern-isolation]')).toHaveCount(0);

  for (const mode of ['edit', 'paused']) {
    await page.evaluate(mode => (window as any).refreshStill(mode), mode);
    await expect(still).toHaveText('Pattern isolation startup deadline.', { timeout: 8000 });
    await expect(held).toHaveAttribute('data-painted', '2');
    await expect(still).toHaveAttribute('data-count', mode === 'paused' ? '0' : '553');
  }
  await page.evaluate(() => (window as any).refreshStill('fresh'));
  await expect(held).toHaveAttribute('data-held', '4');
  await expect(still).toHaveAttribute('data-count', '0');
  await expect(still).toHaveAttribute('data-count', '553', { timeout: 8000 });
  expect(await still.textContent()).toBe(normal);
  await expect(held).toHaveAttribute('data-held', '4');
  await expect(held).toHaveAttribute('data-painted', '3');
  await expect(page.locator('iframe[data-pattern-isolation]')).toHaveCount(0);
});

for (const [patternId, size, stall] of [['ripple', 12, 'ready'], ['fire', 553, 'pixels']] as const) {
  test(`the first ${patternId} preview survives a missing ${stall} reply with the iframe still attached`, async ({ page }) => {
    await page.evaluate(async ({ patternId, size, stall }) => {
      const React = (await import('/node_modules/.vite/deps/react.js')).default;
      const client = await import('/node_modules/.vite/deps/react-dom_client.js');
      const { PatternPreview } = await import('/src/v3/PatternPreview.jsx');
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;inset:0;width:540px;height:380px';
      document.body.replaceChildren(host);
      let starts = 0;
      window.MessageChannel = class extends MessageChannel {
        constructor() {
          super();
          this.port1.addEventListener('message', event => {
            if (event.data?.ready === true) host.dataset.starts = String(++starts);
            if (stall === 'ready' ? event.data?.ready === true : event.data?.pixels?.length === size * 3) {
              host.dataset.held = 'yes';
              event.stopImmediatePropagation();
            }
          });
        }
      };
      const pts = Array.from({ length: size }, (_, i) => ({ i, x: i % 59, y: Math.floor(i / 59), p: i / (size - 1) }));
      let frames = 0;
      const root = (client.createRoot || client.default.createRoot)(host);
      root.render(React.createElement(PatternPreview, {
        patternId, playing: true, previewOwner: {}, compactRibbon: true, strips: [{ id: 'one', patternId, pts }],
        onFrame: (pixels: unknown[]) => {
          if (pixels.length === size) host.dataset.painted = String(++frames);
        },
      }));
    }, { patternId, size, stall });
    const host = page.locator('[data-held]');
    await expect(host).toBeVisible();
    await expect.poll(async () => Number(await host.getAttribute('data-painted')), { timeout: 8000 }).toBeGreaterThan(3);
    await expect(host).toHaveAttribute('data-starts', '1');
    await expect(page.getByText(/Pattern preview stopped/)).toHaveCount(0);
  });
}

test('a late startup from the previous connection cannot stop the current Aurora opening', async ({ page }) => {
  await page.evaluate(async () => {
    const React = (await import('/node_modules/.vite/deps/react.js')).default;
    const client = await import('/node_modules/.vite/deps/react-dom_client.js');
    const { PatternPreview } = await import('/src/v3/PatternPreview.jsx');
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;inset:0;width:540px;height:380px';
    document.body.replaceChildren(host);
    const root = (client.createRoot || client.default.createRoot)(host);
    const opening = {};
    const patternId = 'aurora';
    const pts = Array.from({ length: 12 }, (_, i) => ({ i, x: i, y: 0, p: i / 11 }));
    const strips = [{ id: 'one', patternId, pts }];
    let frames = 0, starts = 0;
    const render = (current: boolean) => root.render(React.createElement(PatternPreview, {
      patternId, playing: true, strips, previewOwner: { opening }, compactRibbon: true,
      onFrame: (pixels: unknown[]) => {
        if (!current) host.dataset.obsolete = 'yes';
        else if (pixels.length === 12) host.dataset.painted = String(++frames);
      },
    }));
    window.MessageChannel = class extends MessageChannel {
      constructor() {
        super();
        this.port1.addEventListener('message', event => {
          if (event.data?.ready !== true) return;
          host.dataset.starts = String(++starts);
          if (starts === 1) {
            event.stopImmediatePropagation();
            render(true);
          }
        });
      }
    };
    render(false);
  });
  const host = page.locator('[data-starts]');
  await expect(host).toBeVisible();
  await expect.poll(async () => Number(await host.getAttribute('data-painted')), { timeout: 8500 }).toBeGreaterThan(3);
  await expect(host).toHaveAttribute('data-starts', '2');
  expect(await host.getAttribute('data-obsolete')).toBeNull();
  await expect(page.getByText(/Pattern preview stopped/)).toHaveCount(0);
});

async function playingPreview(page: Page, mode: 'forge' | 'built-in' | 'custom strip' | 'custom blend' | 'unknown strip') {
  await page.evaluate(async mode => {
    const React = (await import('/node_modules/.vite/deps/react.js')).default;
    const client = await import('/node_modules/.vite/deps/react-dom_client.js');
    const { PatternPreview } = await import('/src/v3/PatternPreview.jsx');
    const { cardBankPreviewId } = await import('/src/lib/cardBankPatterns.js');
    const patternId = mode === 'built-in' ? 'aurora' : cardBankPreviewId('forge');
    const customId = 'custom_recovery_secondary';
    if (mode.startsWith('custom')) {
      const { saveCustomPattern } = await import('/src/lib/customPatterns.js');
      saveCustomPattern({ id: customId, name: 'Second source', code: 'return [0, 255, 0];' });
    }
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;inset:0;width:540px;height:380px';
    document.body.replaceChildren(host);
    const root = (client.createRoot || client.default.createRoot)(host);
    const size = mode === 'forge' ? 708 : 12;
    const pts = Array.from({ length: size }, (_, i) => ({
      x: (i % 59) * 10, y: Math.floor(i / 59) * 30, i, p: i / (size - 1),
    }));
    const strips = [{ id: 'tree', patternId, pts }];
    if (mode === 'custom strip' || mode === 'unknown strip') {
      strips.push({ id: 'second', patternId: mode === 'custom strip' ? customId : 'lw2-missing', pts });
    }
    let frames = 0;
    root.render(React.createElement(PatternPreview, {
      patternId, playing: true, carved: mode === 'forge', compactRibbon: mode !== 'forge', strips,
      ...(mode === 'custom blend' ? { blendPatternId: customId, blendAmount: 0.5 } : {}),
      onFrame: (pixels: unknown[]) => {
        if (pixels.length === size * strips.length) host.dataset.frames = String(++frames);
      },
    }));
  }, mode);
  const host = page.locator('[data-frames]');
  const count = async () => Number(await host.getAttribute('data-frames'));
  await expect.poll(count).toBeGreaterThan(3);
  // Lose only the running renderer. Keep the React owner, pattern, assignments
  // and real execution deadline intact, as they are during an idle show.
  const renderer = page.locator('iframe[data-pattern-isolation]');
  await expect(renderer).toHaveCount(1);
  const interrupt = () => renderer.evaluate(frame => frame.remove());
  const expectRecovery = async () => {
    await interrupt();
    const before = await count();
    await expect.poll(count, { timeout: 6_000 }).toBeGreaterThan(before + 3);
    await expect(renderer).toHaveCount(1);
    await expect(page.getByRole('status')).toHaveCount(0);
  };
  const expectStop = async () => {
    await interrupt();
    await expect(page.getByRole('status')).toContainText('Pattern preview stopped: isolated rendering took too long');
    await expect(renderer).toHaveCount(0);
  };
  return { count, expectRecovery, expectStop };
}

test('a playing Forge and Ocean preview recovers after two attached stalls and stops on a third', async ({ page }) => {
  await page.evaluate(async () => {
    const React = (await import('/node_modules/.vite/deps/react.js')).default;
    const client = await import('/node_modules/.vite/deps/react-dom_client.js');
    const { PatternPreview } = await import('/src/v3/PatternPreview.jsx');
    const { cardBankPreviewId } = await import('/src/lib/cardBankPatterns.js');
    const patternId = cardBankPreviewId('forge');
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;inset:0;width:540px;height:380px';
    document.body.replaceChildren(host);
    const strips = Array.from({ length: 12 }, (_, i) => {
      const size = i ? 46 : 47;
      return { id: 'strip' + i, patternId: i < 3 ? 'ocean' : patternId,
        pts: Array.from({ length: size }, (_, x) => ({ x, y: i, p: x / (size - 1) })) };
    });
    let starts = 0, frames = 0, stalls = 0;
    // Drop only completed frame replies. Real iframe, real timers, same
    // visible owner and unchanged sources, including the output override.
    window.MessageChannel = class extends MessageChannel {
      constructor() {
        super();
        this.port1.addEventListener('message', event => {
          if (event.data?.ready === true) host.dataset.starts = String(++starts);
          if (event.data?.pixels?.length !== 553 * 3 || frames < 4 || stalls >= 3) return;
          if (stalls === 2 && frames < 10) return;
          host.dataset.held = String(++stalls);
          event.stopImmediatePropagation();
        });
      }
    };
    const root = (client.createRoot || client.default.createRoot)(host);
    root.render(React.createElement(PatternPreview, {
      patternId, playing: true, carved: true, previewOwner: {}, strips,
      onFrame: (pixels: unknown[]) => {
        if (pixels.length === 553) host.dataset.frames = String(++frames);
      },
      onPreviewError: (error: any) => {
        if (error?.waiting) host.dataset.waitingAt = String(frames);
        if (!error && frames > 4) host.dataset.resumed = 'yes';
      },
    }));
  });
  const host = page.locator('[data-frames]');
  await expect(host).toHaveAttribute('data-waiting-at', '4');
  await expect(host).toHaveAttribute('data-resumed', 'yes');
  await expect(host).toHaveAttribute('data-held', '3');
  await expect(page.getByRole('status')).toContainText('Frame timeout (renderer attached).');
  await expect(host).toHaveAttribute('data-frames', '10');
  await expect(host).toHaveAttribute('data-starts', '3');
  await expect(page.locator('iframe[data-pattern-isolation]')).toHaveCount(0);
});

test('Forge keeps playing after one isolated renderer disappears mid-show', async ({ page }, testInfo) => {
  const preview = await playingPreview(page, 'forge');
  await preview.expectRecovery();
  await page.screenshot({ path: testInfo.outputPath('forge-resumed.png') });
});

test('a second immediate loss of the Forge renderer stops after one retry', async ({ page }) => {
  const preview = await playingPreview(page, 'forge');
  await preview.expectRecovery();
  await preview.expectStop();
});

test('a built-in pattern can recover again after sustained successful playback', async ({ page }) => {
  const preview = await playingPreview(page, 'built-in');
  await preview.expectRecovery();
  const start = await preview.count();
  await expect.poll(preview.count, { timeout: 24_000 }).toBeGreaterThan(start + 300);
  await preview.expectRecovery();
});

for (const mode of ['custom strip', 'custom blend', 'unknown strip'] as const) {
  test(`no timeout retry for a running bank pattern mixed with ${mode} input`, async ({ page }) => {
    const preview = await playingPreview(page, mode);
    await preview.expectStop();
  });
}

test('secondary source correction and same-ID edits recover once while unchanged hostile source stays stopped', async ({ page }, testInfo) => {
  await page.evaluate(async () => {
    const React = (await import('/node_modules/.vite/deps/react.js')).default;
    const client = await import('/node_modules/.vite/deps/react-dom_client.js');
    const { PatternPreview } = await import('/src/v3/PatternPreview.jsx');
    const { saveCustomPattern } = await import('/src/lib/customPatterns.js');
    saveCustomPattern({ id: 'custom_recovery_loop', name: 'Synthetic loop', code: 'while(true){}' });
    const host = document.createElement('div'); host.style.cssText = 'position:fixed;inset:0;width:400px;height:150px'; document.body.replaceChildren(host);
    const root = (client.createRoot || client.default.createRoot)(host);
    (window as any).__frames = 0;
    (window as any).__secondary = 'custom_recovery_loop';
    (window as any).__render = () => root.render(React.createElement(PatternPreview, {
      patternId: 'aurora', playing: true, motionSmoothing: 'off', compactRibbon: true,
      strips: ['first', 'second'].map((id, i) => ({ id, patternId: i ? (window as any).__secondary : 'aurora', pts: [{ x: i, y: 0, p: 0 }] })),
      onFrame: (pixels: any[]) => { (window as any).__frames++; (window as any).__pixels = pixels; },
    }));
    (window as any).__edit = (code: string) => saveCustomPattern({ id: 'custom_recovery_loop', name: 'Synthetic loop', code });
    (window as any).__render();
  });
  await expect(page.getByRole('status')).toContainText('Pattern preview stopped');
  const count = await page.evaluate(() => (window as any).__frames);
  await page.evaluate(() => { (window as any).__render(); (window as any).__edit('while(true){}'); });
  await page.waitForTimeout(700);
  expect(await page.evaluate(() => (window as any).__frames)).toBe(count);
  expect(await page.locator('iframe[data-pattern-isolation]').count()).toBe(0);
  await page.evaluate(() => { (window as any).__secondary = 'gradient'; (window as any).__render(); });
  await expect.poll(() => page.evaluate(() => (window as any).__frames)).toBeGreaterThan(count);
  await expect(page.getByRole('status')).toHaveCount(0);
  await page.evaluate(() => { (window as any).__secondary = 'custom_recovery_loop'; (window as any).__render(); });
  await expect(page.getByRole('status')).toContainText('Pattern preview stopped');
  await page.evaluate(() => (window as any).__edit('return [0, 255, 0];'));
  await expect(page.getByRole('status')).toHaveCount(0);
  await expect(page.locator('iframe[data-pattern-isolation]')).toHaveCount(1);
  await expect.poll(() => page.evaluate(() => (window as any).__pixels?.[1])).toEqual({ r: 0, g: 255, b: 0 });
  // A replacement during an outstanding failed frame must also invalidate its
  // eventual rejection, so it cannot stop the corrected source a second time.
  await page.evaluate(() => (window as any).__edit('while(true){}'));
  await page.waitForTimeout(100);
  await page.evaluate(() => (window as any).__edit('return [255, 0, 255];'));
  await expect.poll(() => page.evaluate(() => (window as any).__pixels?.[1])).toEqual({ r: 255, g: 0, b: 255 });
  await page.waitForTimeout(600);
  await expect(page.getByRole('status')).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('recovered-secondary-source.png') });
});
