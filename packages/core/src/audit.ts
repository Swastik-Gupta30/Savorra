import { toolCalls } from '@twiggy/db';
import type { AuthContext, Deps } from './context';
import { sha256 } from './secrets';

export interface ToolCall {
  tool: string;
  args: Record<string, unknown>;
  /** "ok" or an error code. */
  outcome: string;
  latencyMs: number;
  /** What the client calls itself. Untrusted. */
  clientName: string | null;
}

/** Records a tool call. A failure here must never fail the call itself. */
export async function recordToolCall(
  { db, now }: Deps,
  ctx: AuthContext,
  call: ToolCall,
): Promise<void> {
  try {
    await db.insert(toolCalls).values({
      ...call,
      args: redact(call.args),
      userId: ctx.userId,
      tokenId: ctx.tokenId,
      clientKind: ctx.kind,
      interface: 'mcp',
      at: now(),
    });
  } catch (error) {
    console.error('Could not record a tool call:', (error as Error).cause ?? error);
  }
}

/** Keeps what is needed to follow a session, but nothing that could place an order or is personal. */
function redact(args: Record<string, unknown>): Record<string, unknown> {
  const out = { ...args };
  if (typeof out.confirmation_id === 'string')
    out.confirmation_id = `sha256:${sha256(out.confirmation_id).toString('hex').slice(0, 8)}`;
  for (const key of ['note', 'reason']) if (key in out) out[key] = '(text)';
  return out;
}
