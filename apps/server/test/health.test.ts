import request from 'supertest';
import { expect, it } from 'vitest';
import { createApp } from '../src/app';

it('GET /healthz reports the process is alive', async () => {
  const res = await request(createApp()).get('/healthz');
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ status: 'ok' });
});
