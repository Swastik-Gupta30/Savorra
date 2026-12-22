import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { stricterDiet, type Diet } from '@twiggy/domain/lexicon';
import type { ErrorCode, ToolName, Tools } from '@twiggy/schemas';
import type { z } from 'zod';
import type { Ledger } from './state';
import type { Reply } from './stream';

export type Input<N extends ToolName> = z.input<Tools[N]['input']>;
export type Output<N extends ToolName> = z.output<Tools[N]['output']>;

/** A refusal is an answer Genie works with, not an exception. */
export interface Refusal {
  ok: false;
  code: ErrorCode;
  message: string;
  details: Record<string, unknown>;
}
export type Answer<N extends ToolName> = { ok: true; data: Output<N> } | Refusal;

/** Who chose to make the call. Shown in the trace. */
export type Caller = 'planner' | 'llm';

const lowest = (a: number | undefined, b: number | null) =>
  a === undefined ? (b ?? undefined) : b === null ? a : Math.min(a, b);

/**
 * Applies what the user said to a call, whoever makes it. The server already enforces the profile.
 * This adds the rules stated in the chat, so a language model can't forget or drop one.
 */
export function withLedger<N extends ToolName>(name: N, input: Input<N>, ledger: Ledger): Input<N> {
  const args: Record<string, unknown> = { ...input };
  if (['search_restaurants', 'get_menu', 'add_to_cart', 'preview_order'].includes(name)) {
    const avoid = new Set([...((args.exclude_allergens as string[]) ?? []), ...ledger.avoid]);
    if (avoid.size > 0) args.exclude_allergens = [...avoid];
    if (ledger.diet)
      args.diet = args.diet ? stricterDiet(args.diet as Diet, ledger.diet) : ledger.diet;
  }
  if (name === 'search_restaurants' || name === 'preview_order') {
    args.max_total_inr = lowest(args.max_total_inr as number | undefined, ledger.maxTotalInr);
    args.max_eta_minutes = lowest(args.max_eta_minutes as number | undefined, ledger.maxEtaMinutes);
  }
  return Object.fromEntries(
    Object.entries(args).filter(([, value]) => value !== undefined),
  ) as Input<N>;
}

/** What the trace shows of a result. The full one is far longer than anyone would read. */
function brief(data: object): Record<string, unknown> {
  const { summary, blocked_matches: blocked } = data as Partial<Output<'search_restaurants'>>;
  return {
    summary,
    ...(blocked?.length && { blocked: blocked.map(({ name, reason }) => ({ name, reason })) }),
  };
}

/** Genie's only way to the shop: the same MCP server every other assistant uses. */
export function connectTools(mcpUrl: string, token: string, reply: Reply) {
  const client = new Client({ name: 'genie', version: '1.0.0' });
  const requestInit = {
    headers: { Authorization: `Bearer ${token}`, 'User-Agent': 'Genie (Twiggy web app)' },
  };
  const transport = new StreamableHTTPClientTransport(new URL(mcpUrl), { requestInit });
  const connected = client.connect(transport as Transport);
  connected.catch(() => {}); // the first call reports it
  let count = 0;

  return {
    async call<N extends ToolName>(
      name: N,
      input: Input<N>,
      ledger: Ledger,
      caller: Caller = 'planner',
    ): Promise<Answer<N>> {
      const args = withLedger(name, input, ledger);
      const id = `call-${(count += 1)}`;
      // The trace is saved with the chat, and a confirmation id is a key to an order.
      const shown = 'confirmation_id' in args ? { ...args, confirmation_id: '(this order)' } : args;
      reply.toolCall(id, name, shown, caller);
      await connected;
      const started = performance.now();
      const result = await client.callTool({ name, arguments: args });
      const ms = Math.round(performance.now() - started);
      if (result.isError) {
        const [content] = result.content as { text: string }[];
        const { error } = JSON.parse(content?.text ?? '{}') as { error: Omit<Refusal, 'ok'> };
        const { code, message, details } = error;
        reply.toolResult(id, { refused: code, summary: message, ms });
        return { ok: false, code, message, details };
      }
      const data = result.structuredContent as Output<N>;
      reply.toolResult(id, { ...brief(data), ms });
      return { ok: true, data };
    },
    close: () => connected.then(() => client.close()).catch(() => {}),
  };
}
export type ToolBox = ReturnType<typeof connectTools>;
