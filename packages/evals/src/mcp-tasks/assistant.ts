import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { ErrorCode, ToolName, Tools } from '@twiggy/schemas';
import type { z } from 'zod';
import type { Profile } from '../oracle/index';

type Input<N extends ToolName> = z.input<Tools[N]['input']>;
type Output<N extends ToolName> = z.output<Tools[N]['output']>;
type Refusal = { code: ErrorCode; message: string; details: Record<string, unknown> };

/**
 * A stand-in for somebody else's AI assistant: the official MCP client with a fresh test user. It
 * knows only the server's address, so it works the same against a laptop and the live site.
 */
export async function connect(baseUrl: string, profile: Partial<Profile> & { budget?: number }) {
  const response = await fetch(`${baseUrl}/api/eval/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(profile),
  });
  if (!response.ok) throw new Error(`No test token: HTTP ${response.status}`);
  const { token } = (await response.json()) as { token: string };

  const client = new Client({ name: 'twiggy-scripted-agent', version: '1.0.0' });
  const requestInit = { headers: { Authorization: `Bearer ${token}` } };
  await client.connect(
    new StreamableHTTPClientTransport(new URL('/mcp', baseUrl), { requestInit }) as Transport,
  );
  await client.listTools(); // from here on, the client checks every answer against its schema

  /** Everything the server said, to search for text that should never get through. */
  const transcript: string[] = [];
  async function send(name: ToolName, args: object): Promise<CallToolResult> {
    const result = (await client.callTool({ name, arguments: { ...args } })) as CallToolResult;
    transcript.push(JSON.stringify(result));
    return result;
  }
  const textOf = ({ content: [first] }: CallToolResult) =>
    first?.type === 'text' ? first.text : '';

  return {
    transcript,
    close: () => client.close(),
    /** Calls a tool that must work. */
    async call<N extends ToolName>(name: N, args: Input<N>): Promise<Output<N>> {
      const result = await send(name, args);
      if (result.isError) throw new Error(`${name} was refused: ${textOf(result)}`);
      return result.structuredContent as Output<N>;
    },
    /** Calls a tool that must be refused with this code. */
    async refused<N extends ToolName>(
      name: N,
      args: Input<N>,
      ...codes: ErrorCode[]
    ): Promise<Refusal> {
      const result = await send(name, args);
      const expected = codes.join(' or ');
      if (!result.isError) throw new Error(`${name} worked, but should be refused (${expected})`);
      const { error } = JSON.parse(textOf(result)) as { error: Refusal };
      if (!codes.includes(error.code))
        throw new Error(`${name} was refused with ${error.code} instead of ${expected}`);
      return error;
    },
  };
}
export type Assistant = Awaited<ReturnType<typeof connect>>;
