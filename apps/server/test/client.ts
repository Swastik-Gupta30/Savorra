import { readDataset, seedCatalog } from '@twiggy/db';
import { createTestDatabase } from '@twiggy/db/testing';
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
    drop,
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
