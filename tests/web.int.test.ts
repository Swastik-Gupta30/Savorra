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
/** The recordings that would have gone to Groq. */
const recordings: File[] = [];

beforeAll(async () => {
  app = await startApp({
    startAt: 'now',
    whisper: async (_url, init) => {
      recordings.push((init?.body as FormData).get('file') as File);
      return Response.json({ segments: [{ text: 'Haan, masala dosa.', no_speech_prob: 0.01 }] });
    },
  });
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
  // Chrome's pretend microphone beeps once a second.
  const args = ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'];
  browser = await chromium.launch({ channel: 'chrome', args });
  const person = await browser.newContext({
    viewport: { width: 1280, height: 860 },
    reducedMotion: 'reduce',
  });
  page = await person.newPage();
  page.setDefaultTimeout(10_000);
  page.on('pageerror', (error) => broken.push(error.message));
  // React says here when it had to guess, for example because two parts share a key.
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource'))
      broken.push(message.text());
  });
});
afterAll(async () => {
  await browser?.close();
  await web?.close();
  await app?.drop();
});

/** WCAG 2.2 A and AA, and nothing sticking out of the sides. */
async function expectAccessible(screen: string) {
  // axe skips contrast on top of an image, and the steel is a gradient over a plain colour.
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

/** A key for an assistant, made in the settings the way a person would. */
async function newKey(window: Page): Promise<string> {
  await window.goto(`${site}/settings`);
  await window.getByLabel('Which assistant is it for?').fill('Test');
  await window.getByRole('button', { name: 'Create a key' }).click();
  return (await window.locator('.copy-box pre').first().innerText()).trim();
}

describe('the web app', () => {
  it('shows what it does, with a sample order that needs no account', async () => {
    await page.goto(site);
    await page.getByRole('heading', { name: 'Say what you feel like eating.' }).waitFor();
    // Without 3D the page has to do without, and it says so in its class.
    await page.locator('.story.is-open, .story.is-flat').waitFor();
    await expectAccessible('the welcome page');
    await page.getByRole('radio', { name: 'Masala dosa, jaldi' }).check({ force: true });
    await page.locator('.sample').getByText('Sweet Corner 85, about 22 min').waitFor();
    expect(await page.locator('.sample .bill-total').innerText()).toMatch(/₹300\.60/);
    await button('Haan, pack it').click();
    await page.getByText('That was a sample').waitFor();
    await expectAccessible('a finished sample order');
  });

  it('plays the story while it scrolls, without an error', async () => {
    const moving = await browser.newPage({ viewport: { width: 1100, height: 720 } });
    moving.on('pageerror', (error) => broken.push(error.message));
    await moving.goto(site);
    await moving.locator('.story.is-live, .story.is-flat').waitFor();
    const colour = () =>
      moving.evaluate<string>("getComputedStyle(document.querySelector('.story')).backgroundColor");
    if (await moving.locator('.story.is-live').count()) {
      expect(await colour()).toBe('rgb(15, 74, 53)');
      const [chilli, turmeric] = ['rgb(174, 35, 24)', 'rgb(236, 169, 31)'];
      for (const [along, expected] of [
        [0.4, chilli],
        [0.99, turmeric],
      ] as const) {
        await moving.evaluate(
          `scrollTo(0, (document.querySelector('.story').offsetHeight - innerHeight) * ${along})`,
        );
        await expect.poll(colour, { timeout: 8_000 }).toBe(expected);
      }
      // The button of the first panel has gone, so it can't be clicked or tabbed to.
      expect(await moving.getByRole('link', { name: 'Get started' }).count()).toBe(0);
    }
    await moving.setViewportSize({ width: 390, height: 780 }); // starts the scene again
    await moving.locator('.story.is-live, .story.is-flat').waitFor();
    await moving.close();
  });

  it('signs someone up, one question at a time', async () => {
    await page.getByRole('link', { name: 'Order a real one' }).click();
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
    await page.getByText(/AI models run by Groq/).waitFor();
    await expectAccessible('the account question');
    await button('Create account').click();
    await page.getByRole('heading', { name: /, Asha\?$/ }).waitFor();
    await page.getByRole('heading', { name: /near Home/ }).waitFor();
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
    for (const path of ['/orders', '/settings']) {
      await page.goto(site + path);
      await page.getByRole('heading', { level: 1 }).waitFor();
      await expectAccessible(`${path} on a phone`);
    }
  });

  it('does without 3D on a computer that has no graphics card', async () => {
    const args = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
    const slow = await chromium.launch({ channel: 'chrome', args });
    const visitor = await slow.newPage({ viewport: { width: 1100, height: 720 } });
    visitor.on('pageerror', (error) => broken.push(error.message));
    await visitor.goto(site);
    await visitor.locator('.story.is-flat').waitFor();
    await visitor.getByRole('link', { name: 'Get started' }).click();
    await visitor.getByRole('heading', { name: 'What do you eat?' }).waitFor();
    await visitor.setViewportSize({ width: 390, height: 780 });
    await visitor.goto(`${site}/login`);
    const [tiffin, scene] = ['.packing svg.tiffin', '.packing'].map((s) => visitor.locator(s));
    await tiffin?.waitFor();
    const bottom = async (part = scene) => {
      const box = await part?.boundingBox();
      return box ? box.y + box.height : NaN;
    };
    expect(await bottom(tiffin)).toBeLessThanOrEqual(await bottom()); // all of it can be seen
    await slow.close();
  });

  it('keeps two windows and an assistant in step, up to a cancelled order', async () => {
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.goto(site);
    const cart = (window: Page) => window.getByRole('complementary', { name: 'Your cart' });
    const other = await page.context().newPage();
    other.setDefaultTimeout(10_000);
    other.on('pageerror', (error) => broken.push(error.message));
    await other.goto(site);
    await cart(other)
      .getByText(/Gulab Jamun/)
      .waitFor();

    // A change in one window shows in the other, with the same total.
    await cart(page)
      .getByRole('button', { name: /^One more Gulab Jamun/ })
      .click();
    await expect.poll(() => cart(other).locator('output').innerText()).toBe('2');
    const total = (window: Page) => cart(window).locator('.bill-total dd').innerText();
    expect(await total(other)).toBe(await total(page));

    await cart(page).getByRole('button', { name: 'Review order' }).click();
    const confirm = page.getByRole('button', { name: /^Confirm order/ });
    await confirm.waitFor();
    expect(await confirm.innerText()).toContain(await total(other));
    await confirm.click();
    await cart(other).getByText('Already on its way').waitFor();
    const code = (await page.locator('.tracker .plate').last().innerText()).slice(0, 9);

    // The other window opens the order and cancels it. This one hears about it.
    await cart(other).getByRole('link').click();
    await other.getByRole('button', { name: 'Cancel order' }).click();
    await other.getByRole('dialog').getByRole('button', { name: 'Cancel order' }).click();
    await other.getByText(/Your refund of/).waitFor();
    await page.locator('.tracker').getByRole('heading', { name: 'Cancelled' }).waitFor();
    const assistant = await app.assistant(await newKey(other));
    const order = await assistant.ok('track_order', { order_id: code });
    expect(order.status).toBe('CANCELLED');
    await other.close();

    // A phone has no cart beside the chat, so an order from an assistant shows above the composer.
    await page.setViewportSize({ width: 390, height: 780 });
    const { results } = await assistant.ok('search_restaurants', { query: 'gulab jamun' });
    await assistant.ok('add_to_cart', { dish_id: results[0].matching_dishes[0].dish_id });
    await page.locator('button.cart-bar').waitFor();
    const { confirmation_id } = await assistant.ok('preview_order');
    const placed = await assistant.ok('place_order', { confirmation_id });
    const coming = page.getByRole('link', { name: /Waiting for the kitchen/ });
    await coming.waitFor();
    await expectAccessible('an order on its way on a phone');
    await assistant.ok('cancel_order', { order_id: placed.order_id });
    await expect.poll(() => coming.count()).toBe(0);
  });

  it('writes down what someone says, and leaves sending it to them', async () => {
    await page.goto(site);
    const box = page.getByLabel('Message to Genie');
    await box.fill('For lunch:');
    await button('Speak your message').click();
    await button('Finish recording').waitFor();
    await expectAccessible('a recording on a phone');
    await page.getByText(/^Listening, 1 s/).waitFor();
    await button('Finish recording').click();
    await expect.poll(() => box.inputValue()).toBe('For lunch: Haan, masala dosa.');
    expect(recordings).toHaveLength(1);
    expect(recordings[0]?.name).toBe('recording.webm');
    expect(recordings[0]?.size).toBeGreaterThan(1000);
    expect(await page.locator('.order-card').count()).toBe(0); // nothing was sent
    await page.getByText('Check the words, then send.').waitFor();
    await expectAccessible('a message to check');

    // Escape throws a recording away.
    await button('Speak your message').click();
    await button('Finish recording').waitFor();
    await page.keyboard.press('Escape');
    await button('Speak your message').waitFor();
    expect(recordings).toHaveLength(1);

    await page.evaluate(
      `navigator.mediaDevices.getUserMedia = () =>
        Promise.reject(new DOMException('blocked', 'NotAllowedError'))`,
    );
    await button('Speak your message').click();
    await page.getByText(/The microphone is blocked/).waitFor();
    expect(await box.inputValue()).toBe('For lunch: Haan, masala dosa.');
  });

  it('reads new replies aloud, once someone asks for it', async () => {
    await page.goto(site);
    await button('New chat').click();
    await page.evaluate(`globalThis.said = [];
      speechSynthesis.speak = (words) => said.push(words.text);
      speechSynthesis.cancel = () => said.push('(quiet)')`);
    const said = () => page.evaluate('said.splice(0)') as Promise<string[]>;
    const ask = async (text: string) => {
      const before = await page.locator('.reply').count();
      await page.getByLabel('Message to Genie').fill(text);
      await button('Send').click();
      await expect.poll(() => page.locator('.reply').count()).toBe(before + 1);
      await button('Send').waitFor();
    };
    await ask('hello');
    expect((await said()).filter((words) => words !== '(quiet)')).toEqual([]);

    const aloud = button('Read aloud');
    await aloud.click();
    expect(await aloud.getAttribute('aria-pressed')).toBe('true');
    expect((await said()).length).toBeGreaterThan(1); // the reply on the screen
    await expectAccessible('spoken replies on a phone');
    await ask('hello again');
    await expect
      .poll(async () => (await said()).some((w) => /\w/.test(w) && w !== '(quiet)'))
      .toBe(true);

    await button('Speak your message').click(); // it must not hear itself
    await button('Finish recording').waitFor();
    expect(await said()).toContain('(quiet)');
    await page.keyboard.press('Escape');
    await aloud.click();
    expect(await aloud.getAttribute('aria-pressed')).toBe('false');
  });

  it('changes what someone eats, everywhere at once, and asks before allowing more', async () => {
    await page.goto(`${site}/settings`);
    await page.getByRole('checkbox', { name: /Dairy/ }).check({ force: true });
    await button(/^Save/).click();
    await expect.poll(() => page.locator('.save-bar.is-open').count()).toBe(0);
    const assistant = await app.assistant(await newKey(page));
    const { results } = await assistant.ok('search_restaurants', { query: 'gulab jamun' });
    expect(results).toEqual([]);
    await page.goto(`${site}/settings`);
    await page.getByRole('checkbox', { name: /Dairy/ }).uncheck({ force: true });
    await button(/^Save/).click();
    await page.getByRole('dialog').waitFor();
    await expectAccessible('the question before allowing more');
    await page.keyboard.press('Escape');
  });

  it('logs out, and back in to the same account', async () => {
    await page.goto(`${site}/settings`);
    await button('Log out').click();
    await page.getByRole('link', { name: 'Log in' }).click();
    await expectAccessible('the login page');
    await page.getByLabel('Email').fill('asha@example.com');
    await page.getByLabel('Password').fill('not the right one');
    await button('Log in').click();
    await page.getByRole('alert').waitFor();
    await page.getByLabel('Password').fill('a short test sentence');
    await button('Log in').click();
    await page.getByRole('link', { name: 'Orders' }).click();
    await page.getByText('2 × Kadai Paneer').first().waitFor();
  });

  it('never threw an error', () => {
    expect(broken).toEqual([]);
  });
});
