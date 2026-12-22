import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import {
  CallToolRequestSchema,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
  type CallToolResult,
  type Tool,
} from '@modelcontextprotocol/sdk/types.js';
import { TwiggyError, type AuthContext, type Services } from '@twiggy/core';
import { CANCELLABLE_STATUSES, HIGH_VALUE_PAISE, cleanText, paiseToInr } from '@twiggy/domain';
import { SERVER_INSTRUCTIONS, TOOLS, type ToolName, type Tools } from '@twiggy/schemas';
import express, {
  Router,
  type ErrorRequestHandler,
  type RequestHandler,
  type Response,
} from 'express';
import { z } from 'zod';
import type { ServerConfig } from './config';
import { LIMITS, createAuth, errorBody, explain, parse, setErrorHeaders } from './http';

// The MCP server: a thin adapter over the same services as the REST API (docs/MCP_DESIGN.md).
// Every request stands alone, so it runs on any instance and survives a deployment.

type Handlers = {
  [N in ToolName]: (
    ctx: AuthContext,
    args: z.output<Tools[N]['input']>,
  ) => Promise<z.output<Tools[N]['output']>>;
};

const isTool = (name: string): name is ToolName => Object.hasOwn(TOOLS, name);

const jsonSchema = (schema: z.ZodType, io: 'input' | 'output') =>
  z.toJSONSchema(schema, { io, target: 'draft-7' }) as Tool['inputSchema'];

const TOOL_LIST: Tool[] = Object.entries(TOOLS).map(([name, tool]) => ({
  name,
  title: tool.title,
  description: tool.description,
  inputSchema: jsonSchema(tool.input, 'input'),
  outputSchema: jsonSchema(tool.output, 'output'),
  annotations: { title: tool.title, ...tool.annotations },
}));
const INPUT_FIELDS = new Map(TOOL_LIST.map((t) => [t.name, t.inputSchema.properties ?? {}]));

export function createMcp(services: Services, config: ServerConfig): Router {
  const { accounts, catalog, cart, checkout, orders } = services;
  const { limit, fromHeader } = createAuth(services, config);

  const handlers: Handlers = {
    search_restaurants: catalog.search,
    get_menu: (ctx, { restaurant_id, ...input }) => catalog.menu(ctx, restaurant_id, input),
    add_to_cart: cart.add,
    update_cart_item: (ctx, { dish_id, quantity }) => cart.setQuantity(ctx, dish_id, quantity),
    clear_cart: cart.clear,
    view_cart: cart.view,
    preview_order: checkout.preview,
    place_order: checkout.place,
    track_order: (ctx, { order_id }) => orders.get(ctx, order_id),
    cancel_order: (ctx, { order_id, reason }) => orders.cancel(ctx, order_id, reason),
    async get_profile(ctx) {
      const { profile, addresses } = await accounts.me(ctx);
      const { allergens, custom_allergen_terms, default_budget_inr: budget } = profile;
      const avoid = [...allergens, ...custom_allergen_terms];
      return {
        summary:
          `Diet: ${profile.diet}. Allergens: ${avoid.join(', ') || 'none'}. Usual budget: ` +
          `${budget === null ? 'none' : `₹${budget} for a whole order, fees included`}.`,
        ...profile,
        addresses: addresses.map(({ address_id, label, city, is_default }) => ({
          address_id,
          label,
          city,
          is_default,
        })),
        rules: {
          budgets_include: ['gst', 'delivery_fee', 'platform_fee'],
          second_confirmation_above_inr: paiseToInr(HIGH_VALUE_PAISE),
          confirmation_valid_seconds: config.core.confirmationTtlSeconds,
          cancellable_statuses: [...CANCELLABLE_STATUSES],
        },
      };
    },
    async list_orders(ctx, input) {
      const list = await orders.list(ctx, input);
      const lines = list.orders.map((o) => o.summary);
      return {
        summary: lines.join(' ') || 'No orders found.',
        ...list,
        usuals: await orders.usuals(ctx),
      };
    },
  };

  /** Runs one tool. Refusals are results, not protocol errors, so the assistant can react to them. */
  async function callTool(
    ctx: AuthContext,
    name: ToolName,
    raw: Record<string, unknown>,
    clientName: string | null,
    res: Response,
  ): Promise<CallToolResult> {
    const started = performance.now();
    let args: Record<string, unknown> = {};
    let outcome = 'ok';
    try {
      args = parse(TOOLS[name].input, tidy(raw, INPUT_FIELDS.get(name) ?? {}));
      const output = await handlers[name](ctx, args as never);
      return { content: asText(output), structuredContent: { ...output } };
    } catch (error) {
      const known = explain(error, res);
      outcome = known.code;
      return { content: asText({ error: errorBody(known) }), isError: true };
    } finally {
      const latencyMs = Math.round(performance.now() - started);
      await services.recordToolCall(ctx, { tool: name, args, outcome, latencyMs, clientName });
    }
  }

  const authenticate: RequestHandler = async (req, res, next) => {
    const ctx = await fromHeader(req);
    await limit(res, `mcp:${ctx.tokenId}`, LIMITS.mcp);
    res.locals.ctx = ctx;
    next();
  };

  const handle: RequestHandler = async (req, res) => {
    // Each message would escape the rate limit, and the current protocol has no batches.
    if (Array.isArray(req.body))
      throw new TwiggyError('VALIDATION_ERROR', 'Send one message per request, not a batch.');
    const ctx = res.locals.ctx as AuthContext;
    const clientName = cleanText(req.get('user-agent') ?? '').slice(0, 80) || null;

    // The low-level server, because refusals must keep our error codes and hints.
    const server = new Server(
      { name: 'twiggy', title: 'Twiggy Food Delivery', version: '1.0.0' },
      { capabilities: { tools: {} }, instructions: SERVER_INSTRUCTIONS },
    );
    server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: TOOL_LIST }));
    server.setRequestHandler(CallToolRequestSchema, ({ params }) => {
      if (!isTool(params.name))
        throw new McpError(ErrorCode.InvalidParams, `There is no tool called ${params.name}`);
      return callTool(ctx, params.name, params.arguments ?? {}, clientName, res);
    });
    const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
    await server.connect(transport);
    try {
      const version = req.get('mcp-protocol-version');
      const answer = await transport.handleRequest(
        new Request(`${config.publicUrl}/mcp`, {
          method: 'POST',
          headers: {
            // We always answer with JSON, so clients that forget these headers work too.
            accept: 'application/json, text/event-stream',
            'content-type': 'application/json',
            ...(version !== undefined && { 'mcp-protocol-version': version }),
          },
        }),
        { parsedBody: req.body ?? null },
      );
      res.status(answer.status);
      const type = answer.headers.get('content-type');
      if (type) res.type(type);
      res.send(await answer.text());
    } finally {
      await server.close();
    }
  };

  const mcp = Router();
  mcp.use(allowBrowsers);
  mcp.options('/', (_req, res) => void res.status(204).end());
  mcp.post('/', authenticate, express.json({ limit: '32kb', type: () => true }), handle);
  mcp.all('/', (_req, res) => {
    res.status(405).set('Allow', 'POST').json(rpcError(-32000, 'Use POST. There are no sessions.'));
  });
  mcp.use(rpcErrorHandler);
  return mcp;
}

/** Any website may call /mcp: only the bearer token counts, never a cookie. */
const allowBrowsers: RequestHandler = (_req, res, next) => {
  res.set({
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers':
      'Authorization, Content-Type, Accept, MCP-Protocol-Version, Mcp-Session-Id, Last-Event-ID',
    'Access-Control-Expose-Headers': 'WWW-Authenticate, Retry-After, X-Request-Id',
    'Access-Control-Max-Age': '86400',
  });
  next();
};

const rpcError = (code: number, message: string, data?: object) => ({
  jsonrpc: '2.0',
  id: null,
  error: { code, message, ...(data && { data }) },
});

/** Problems found before a tool runs: a bad token, too many requests or a body that isn't JSON. */
const rpcErrorHandler: ErrorRequestHandler = (error: unknown, _req, res, next) => {
  if (res.headersSent) return next(error);
  const known = explain(error, res);
  setErrorHeaders(known, res);
  const code = known.code === 'VALIDATION_ERROR' ? ErrorCode.InvalidRequest : -32000;
  const { message, ...data } = errorBody(known);
  res.status(known.status).json(rpcError(code, message, data));
};

const asText = (value: object): CallToolResult['content'] => [
  { type: 'text', text: JSON.stringify(value) },
];

const ALIASES: Record<string, string> = {
  q: 'query',
  allergens: 'exclude_allergens',
  allergies: 'exclude_allergens',
  avoid_allergens: 'exclude_allergens',
  budget: 'max_total_inr',
  budget_inr: 'max_total_inr',
  max_budget: 'max_total_inr',
  max_budget_inr: 'max_total_inr',
  max_total: 'max_total_inr',
  max_price: 'max_price_inr',
  max_eta: 'max_eta_minutes',
  qty: 'quantity',
};

/**
 * Forgives harmless slips by AI clients: camelCase, common names for our fields, null for "not set",
 * and numbers, lists or booleans sent as text. A field it can't place is refused, never dropped.
 */
function tidy(raw: Record<string, unknown>, fields: object): Record<string, unknown> {
  const types = fields as Record<string, { type?: string }>;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (value === null || value === '') continue;
    const snake = key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
    const alias = ALIASES[snake];
    const name = [key, snake, alias].find((k) => k !== undefined && Object.hasOwn(types, k));
    if (name === undefined) {
      const valid = Object.keys(types).join(', ') || 'none';
      throw new TwiggyError('VALIDATION_ERROR', `Unknown field ${key}. Valid fields: ${valid}.`, {
        issues: [{ path: key, message: 'Unknown field' }],
      });
    }
    // The same field under two names: let the client decide which one it meant.
    if (Object.hasOwn(out, name))
      throw new TwiggyError('VALIDATION_ERROR', `${key} repeats ${name}. Send only one.`, {
        issues: [{ path: key, message: `Use ${name}` }],
      });
    out[name] = typeof value === 'string' ? fromText(value, types[name]?.type) : value;
  }
  return out;
}

function fromText(text: string, type: string | undefined): unknown {
  if (type === 'array') {
    const items = text.replace(/^\s*\[|\]\s*$/g, '').split(',');
    return items.map((s) => s.trim().replace(/^["']|["']$/g, '')).filter((s) => s !== '');
  }
  if (type === 'number' || type === 'integer') {
    const number =
      /^\s*(?:₹|rs\.?|inr)?\s*(\d[\d,]*(?:\.\d+)?)\s*(?:₹|rs\.?|inr|rupees?|min(?:ute)?s?)?\s*$/i;
    const digits = number.exec(text)?.[1];
    return digits === undefined ? text : Number(digits.replaceAll(',', ''));
  }
  if (type === 'boolean' && /^(true|false)$/i.test(text)) return text.toLowerCase() === 'true';
  return text;
}
