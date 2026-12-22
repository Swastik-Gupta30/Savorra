import type { LiveEvent } from '@twiggy/schemas';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, type TestApp } from './client';

let server: TestApp;
beforeAll(async () => {
  server = await startApp();
});
afterAll(() => server?.drop());

/** Listens like a browser's EventSource. `next` waits for the first event that fits. */
async function listen(token: string, lastEventId?: string) {
  const stop = new AbortController();
  const res = await fetch(server.mcpUrl.replace('/mcp', '/api/stream'), {
    headers: {
      Authorization: `Bearer ${token}`,
      ...(lastEventId && { 'Last-Event-ID': lastEventId }),
    },
    signal: stop.signal,
  });
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  const next = async (kind: LiveEvent['event']) => {
    for (;;) {
      const end = buffer.indexOf('\n\n');
      if (end < 0) {
        const { value, done } = await reader.read();
        if (done) throw new Error(`The stream ended before ${kind}`);
        buffer += value;
        continue;
      }
      const block = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      const field = (name: string) => new RegExp(`^${name}: (.*)$`, 'm').exec(block)?.[1];
      if (field('event') === kind) return { id: field('id'), data: JSON.parse(field('data')!) };
    }
  };
  return { res, next, stop: () => stop.abort() };
}

const veg = { diet: 'veg', allergens: ['peanut'], city: 'Bengaluru' };

describe('live updates', () => {
  it('needs a signed-in user', async () => {
    const res = await request(server.app).get('/api/stream');
    expect([res.status, res.body.error.code]).toEqual([401, 'UNAUTHENTICATED']);
  });

  it('shows what another client does to the cart, the orders and the safety log', async () => {
    const token = await server.token(veg);
    const live = await listen(token);
    expect(live.res.headers.get('content-type')).toBe('text/event-stream');
    expect((await live.next('cart.updated')).data.items).toEqual([]);

    const claude = await server.assistant(token);
    await claude.ok('add_to_cart', { dish_id: 'D2707' });
    expect((await live.next('cart.updated')).data.items).toMatchObject([{ dish_id: 'D2707' }]);

    const { items } = await claude.ok('get_menu', { restaurant_id: 'R109', include_unsafe: true });
    const unsafe = items.find((d: { safe_for_you: boolean }) => !d.safe_for_you);
    await claude.refused('add_to_cart', { dish_id: unsafe.dish_id });
    expect((await live.next('guardrail.triggered')).data.kind).toMatch(/_BLOCK$/);

    const preview = await claude.ok('preview_order');
    const order = await claude.ok('place_order', { confirmation_id: preview.confirmation_id });
    const placed = await live.next('order.updated');
    expect(placed.data).toMatchObject({ code: order.code, status: 'PLACED' });
    live.stop();

    // While nobody was listening, the restaurant accepted it.
    server.wait(31);
    const again = await listen(token, placed.id);
    expect((await again.next('order.updated')).data.status).toBe('ACCEPTED');
    server.wait(46);
    expect((await again.next('order.updated')).data.status).toBe('PREPARING');
    again.stop();
  });

  it('sends a refusal that happened while the browser was reconnecting, but only once', async () => {
    const token = await server.token(veg);
    const live = await listen(token);
    const { id } = await live.next('cart.updated');
    live.stop();
    const claude = await server.assistant(token);
    await claude.refused('add_to_cart', { dish_id: 'D0156' }); // peanut chikki

    const again = await listen(token, id);
    const missed = await again.next('guardrail.triggered');
    expect(missed.data.kind).toBe('ALLERGEN_BLOCK');
    again.stop();

    // Not to someone who has seen it, or who opens the page afresh.
    for (const seen of [missed.id, undefined]) {
      const later = await listen(token, seen);
      await claude.ok('add_to_cart', { dish_id: 'D2707' });
      await expect(
        Promise.race([
          later.next('guardrail.triggered').then(() => 'refusal'),
          new Promise((done) => setTimeout(() => done('nothing'), 300)),
        ]),
      ).resolves.toBe('nothing');
      later.stop();
    }
  });

  it("never shows another user's changes", async () => {
    const [mine, theirs] = [await server.token(veg), await server.token(veg)];
    const live = await listen(mine);
    await live.next('cart.updated');
    await (await server.assistant(theirs)).ok('add_to_cart', { dish_id: 'D2707' });
    await (await server.assistant(mine)).ok('add_to_cart', { dish_id: 'D2707', quantity: 3 });
    expect((await live.next('cart.updated')).data.items).toMatchObject([{ quantity: 3 }]);
    live.stop();
  });
});
