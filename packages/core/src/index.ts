// Commerce services. REST and MCP are thin adapters over these.
import { accountService } from './accounts';
import { recordToolCall, type ToolCall } from './audit';
import { cartService } from './cart';
import { catalogService } from './catalog';
import { changeService } from './changes';
import { checkoutService } from './checkout';
import type { AuthContext, Deps } from './context';
import { conversationService } from './conversations';
import { listGuardrailEvents } from './guardrails';
import { llmQuotaService, type LlmLimits } from './llm-quota';
import { orderService } from './orders';
import { countRequest, type RateLimit } from './rate-limit';

export { SESSION_DAYS } from './accounts';
export type { Position, Seen } from './changes';
export type { AuthContext, CoreConfig, Deps } from './context';
export { TwiggyError } from './errors';
export type { Turn, TurnResult } from './conversations';
export type { Headroom, LlmLimits } from './llm-quota';
export type { RateLimit, RateLimitState } from './rate-limit';

export function createServices(deps: Deps) {
  const cart = cartService(deps);
  return {
    accounts: accountService(deps),
    catalog: catalogService(deps),
    cart,
    changes: changeService(deps, cart),
    checkout: checkoutService(deps),
    orders: orderService(deps),
    conversations: conversationService(deps),
    llmQuota: (limits: LlmLimits) => llmQuotaService(deps, limits),
    guardrailEvents: (ctx: AuthContext, limit: number) => listGuardrailEvents(deps, ctx, limit),
    recordToolCall: (ctx: AuthContext, call: ToolCall) => recordToolCall(deps, ctx, call),
    countRequest: (key: string, limit: RateLimit) => countRequest(deps, key, limit),
  };
}
export type Services = ReturnType<typeof createServices>;
