import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { readDataset, seedCatalog } from '@twiggy/db';
import { createTestDatabase } from '@twiggy/db/testing';
import type { AddressInfo } from 'node:net';
import request, { type Agent, type Test } from 'supertest';
import { createApp } from '../src/app';
import { readConfig } from '../src/config';

export const ORIGIN = 'http://app.test';

/** The real app on a database of its own. */
export async function startApp() {
  const { db, drop } = await createTestDatabase();
  await seedCatalog(db, await readDataset());
  let time = Date.parse('2026-12-23T08:00:00Z');
  const config = { ...readConfig({}), trustForwardedFor: true };
  const app = createApp({ db, config, now: () => new Date(time) });
  const server = app.listen(0);
  const mcpUrl = `http://localhost:${(server.address() as AddressInfo).port}/mcp`;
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
  };
}
export type TestApp = Awaited<ReturnType<typeof startApp>>;
