import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp } from './client';

// Speech to text for the web app. Groq is played by a function, so nothing here uses the network.
let app: Awaited<ReturnType<typeof startApp>>;
let heard = 'Masala dosa, 400 ke andar, moongfali se allergy hai.';
let calls = 0;
beforeAll(async () => {
  app = await startApp({
    whisper: async () => {
      calls += 1;
      return Response.json({ segments: [{ text: heard, no_speech_prob: 0.01 }] });
    },
  });
});
afterAll(() => app?.drop());

const URL = '/api/voice/transcribe';
type User = Awaited<ReturnType<typeof app.genie>>;
const record = ({ browser }: User, type = 'audio/webm;codecs=opus', bytes = 2000) =>
  browser.post(URL).set('Content-Type', type).send(Buffer.alloc(bytes, 7));

describe('POST /api/voice/transcribe', () => {
  it('writes down what was said, and does nothing else with it', async () => {
    const user = await app.genie({ allergens: [] });
    const { body } = await record(user).expect(200);
    expect(body).toEqual({ text: heard, note: null });
    expect((await user.browser.get('/api/conversations').expect(200)).body.conversations).toEqual(
      [],
    );

    // Once the user sends it, it is a message like any other.
    const { preview } = await user.say(body.text);
    expect(preview?.items[0]?.name).toContain('Masala Dosa');
    expect(preview?.bill.total_inr).toBeLessThanOrEqual(400);
  });

  it('cannot place an order by hearing a yes', async () => {
    const user = await app.genie({ diet: 'veg' });
    await user.say('masala dosa');
    heard = 'Haan, kar do.';
    expect((await record(user).expect(200)).body.text).toBe(heard);
    expect(await user.orders()).toEqual([]);
  });

  it('refuses strangers, other clients and other websites before reading anything', async () => {
    const before = calls;
    const user = await app.genie();
    await record(user).set('Cookie', 'twg_session=wrong').expect(401);
    await record(user)
      .set('Cookie', '')
      .set('Authorization', `Bearer ${await app.token()}`)
      .expect(403);
    await record(user).set('Origin', 'https://evil.example').expect(403);
    expect(calls).toBe(before);
  });

  it('refuses what is not a short recording', async () => {
    const before = calls;
    const user = await app.genie();
    await record(user, 'application/json').expect(400);
    await record(user, 'audio/x-unknown').expect(400);
    await record(user, 'audio/webm', 0).expect(400);
    const { body } = await record(user, 'audio/webm', 1024 * 1024 + 1).expect(400);
    expect(body.error.message).toBe('The request is too large.');
    expect(calls).toBe(before);
  });

  it('limits each user by the minute and by the day', async () => {
    const user = await app.genie();
    const before = calls;
    for (let minute = 0; minute < 4; minute += 1) {
      for (let i = 0; i < 6; i += 1) await record(user).expect(200);
      await record(user).expect(429);
      app.wait(61);
    }
    expect(calls - before).toBe(20);
    const { body } = await record(user).expect(200);
    expect(body).toEqual({ text: '', note: expect.stringContaining("today's voice messages") });
    expect((await user.say('masala dosa')).preview).toBeDefined(); // typing still works
  });

  it('says to type instead when there is no speech recognition', async () => {
    const plain = await startApp();
    try {
      const { body } = await record(await plain.genie()).expect(200);
      expect(body).toEqual({ text: '', note: expect.stringContaining('Type your message') });
    } finally {
      await plain.drop();
    }
  });
});
