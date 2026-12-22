import type {
  CartOut,
  ChatData,
  ChatMessage,
  ChatOption,
  OrderOut,
  ToolName,
} from '@twiggy/schemas';

/** One tool call in the timeline. */
export interface Step {
  id: string;
  tool: ToolName;
  input: Record<string, unknown>;
  /** Genie's own code chose it, or the language model did. */
  caller: 'planner' | 'llm';
  /** Missing while it runs. */
  output?: {
    summary?: string;
    refused?: string;
    blocked?: { name: string; reason: string }[];
    ms: number;
  };
}

/** What the user said, and everything Genie did about it. */
export interface Turn {
  id: string;
  message: ChatMessage;
  steps: Step[];
  text: string;
  policy?: ChatData['policy'];
  cart?: CartOut;
  preview?: ChatData['preview'];
  options: ChatOption[];
  order?: OrderOut;
  /** Answered from templates, because the language model had no quota left. */
  fast: boolean;
  error?: string;
  status: 'working' | 'done';
  /** False for turns that were loaded from an earlier visit. */
  live: boolean;
}

export const newTurn = (id: string, message: ChatMessage, live = true): Turn => ({
  id,
  message,
  steps: [],
  text: '',
  options: [],
  fast: false,
  status: 'working',
  live,
});

/** One piece of the reply stream, or one saved part of an old reply. */
export type Chunk = { type: string } & Record<string, unknown>;

/** Adds one piece of a reply to its turn. Unknown pieces are skipped: the server may be newer. */
export function applyChunk(turn: Turn, chunk: Chunk): Turn {
  switch (chunk.type) {
    case 'tool-input-available':
      return { ...turn, steps: [...turn.steps, toStep(chunk)] };
    case 'tool-output-available':
      return {
        ...turn,
        steps: turn.steps.map((step) =>
          step.id === chunk.toolCallId ? { ...step, output: chunk.output as Step['output'] } : step,
        ) as Step[],
      };
    case 'dynamic-tool': {
      const step = toStep(chunk);
      if (chunk.output) step.output = chunk.output as NonNullable<Step['output']>;
      return { ...turn, steps: [...turn.steps, step] };
    }
    case 'text-delta':
      return { ...turn, text: turn.text + String(chunk.delta) };
    case 'text':
      return { ...turn, text: turn.text + String(chunk.text) };
    case 'data-policy':
      return { ...turn, policy: chunk.data as ChatData['policy'] };
    case 'data-cart':
      return { ...turn, cart: chunk.data as CartOut };
    case 'data-preview':
      return { ...turn, preview: chunk.data as ChatData['preview'] };
    case 'data-options':
      return { ...turn, options: (chunk.data as ChatData['options']).options };
    case 'data-order':
      return { ...turn, order: chunk.data as OrderOut };
    case 'data-quota':
      return { ...turn, fast: true };
    case 'error':
      return { ...turn, error: String(chunk.errorText), status: 'done' };
    case 'finish':
      return { ...turn, status: 'done' };
    default:
      return turn;
  }
}

const toStep = (chunk: Chunk): Step => ({
  id: String(chunk.toolCallId),
  tool: chunk.toolName as ToolName,
  input: chunk.input as Record<string, unknown>,
  caller: (chunk.toolMetadata as { caller?: Step['caller'] } | undefined)?.caller ?? 'planner',
});

export interface SavedMessage {
  id: string;
  role: 'user' | 'assistant';
  parts: Chunk[];
}

/** Rebuilds the turns of an earlier conversation from its saved messages. */
export function turnsFrom(messages: readonly SavedMessage[]): Turn[] {
  const turns: Turn[] = [];
  for (const { id, role, parts } of messages) {
    if (role === 'user') {
      const [part] = parts;
      const message = (
        part?.type === 'data-action' ? part.data : { text: String(part?.text ?? '') }
      ) as ChatMessage;
      turns.push({ ...newTurn(id, message, false), status: 'done' });
      continue;
    }
    const turn = turns.pop();
    if (turn) turns.push(parts.reduce(applyChunk, turn));
  }
  return turns;
}

/** Splits a server-sent event stream into its JSON chunks. */
export async function* chunksOf(body: ReadableStream<Uint8Array>): AsyncGenerator<Chunk> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buffer += decoder.decode(value, { stream: true });
    const events = buffer.split('\n\n');
    buffer = events.pop() ?? '';
    for (const event of events)
      if (event.startsWith('data: {')) yield JSON.parse(event.slice(6)) as Chunk;
  }
}

/**
 * The reply without the numbered list and the heading above it. The choices are shown as buttons,
 * so reading them twice would only be noise.
 */
export function withoutList(text: string, options: readonly ChatOption[]): string {
  if (options.length === 0) return text;
  return text
    .split('\n')
    .filter((line) => !/^\s*\d+[.)]\s/.test(line))
    .join('\n')
    .replace(/\s*(?:Other picks|Aur options):\s*/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

/** The order card the user can still say yes to, if there is one. */
export function currentCard(
  turns: readonly Turn[],
  cart: CartOut | null,
  now: number,
): Turn | null {
  const last = turns.findLast((turn) => turn.preview ?? turn.order);
  if (!last?.preview || last.order) return null;
  if (Date.parse(last.preview.expires_at) <= now) return null;
  const known = last.cart;
  if (known && cart && (known.cart_id !== cart.cart_id || known.version !== cart.version))
    return null;
  return last;
}
