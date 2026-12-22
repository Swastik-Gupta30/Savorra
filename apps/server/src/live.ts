import type { AuthContext, Position, Seen, Services } from '@twiggy/core';
import type { LiveEvent } from '@twiggy/schemas';
import type { Request, Response } from 'express';
import { setTimeout as wait } from 'node:timers/promises';
import type { ServerConfig } from './config';

const HEARTBEAT_MS = 15_000;

/**
 * Server-sent events with everything that changes for one user. The stream ends itself before the
 * hosting limit, and the browser connects again, saying which event it saw last.
 */
export async function streamChanges(
  { changes }: Services,
  { pollMs, maxMs }: ServerConfig['live'],
  ctx: AuthContext,
  req: Request,
  res: Response,
): Promise<void> {
  const left = new AbortController();
  res.on('close', () => left.abort());
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    'X-Accel-Buffering': 'no',
  });
  res.write('retry: 1000\n\n');

  const seen = readId(req.get('last-event-id'));
  let position: Position | null = null;
  const started = Date.now();
  let lastSent = started;
  try {
    while (!left.signal.aborted && Date.now() - started < maxMs) {
      const found: { events: LiveEvent[]; position: Position } = await changes.since(
        ctx,
        position,
        seen,
      );
      position = found.position;
      for (const event of found.events) res.write(format(event, found.position));
      if (found.events.length > 0) lastSent = Date.now();
      else if (Date.now() - lastSent >= HEARTBEAT_MS) {
        res.write(': still here\n\n');
        lastSent = Date.now();
      }
      await wait(pollMs, undefined, { signal: left.signal });
    }
  } catch (error) {
    // Once the headers are out there is no other way to report a failure. The browser reconnects.
    if (!left.signal.aborted) console.error('The live stream stopped:', error);
  }
  res.end();
}

/** The id says how far the listener has got. The browser sends the last one when it reconnects. */
const format = ({ event, data }: LiveEvent, { orderEvent, guardrailEvent }: Position): string =>
  `id: ${orderEvent}-${guardrailEvent}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

function readId(id: string | undefined): Seen | null {
  const [, order, guardrail] = /^(\d{1,9})-(\d{1,9})$/.exec(id ?? '') ?? [];
  return order && guardrail
    ? { orderEvent: Number(order), guardrailEvent: Number(guardrail) }
    : null;
}
