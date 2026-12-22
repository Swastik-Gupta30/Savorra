import { users } from '@twiggy/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuthContext, LlmLimits } from '../src/index';
import { createWorld, inBrowser, refusal, type World } from './world';

let world: World;
beforeAll(async () => {
  world = await createWorld();
});
afterAll(() => world?.drop());

const result = (n: number) => ({
  state: { turn: n },
  title: `message ${n}`,
  user: [{ type: 'text', text: `message ${n}` }],
  assistant: [{ type: 'text', text: `reply ${n}` }],
  usage: [],
});

describe('conversations', () => {
  it('carries the state from one turn to the next and saves both messages', async () => {
    const { conversations } = world;
    const ctx = inBrowser(await world.newUser());
    const first = await conversations.startTurn(ctx, undefined);
    await conversations.finishTurn(ctx, first, result(1));
    world.wait(5);
    const second = await conversations.startTurn(ctx, first.conversationId);
    expect(second.state).toEqual({ turn: 1 });
    await conversations.finishTurn(ctx, second, result(2));

    const saved = await conversations.get(ctx, first.conversationId);
    expect(saved.title).toBe('message 1'); // the first message names the conversation
    expect(saved.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant']);
    expect((await conversations.list(ctx)).conversations).toHaveLength(1);
  });

  it('refuses a second message while Genie is still answering the first', async () => {
    const { conversations } = world;
    const ctx = inBrowser(await world.newUser());
    const turn = await conversations.startTurn(ctx, undefined);
    const again = () => conversations.startTurn(ctx, turn.conversationId);
    expect((await refusal(again())).code).toBe('CONVERSATION_BUSY');

    await conversations.abandonTurn(ctx, turn);
    await expect(again()).resolves.toMatchObject({ conversationId: turn.conversationId });
  });

  it('lets exactly one of several simultaneous messages through', async () => {
    const { conversations } = world;
    const ctx = inBrowser(await world.newUser());
    const turn = await conversations.startTurn(ctx, undefined);
    await conversations.finishTurn(ctx, turn, result(1));
    const tries = await Promise.allSettled(
      Array.from({ length: 5 }, () => conversations.startTurn(ctx, turn.conversationId)),
    );
    expect(tries.filter((t) => t.status === 'fulfilled')).toHaveLength(1);
  });

  it('takes over from a turn that died, and ignores it if it comes back', async () => {
    const { conversations } = world;
    const ctx = inBrowser(await world.newUser());
    const dead = await conversations.startTurn(ctx, undefined);
    world.wait(91);
    const next = await conversations.startTurn(ctx, dead.conversationId);
    const late = await refusal(conversations.finishTurn(ctx, dead, result(1)));
    expect(late.code).toBe('CONVERSATION_BUSY');
    await conversations.abandonTurn(ctx, dead); // must not free the newer turn
    expect((await refusal(conversations.startTurn(ctx, dead.conversationId))).code).toBe(
      'CONVERSATION_BUSY',
    );
    await conversations.finishTurn(ctx, next, result(2));
  });

  it("never shows or changes someone else's conversation", async () => {
    const { conversations } = world;
    const mine = inBrowser(await world.newUser());
    const other = inBrowser(await world.newUser());
    const turn = await conversations.startTurn(mine, undefined);
    await conversations.finishTurn(mine, turn, result(1));
    const id = turn.conversationId;
    expect((await refusal(conversations.get(other, id))).code).toBe('NOT_FOUND');
    expect((await refusal(conversations.startTurn(other, id))).code).toBe('NOT_FOUND');
    expect((await refusal(conversations.remove(other, id))).code).toBe('NOT_FOUND');
    expect((await conversations.list(other)).conversations).toEqual([]);
    await conversations.remove(mine, id);
    expect((await refusal(conversations.get(mine, id))).code).toBe('NOT_FOUND');
  });

  it('is only for the web app: tokens for AI clients are refused', async () => {
    const ctx = await world.newUser();
    expect((await refusal(world.conversations.startTurn(ctx, undefined))).code).toBe('FORBIDDEN');
  });
});

describe("Genie's own key", () => {
  it('acts for the user on /mcp until the turn ends', async () => {
    const { accounts } = world;
    const ctx = inBrowser(await world.newUser());
    const { token, revoke } = await accounts.createAgentToken(ctx);
    expect(await accounts.authenticate(token)).toMatchObject({ userId: ctx.userId, kind: 'agent' });
    await revoke();
    expect(await accounts.authenticate(token).catch(() => null)).toBeNull();
  });

  it('dies on its own if a turn never ends', async () => {
    const { accounts } = world;
    const { token } = await accounts.createAgentToken(inBrowser(await world.newUser()));
    world.wait(16 * 60);
    expect(await accounts.authenticate(token).catch(() => null)).toBeNull();
  });

  it('is only given to a signed-in browser', async () => {
    const ctx: AuthContext = await world.newUser();
    expect((await refusal(world.accounts.createAgentToken(ctx))).code).toBe('FORBIDDEN');
  });
});

describe('the language model quota', () => {
  const limits: LlmLimits = {
    requestsPerMinute: 3,
    requestsPerDay: 100,
    tokensPerMinute: 8000,
    reservedRequests: 20,
  };
  const quota = () => world.llmQuota(limits);

  it('allows so many calls a minute for each model', async () => {
    const { take } = quota();
    const calls = [];
    for (let i = 0; i < 4; i += 1) calls.push(await take('per-minute', false));
    expect(calls).toEqual([true, true, true, false]);
    expect(await take('another-model', false)).toBe(true);
    world.wait(61);
    expect(await take('per-minute', false)).toBe(true);
  });

  it('keeps the last calls of the day for the demo and our own evals', async () => {
    await quota().report('daily', { requestsLeft: 15, tokensLeft: 8000 });
    expect(await quota().take('daily', false)).toBe(false);
    expect(await quota().take('daily', true)).toBe(true);
  });

  it('waits until enough tokens have come back', async () => {
    await quota().report('tokens', { requestsLeft: 90, tokensLeft: 300 });
    expect(await quota().take('tokens', false)).toBe(false);
    world.wait(20); // 8,000 a minute
    expect(await quota().take('tokens', false)).toBe(true);
  });

  it('leaves a model alone for as long as Groq says', async () => {
    await quota().report('blocked', { requestsLeft: 90, tokensLeft: 8000, retryAfterSeconds: 42 });
    expect(await quota().take('blocked', true)).toBe(false);
    world.wait(43);
    expect(await quota().take('blocked', true)).toBe(true);
  });

  it('keeps the reserve away from test users, because anyone can create one', async () => {
    const { userId } = await world.newUser();
    expect(await quota().mayUseReserve(userId)).toBe(false);
    await world.db.update(users).set({ quotaClass: 'reserved' }).where(eq(users.id, userId));
    expect(await quota().mayUseReserve(userId)).toBe(true);
  });
});
