import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { QuotaStore } from '../src/index';
import { createVoice } from '../src/index';

const recording = { data: new Uint8Array([1, 2, 3]), type: 'audio/webm;codecs=opus' };
type Segment = [text: string, noSpeech?: number];
const said = (...segments: Segment[]) =>
  Response.json(
    { segments: segments.map(([text, no_speech_prob = 0.01]) => ({ text, no_speech_prob })) },
    { headers: { 'x-ratelimit-remaining-requests': '61' } },
  );

/** Groq, giving these answers in turn. */
function setup(answers: (Response | Error)[], mayTake = true) {
  const forms: Record<string, unknown>[] = [];
  const send = vi.fn(async (_url: unknown, init?: RequestInit) => {
    forms.push(Object.fromEntries(init?.body as FormData));
    const answer = answers.shift();
    if (!answer || answer instanceof Error) throw answer ?? new Error('Called once too often');
    return answer;
  });
  const quota = {
    take: vi.fn<QuotaStore['take']>(async () => mayTake),
    report: vi.fn<QuotaStore['report']>(async () => {}),
  };
  const voice = createVoice(
    { groqApiKey: 'gsk_secret', model: 'whisper-large-v3' },
    send as typeof fetch,
  );
  return { forms, send, quota, hear: () => voice.hear(recording, quota) };
}

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  logged = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe('voice', () => {
  it('writes down what was said, and counts it against the quota', async () => {
    const { forms, quota, hear } = setup([said([' Masala dosa,'], [' do plate. '])]);
    expect(await hear()).toEqual({ text: 'Masala dosa, do plate.' });
    expect(forms).toHaveLength(1);
    expect(forms[0]).toMatchObject({ model: 'whisper-large-v3', temperature: '0' });
    expect(forms[0]).not.toHaveProperty('language');
    expect((forms[0]?.file as File).name).toBe('recording.webm');
    expect(quota.report).toHaveBeenCalledWith('whisper-large-v3', { requestsLeft: 61 });
  });

  it.each([
    ['words made up for silence', said([' Thank you for watching!', 0.97])],
    ['nothing at all', said()],
    ['its own hint', said([' Paneer butter masala, garlic naan, gulab jamun, biryani.'])],
  ])('hears silence in %s', async (_what, answer) => {
    expect(await setup([answer]).hear()).toEqual({ problem: 'silence' });
  });
  it('keeps the words around a pause', async () => {
    const { hear } = setup([said([' Paneer butter masala.'], [' Thank you.', 0.9], [' Jaldi.'])]);
    expect(await hear()).toEqual({ text: 'Paneer butter masala. Jaldi.' });
  });

  it('asks again for Hindi when it comes back in Arabic script', async () => {
    const { forms, hear } = setup([said(['مونگ پھلی سے الرجی ہے']), said(['मूंगफली से एलर्जी है'])]);
    expect(await hear()).toEqual({ text: 'मूंगफली से एलर्जी है' });
    expect(forms[1]).toMatchObject({ language: 'hi' });
  });
  it('gives up on a script Genie cannot read', async () => {
    const { hear } = setup([said(['مجھے کھانا چاہیے']), said(['مجھے کھانا چاہیے'])]);
    expect(await hear()).toEqual({ problem: 'unclear' });
  });

  it('never calls Groq without quota or a key', async () => {
    const { send, hear } = setup([], false);
    expect(await hear()).toEqual({ problem: 'unavailable' });
    expect(send).not.toHaveBeenCalled();
    const off = createVoice({ groqApiKey: null, model: 'whisper-large-v3' }, send as typeof fetch);
    const quota = { take: async () => true, report: async () => {} };
    expect(await off.hear(recording, quota)).toEqual({ problem: 'unavailable' });
  });

  it('waits as long as Groq asks when the quota is used up', async () => {
    const full = new Response('{}', { status: 429, headers: { 'retry-after': '864' } });
    const { quota, hear } = setup([full]);
    expect(await hear()).toEqual({ problem: 'unavailable' });
    expect(quota.report).toHaveBeenCalledWith('whisper-large-v3', { retryAfterSeconds: 864 });
  });
  it('never throws, and logs neither the key nor the words', async () => {
    for (const answer of [new Error('socket closed'), new Response('oops', { status: 500 })])
      expect(await setup([answer]).hear()).toEqual({ problem: 'unavailable' });
    expect(await setup([new Response('not json')]).hear()).toEqual({ problem: 'unavailable' });
    expect(logged.mock.calls.flat().join(' ')).not.toMatch(/gsk_secret|dosa/);
  });
});
