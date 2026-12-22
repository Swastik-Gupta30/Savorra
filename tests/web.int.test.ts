import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import type { AxeResults } from 'axe-core';
import { chromium, type Browser, type Page } from 'playwright-core';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, type TestApp } from '../apps/server/test/client';

// The web app in a real Chrome, against the real server. Genie runs without a language model.
const PEANUT_CHIKKI = 'D0156'; // at Dosa Junction 7, Bengaluru
const axe = readFileSync(
  fileURLToPath(new URL('../node_modules/axe-core/axe.min.js', import.meta.url)),
  'utf8',
);

let app: TestApp;
let web: ViteDevServer;
let browser: Browser;
let page: Page;
let site: string;
const broken: string[] = [];

beforeAll(async () => {
  // Countdowns use the time the server sends, which is the real one.
  app = await startApp({ startAt: Date.now() });
  const root = fileURLToPath(new URL('../apps/web', import.meta.url));
  const api = { target: app.mcpUrl.replace('/mcp', ''), changeOrigin: false };
  web = await createServer({
    root,
    configFile: `${root}/vite.config.ts`,
    cacheDir: `${root}/node_modules/.vite-test`, // a running `pnpm dev` keeps its own
    logLevel: 'error',
    server: { port: 0, strictPort: false, hmr: false, proxy: { '/api': api } },
  });
  await web.listen();
  site = web.resolvedUrls?.local[0]?.replace(/\/$/, '') ?? '';
  browser = await chromium.launch({ channel: 'chrome' });
  page = await browser.newPage({
    viewport: { width: 1280, height: 860 },
    reducedMotion: 'reduce',
  });
  page.setDefaultTimeout(10_000);
  page.on('pageerror', (error) => broken.push(error.message));
});
afterAll(async () => {
  await browser?.close();
  await web?.close();
  await app?.drop();
});

/** WCAG 2.2 A and AA, and nothing sticking out of the sides. */
async function expectAccessible(screen: string) {
  // axe skips contrast on top of an image, and the paper texture is one.
  await page.addStyleTag({ content: 'body, body * { background-image: none !important; }' });
  await page.evaluate(axe);
  const violations = await page.evaluate(async () => {
    const { axe } = globalThis as unknown as {
      axe: { run: (options: object) => Promise<AxeResults> };
    };
    const tags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
    const { violations } = await axe.run({ runOnly: { type: 'tag', values: tags } });
    return violations.map(
      (v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 160)).join('\n  ')}`,
    );
  });
  expect(violations, `accessibility of ${screen}`).toEqual([]);
  const overflow = await page.evaluate<number>(
    'document.documentElement.scrollWidth - document.documentElement.clientWidth',
  );
  expect(overflow, `sideways overflow of ${screen}`).toBeLessThanOrEqual(0);
}
const button = (name: string | RegExp) => page.getByRole('button', { name });
const say = async (text: string) => {
  await page.locator('.composer textarea').fill(text);
  await page.keyboard.press('Enter');
};

describe('the web app', () => {
  it('signs someone up, one question at a time', async () => {
    await page.goto(site);
    await expectAccessible('the welcome page');
    await page.getByRole('link', { name: 'Get started' }).click();
    await page.getByRole('radio', { name: /^Vegetarian/ }).check({ force: true });
    await expectAccessible('the diet question');
    await button('Continue').click();
    await page.getByRole('checkbox', { name: /Peanuts/ }).check({ force: true });
    await expectAccessible('the allergy question');
    await button('Continue').click();
    await page.getByText('Bengaluru', { exact: true }).click();
    await page.getByLabel('Street address').fill('12 MG Road');
    await expectAccessible('the address question');
    await button('Continue').click();
    await page.getByText('₹500', { exact: true }).click();
    await expectAccessible('the budget question');
    await button('Continue').click();
    await page.getByLabel('Name').fill('Asha');
    await page.getByLabel('Email').fill('asha@example.com');
    await page.getByLabel('Password').fill('a short test sentence');
    await expectAccessible('the account question');
    await button('Create account').click();
    await page.getByRole('heading', { name: 'What do you feel like, Asha?' }).waitFor();
    await page.getByRole('heading', { name: /Open now near Home/ }).waitFor();
    await expectAccessible('an empty chat');
  });

  it('shows what Genie does, fills the cart and asks before ordering', async () => {
    await say('kadai paneer from Tadka Cafe 73');
    const card = page.locator('.order-card');
    await card.waitFor();
    expect(await page.locator('.step-title').allInnerTexts()).toContain(
      'Checked the price and safety',
    );
    await page.locator('.step summary').first().click();
    expect(await page.locator('.step-raw').first().innerText()).toMatch(/search_restaurants/);
    expect(await card.innerText()).toMatch(/No peanut listed in any dish/);
    const cart = page.getByRole('complementary', { name: 'Your cart' });
    expect(await cart.innerText()).toMatch(/Kadai Paneer/);
    await expectAccessible('an order card');

    // Changing the cart makes the card out of date: that price can't be confirmed any more.
    await cart
      .getByRole('button', { name: /more|add|one more/i })
      .first()
      .click();
    await button('See it as it is now').click();
    await card.getByText('2 × Kadai Paneer').waitFor();
  });

  it('follows the order to the door', async () => {
    await button(/^Confirm order/).click();
    const tracker = page.locator('.tracker');
    await tracker.waitFor();
    await expectAccessible('a placed order');
    await tracker.getByRole('link', { name: 'Follow this order' }).click();
    await page.getByRole('heading', { name: 'Waiting for the kitchen' }).waitFor();
    await expectAccessible('order tracking');
    app.wait(3600);
    await page.getByRole('heading', { name: 'Delivered' }).waitFor();
    await page.getByRole('link', { name: 'Orders' }).click();
    await page.getByText('2 × Kadai Paneer').first().waitFor();
    await expectAccessible('the list of orders');
  });

  it('connects an AI assistant, and shows at once what it did and what it was refused', async () => {
    await page.getByRole('link', { name: 'Settings' }).click();
    await page.getByLabel('Which assistant is it for?').fill('Claude');
    await button('Create a key').click();
    const key = (await page.locator('.copy-box pre').first().innerText()).trim();
    await expectAccessible('settings with a new key');
    await page.getByRole('link', { name: 'Genie' }).click();

    const assistant = await app.assistant(key);
    const found = await assistant.ok('search_restaurants', { query: 'gulab jamun' });
    await assistant.ok('add_to_cart', { dish_id: found.results[0].matching_dishes[0].dish_id });
    await page
      .getByRole('complementary', { name: 'Your cart' })
      .getByText(/Gulab Jamun/)
      .waitFor();
    await assistant.refused('add_to_cart', { dish_id: PEANUT_CHIKKI });
    await page.getByText(/not safe for you: contains peanut/).waitFor();
  });

  it('works on a phone, with the cart one tap away', async () => {
    await page.setViewportSize({ width: 360, height: 740 });
    await button('Earlier chats').click();
    await page.getByRole('dialog').getByText('kadai paneer from Tadka Cafe 73').waitFor();
    await expectAccessible('earlier chats on a phone');
    await page.keyboard.press('Escape');
    await page.locator('.cart-bar').click();
    const sheet = page.getByRole('dialog', { name: 'Your cart' });
    await expectAccessible('the cart on a phone');
    await sheet.getByRole('button', { name: 'Review order' }).click();
    const confirm = button(/^Confirm order/);
    await confirm.waitFor();
    await expect
      .poll(async () => {
        const box = await confirm.boundingBox();
        return box !== null && box.y > 0 && box.y + box.height < 740;
      })
      .toBe(true);
    await expectAccessible('an order card on a phone');
    for (const path of ['/orders', '/settings', '/photos']) {
      await page.goto(site + path);
      await page.getByRole('heading', { level: 1 }).waitFor();
      await expectAccessible(`${path} on a phone`);
    }
  });

  it('never threw an error', () => {
    expect(broken).toEqual([]);
  });
});
