// The walk behind the project's playbook (docs/playbook.md): one person, one
// want, from the first press to done, with made-up people and a practice card.
// Every run proves the journey still works. With LW_PLAYBOOK_DIR set it also
// takes each step's screen and writes where the numbered marks go, read off the
// page itself, so pictures and marks can never drift from the app.
//
//   LW_PLAYBOOK_DIR=../docs/playbook/screens/first-evening npx playwright test tests/playbook-walk.spec.ts --project=chromium
import { type Locator, type Page } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { test, expect } from './studioTest';
import { EMAIL, LINK, MAKER, newOwner } from './harness/newOwner';

const DIR = process.env.LW_PLAYBOOK_DIR || '';
const VIEW = { width: 390, height: 844 };
const PLAYBOOK = JSON.parse(readFileSync(new URL('../../docs/playbook/playbook.json', import.meta.url), 'utf8'));

test.describe.configure({ timeout: 180000 });
test.use({ viewport: VIEW, deviceScaleFactor: 2 });

// One step: every mark must be there and on the screen, or the walk fails.
const marks: Record<string, { n: number; x: number; y: number; w: number; h: number }[]> = {};
async function step(page: Page, id: string, targets: Locator[]) {
  for (const target of targets) await expect(target).toBeInViewport({ ratio: 0.9 });
  await page.waitForTimeout(DIR ? 900 : 0);
  marks[id] = [];
  for (const [index, target] of targets.entries()) {
    // The words themselves, not the empty room beside a heading.
    const box = await target.evaluate(el => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const { x, y, width, height } = (/^H\d$/.test(el.tagName) ? range : el).getBoundingClientRect();
      return { x, y, width, height };
    });
    const part = (value: number, whole: number) => Math.round((value / whole) * 10000) / 10000;
    marks[id].push({ n: index + 1, x: part(box.x, VIEW.width), y: part(box.y, VIEW.height), w: part(box.width, VIEW.width), h: part(box.height, VIEW.height) });
  }
  if (DIR) await page.screenshot({ path: `${DIR}/${id}.jpg`, type: 'jpeg', quality: 84 });
}

test('first evening: from the link to a piece that plays a look of their own', async ({ page }) => {
  if (DIR) mkdirSync(DIR, { recursive: true });
  const { card } = await newOwner(page);
  await page.goto(`/${LINK}`, { waitUntil: 'domcontentloaded' });

  const home = page.getByTestId('piece-new-home');
  await expect(home).toBeVisible({ timeout: 60000 });
  await step(page, 'open-link', [home.getByRole('button', { name: 'Show me how' }), page.getByTestId('piece-on-wifi')]);
  await home.getByRole('button', { name: 'Show me how' }).click();

  const guide = page.getByTestId('owner-guide');
  const next = guide.getByTestId('owner-guide-next');
  await expect(guide.getByRole('heading', { name: 'Plug it in. Wait a minute.' })).toBeVisible();
  await next.click();
  await expect(guide.getByRole('heading', { name: 'Join Lightweaver-89A1.' })).toBeVisible();
  await step(page, 'join-piece', [guide.getByRole('heading'), next]);
  await next.click();
  // Fresh cards already show Join Wi-Fi. Change network is only a fallback.
  const journey = PLAYBOOK.journeys.find((item: any) => item.id === 'led:journey:first-evening');
  const homeWifi = journey.steps.find((step: any) => step.id === 'choose-wifi');
  await expect(guide).toContainText(/Join Wi-Fi.*Change network/);
  expect(homeWifi.line).toMatch(/Join Wi-Fi.*Change network/);
  await next.click();
  await expect(guide.getByRole('heading', { name: 'Choose your Wi-Fi.' })).toBeVisible();
  await step(page, 'choose-wifi', [guide.getByRole('heading'), next]);
  await next.click();
  await expect(next).toHaveText('Find Lotus');
  await step(page, 'find-piece', [guide.getByRole('heading'), next]);
  await card.goOnline();
  await next.click();

  const light = page.getByTestId('piece-first-light');
  await expect(light).toBeVisible({ timeout: 60000 });
  await step(page, 'first-light', [light]);
  await light.click();
  await expect(page.getByTestId('piece-look-grid')).toBeVisible();

  const another = MAKER.find((look: any) => look.label === 'Aurora').id;
  const second = page.getByTestId(`piece-look-${another}`);
  await second.evaluate(el => el.scrollIntoView({ block: 'center' }));
  await second.click();
  await expect(second).toHaveAttribute('aria-pressed', 'true');
  // Done means the piece itself plays it, not only the screen.
  await expect.poll(() => card.state.currentId).toBe(another);
  await step(page, 'choose-look', [second, page.getByTestId('piece-brightness'), page.getByTestId('owner-tab-make')]);

  // Their own look: the first thing that asks who they are.
  await page.getByTestId('owner-tab-make').click();
  await page.getByTestId('make-colors-peacock').click();
  await page.getByTestId('make-movement-mist').click();
  await page.getByTestId('make-keep').evaluate(el => el.scrollIntoView({ block: 'center' }));
  await step(page, 'make-look', [page.getByTestId('make-movements'), page.getByTestId('make-keep')]);
  await page.getByTestId('make-keep').click();
  const save = page.getByTestId('save-card');
  await save.getByTestId('save-email').fill(EMAIL);
  await step(page, 'keep-look', [save.getByTestId('save-email'), save.getByTestId('save-primary'), save.getByTestId('save-not-now')]);
  await save.getByTestId('save-primary').click();
  await save.getByTestId('save-code').fill('123456');
  await step(page, 'enter-code', [save.getByTestId('save-code'), save.getByTestId('save-primary'), save.getByTestId('save-again')]);
  await save.getByTestId('save-primary').click();

  const put = page.getByTestId('owner-put-button');
  await expect(put).toBeVisible({ timeout: 60000 });
  await step(page, 'put-on', [page.getByTestId('piece-stage-name'), put]);
  await put.click();
  await expect.poll(() => card.state.currentId, { timeout: 60000 }).toMatch(/^mine-/);

  // The playbook says the same steps, in the same order, and a meaning for every mark.
  const told = journey.steps.filter((item: any) => item.screen).map((item: any) => [item.id, item.marks.map((mark: any) => mark.n)]);
  expect(told).toEqual(Object.entries(marks).map(([id, list]) => [id, list.map(mark => mark.n)]));
  if (DIR) writeFileSync(`${DIR}/marks.json`, `${JSON.stringify(marks, null, 1)}\n`);
});
