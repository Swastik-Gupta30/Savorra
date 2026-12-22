import type { ChatData } from '@twiggy/schemas';
import type { UIMessage, UIMessageChunk } from 'ai';
import type { Caller } from './tools';

export type GenieMessage = UIMessage<{ conversation_id: string }, ChatData>;
export type GeniePart = GenieMessage['parts'][number];

/**
 * Sends the reply to the browser as it happens, and keeps the same parts to save with the chat.
 * Saving doesn't depend on the browser still listening.
 */
export function createReply(send: (chunk: UIMessageChunk) => void) {
  const parts: GeniePart[] = [];
  const calls = new Map<string, Extract<GeniePart, { type: 'dynamic-tool' }>>();
  let texts = 0;

  return {
    parts: parts as readonly GeniePart[],
    toolCall(id: string, toolName: string, input: object, caller: Caller): void {
      const shared = { toolCallId: id, toolName, input, toolMetadata: { caller } };
      const part = { type: 'dynamic-tool', state: 'input-available', ...shared } as const;
      calls.set(id, part);
      parts.push(part);
      send({ type: 'tool-input-available', dynamic: true, ...shared });
    },
    toolResult(id: string, output: object): void {
      const part = calls.get(id);
      if (part) Object.assign(part, { state: 'output-available', output });
      send({ type: 'tool-output-available', toolCallId: id, output, dynamic: true });
    },
    text(text: string): void {
      const id = `text-${(texts += 1)}`;
      parts.push({ type: 'text', text });
      send({ type: 'text-start', id });
      // In small pieces, so the browser can show it as it comes.
      for (const delta of text.match(/(?:\S+\s*){1,4}/g) ?? [])
        send({ type: 'text-delta', id, delta });
      send({ type: 'text-end', id });
    },
    data<K extends keyof ChatData>(kind: K, data: ChatData[K]): void {
      const part = { type: `data-${kind}`, data } as unknown as GeniePart;
      parts.push(part);
      send(part as UIMessageChunk);
    },
  };
}
export type Reply = ReturnType<typeof createReply>;
