import type { CartOut, ChatOption } from '@twiggy/schemas';
import { describe, expect, it } from 'vitest';
import {
  applyChunk,
  chunksOf,
  currentCard,
  newTurn,
  turnsFrom,
  withoutList,
  type Chunk,
  type Turn,
} from '../src/lib/turns';

const reply = (...chunks: Chunk[]): Turn =>
  chunks.reduce(applyChunk, newTurn('t1', { text: 'hi' }));
const search = {
  type: 'tool-input-available',
  toolCallId: 'c1',
  toolName: 'search_restaurants',
  input: { query: 'dosa' },
  toolMetadata: { caller: 'llm' },
};

describe('a reply as it streams in', () => {
  it('shows a tool call while it runs, then with its result', () => {
    const running = reply(search);
    expect(running.steps).toEqual([
      { id: 'c1', tool: 'search_restaurants', input: { query: 'dosa' }, caller: 'llm' },
    ]);
    const output = { summary: '3 dishes', ms: 40 };
    const done = applyChunk(running, { type: 'tool-output-available', toolCallId: 'c1', output });
    expect(done.steps[0]?.output).toEqual(output);
  });

  it('joins text, and is done when the stream says so', () => {
    const turn = reply(
      { type: 'text-delta', delta: 'Hello ' },
      { type: 'text-delta', delta: 'there' },
      { type: 'finish' },
    );
    expect(turn).toMatchObject({ text: 'Hello there', status: 'done' });
  });

  it('keeps what it has when the reply fails', () => {
    const turn = reply(search, { type: 'error', errorText: 'It broke' });
    expect(turn).toMatchObject({ error: 'It broke', status: 'done', steps: [{ id: 'c1' }] });
  });

  it('skips pieces it does not know', () => {
    const turn = newTurn('t1', { text: 'hi' });
    expect(applyChunk(turn, { type: 'data-from-the-future', data: 1 })).toBe(turn);
  });
});

describe('chunksOf', () => {
  const stream = (...pieces: string[]) =>
    new ReadableStream<Uint8Array>({
      start(controller) {
        const encoder = new TextEncoder();
        for (const piece of pieces) controller.enqueue(encoder.encode(piece));
        controller.close();
      },
    });
  const read = async (...pieces: string[]) => {
    const chunks: Chunk[] = [];
    for await (const chunk of chunksOf(stream(...pieces))) chunks.push(chunk);
    return chunks;
  };

  it('reads events that arrive cut in two, and several at once', async () => {
    expect(
      await read('data: {"type":"st', 'art"}\n\ndata: {"type":"a"}\n\ndata: {"type":"b"}\n\n'),
    ).toEqual([{ type: 'start' }, { type: 'a' }, { type: 'b' }]);
  });

  it('ignores the closing marker and comments', async () => {
    expect(await read(': ping\n\n', 'data: {"type":"finish"}\n\n', 'data: [DONE]\n\n')).toEqual([
      { type: 'finish' },
    ]);
  });
});

describe('turnsFrom', () => {
  it('rebuilds what was said, tapped and answered', () => {
    const turns = turnsFrom([
      { id: '1', role: 'user', parts: [{ type: 'text', text: 'dosa' }] },
      {
        id: '2',
        role: 'assistant',
        parts: [
          {
            type: 'dynamic-tool',
            toolCallId: 'c1',
            toolName: 'view_cart',
            input: {},
            output: { ms: 5 },
          },
          { type: 'text', text: 'Here you go' },
        ],
      },
      {
        id: '3',
        role: 'user',
        parts: [{ type: 'data-action', data: { action: { type: 'reject' } } }],
      },
    ]);
    expect(turns).toMatchObject([
      {
        message: { text: 'dosa' },
        text: 'Here you go',
        steps: [{ output: { ms: 5 } }],
        live: false,
      },
      { message: { action: { type: 'reject' } }, text: '', status: 'done' },
    ]);
  });
});

describe('withoutList', () => {
  const options = [{ label: 'Dal' }] as ChatOption[];
  it('drops the list that the buttons already show', () => {
    expect(withoutList('Pick one:\n1. Dal, ₹200\n2) Idli, ₹90\nWhich?', options)).toBe(
      'Pick one:\nWhich?',
    );
  });
  it('leaves a reply without choices alone', () => {
    expect(withoutList('1. Dal', [])).toBe('1. Dal');
  });
});

describe('the order card that can still be confirmed', () => {
  const now = Date.parse('2026-12-23T08:00:00Z');
  const cart = { cart_id: 'cart', version: 3 } as CartOut;
  const preview = { expires_at: '2026-12-23T08:05:00Z' } as NonNullable<Turn['preview']>;
  const turn = (extra: Partial<Turn>): Turn => ({ ...newTurn('t', { text: '' }), ...extra });
  const shown = turn({ preview, cart });

  it('is the last one, for as long as its price is held', () => {
    expect(currentCard([shown], cart, now)).toBe(shown);
    expect(currentCard([shown, turn({})], cart, now)).toBe(shown);
    expect(currentCard([shown], cart, now + 5 * 60_000)).toBeNull();
  });
  it('is gone once the cart changed, wherever it was changed', () => {
    expect(currentCard([shown], { ...cart, version: 4 }, now)).toBeNull();
    expect(currentCard([shown], { ...cart, cart_id: 'other' }, now)).toBeNull();
  });
  it('is gone once it was ordered', () => {
    expect(currentCard([shown, turn({ order: {} as never })], cart, now)).toBeNull();
  });
});
