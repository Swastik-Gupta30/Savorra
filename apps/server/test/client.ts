import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { readDataset, seedCatalog } from '@twiggy/db';
import { createTestDatabase } from '@twiggy/db/testing';
import { createVoice, createGenie, type GenieMessage } from '@twiggy/agent';
import type { ChatData, ChatMessage } from '@twiggy/schemas';
import type { LanguageModel } from 'ai';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import request, { type Agent, type Test } from 'supertest';
import { createApp } from '../src/app';
import { readConfig, type ServerConfig } from '../src/config';

export const ORIGIN = 'http://app.test';

export interface AppOptions {
  /** Genie's language models, by id. Without one Genie works from its parser and templates. */
  model?: (id: string) => LanguageModel;
  narration?: 'llm' | 'template';
  /** Which models Genie asks for. The defaults if left out. */
  models?: ServerConfig['genie']['models'];
  /** The time the app thinks it is. It moves only with `wait()`, unless it is the real time. */
  startAt?: number | 'now';
  /** Answers instead of Groq's speech recognition. Without it there is no voice. */
  whisper?: typeof fetch;
}

/** What Genie sent back for one message. */
export interface GenieReply {
  conversationId: string;
  text: string;
  /** The tools it called, in order. */
  tools: string[];
  calls: { toolName: string; input: Record<string, unknown>; output?: unknown }[];
  policy: ChatData['policy'];
  cart?: ChatData['cart'];
  preview?: ChatData['preview'];
  order?: ChatData['order'];
  options: ChatData['options']['options'];
  degraded: boolean;
  error: string | null;
}

/** The real app on a database of its own. */
export async function startApp({
  model,
  narration = 'template',
  models,
  whisper,
  startAt = Date.parse('2026-12-23T08:00:00Z'),
}: AppOptions = {}) {
  const { db, drop } = await createTestDatabase();
  await seedCatalog(db, await readDataset());
  let time = startAt === 'now' ? 0 : startAt;
  const server = createServer().listen(0);
  const mcpUrl = `http://localhost:${(server.address() as AddressInfo).port}/mcp`;
  const base = readConfig({});
  const config = {
    ...base,
    trustForwardedFor: true,
    live: { pollMs: 25, maxMs: 10_000 },
    genie: { ...base.genie, mcpUrl, narration, models: models ?? base.genie.models },
  };
  const app = createApp({
    db,
    config,
    now: () => new Date(startAt === 'now' ? Date.now() + time : time),
    genie: createGenie(config.genie, model ?? null),
    voice: createVoice({ groqApiKey: whisper ? 'test' : null, model: 'whisper' }, whisper),
  });
  server.on('request', app);
  const clients: Client[] = [];
  let address = 0;

  /** A fresh client address, so tests don't use up each other's rate limits. */
  const newIp = () => `10.0.${(address += 1) >> 8}.${address & 255}`;
  const token = async (profile: object = {}): Promise<string> => {
    const res = await request(app)
      .post('/api/eval/token')
      .set('X-Forwarded-For', newIp())
      .send(profile);
    return res.body.token as string;
  };
  return {
    app,
    db,
    mcpUrl,
    async drop() {
      await Promise.all(clients.map((c) => c.close()));
      server.close();
      await drop();
    },
    newIp,
    token,
    wait: (seconds: number) => {
      time += seconds * 1000;
    },
    /** An AI client with its own user. */
    async client(profile: object = {}) {
      const bearer = `Bearer ${await token(profile)}`;
      const send = (
        method: 'get' | 'post' | 'patch' | 'delete',
        path: string,
        body?: object,
      ): Test => request(app)[method](`/api${path}`).set('Authorization', bearer).send(body);
      return {
        get: (path: string) => send('get', path),
        post: (path: string, body?: object) => send('post', path, body),
        patch: (path: string, body?: object) => send('patch', path, body),
        delete: (path: string) => send('delete', path),
      };
    },
    /** An AI assistant: the official MCP client, over real HTTP. It checks every output schema. */
    async assistant(who: object | string = {}) {
      const bearer = typeof who === 'string' ? who : await token(who);
      const client = new Client({ name: 'test-assistant', version: '1.0.0' });
      const requestInit = { headers: { Authorization: `Bearer ${bearer}` } };
      await client.connect(
        new StreamableHTTPClientTransport(new URL(mcpUrl), { requestInit }) as Transport,
      );
      clients.push(client);
      const { tools } = await client.listTools();
      const call = async (name: string, args: Record<string, unknown> = {}) => {
        const result = (await client.callTool({ name, arguments: args })) as CallToolResult;
        const [content] = result.content;
        const text = JSON.parse(content?.type === 'text' ? content.text : 'null');
        return { result, text };
      };
      return {
        client,
        tools,
        token: bearer,
        call,
        /** A call that must work. */
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        async ok(name: string, args?: Record<string, unknown>): Promise<any> {
          const { result, text } = await call(name, args);
          if (result.isError) throw new Error(`${name} was refused: ${JSON.stringify(text)}`);
          return result.structuredContent;
        },
        /** A call that must be refused. */
        async refused(name: string, args?: Record<string, unknown>) {
          const { result, text } = await call(name, args);
          if (!result.isError) throw new Error(`${name} should have been refused`);
          return text.error as {
            code: string;
            message: string;
            hint: string | null;
            details: Record<string, unknown>;
          };
        },
      };
    },
    /** A signed-in browser, which keeps cookies and sends Origin and Host like a real one. */
    async browser(email: string): Promise<Agent> {
      const agent = request.agent(app).set({ Origin: ORIGIN, Host: 'app.test' });
      await agent
        .post('/api/auth/signup')
        .set('X-Forwarded-For', newIp())
        .send({
          email,
          password: 'correct horse battery',
          display_name: 'Asha',
          diet: 'veg',
          allergens: ['peanut'],
          address: { label: 'Home', line1: '12 MG Road', city: 'Bengaluru' },
        })
        .expect(201);
      return agent;
    },
    /**
     * A new user in the web app, chatting with Genie. Signing up hashes a password, which is slow
     * on purpose, so this turns an evaluation token into a browser session instead.
     */
    async genie(profile: GenieUser = {}) {
      const key = await token(profile);
      const digest = createHash('sha256').update(key).digest();
      await db.$client.query("UPDATE auth_tokens SET kind = 'session' WHERE token_hash = $1", [
        digest,
      ]);
      const browser = request
        .agent(app)
        .set({ Origin: ORIGIN, Host: 'app.test', Cookie: `twg_session=${key}` });
      return {
        browser,
        say: chatWith(browser),
        orders: async () => (await browser.get('/api/orders').expect(200)).body.orders,
        cart: async () => (await browser.get('/api/cart').expect(200)).body,
      };
    },
  };
}

export interface GenieUser {
  city?: string;
  diet?: string;
  allergens?: string[];
  budget?: number;
}

/** A chat with Genie. Each call sends one message and collects the streamed answer. */
export function chatWith(browser: Agent) {
  let conversation: string | undefined;
  return async (message: string | ChatMessage): Promise<GenieReply> => {
    const res = await browser
      .post('/api/chat')
      .send({
        conversation_id: conversation,
        message: typeof message === 'string' ? { text: message } : message,
      })
      .expect(200);
    const chunks = res.text
      .split('\n\n')
      .filter((line) => line.startsWith('data: {'))
      .map((line) => JSON.parse(line.slice(6)));
    const of = (type: string) => chunks.filter((c) => c.type === type);
    const last = (kind: string) => of(`data-${kind}`).at(-1)?.data;
    const outputs = new Map(of('tool-output-available').map((c) => [c.toolCallId, c.output]));
    const calls = of('tool-input-available').map((c) => ({
      toolName: c.toolName,
      input: c.input,
      output: outputs.get(c.toolCallId),
    }));
    const { conversation_id } = of('start')[0].messageMetadata as GenieMessage['metadata'] & {
      conversation_id: string;
    };
    conversation = conversation_id;
    return {
      conversationId: conversation_id,
      text: of('text-delta')
        .map((c) => c.delta)
        .join(''),
      tools: calls.map((c) => c.toolName),
      calls,
      policy: last('policy'),
      cart: last('cart'),
      preview: last('preview'),
      order: last('order'),
      options: last('options')?.options ?? [],
      degraded: last('quota') !== undefined,
      error: of('error')[0]?.errorText ?? null,
    };
  };
}
export type TestApp = Awaited<ReturnType<typeof startApp>>;
