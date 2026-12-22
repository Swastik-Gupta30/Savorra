// Commerce services. REST and MCP are thin adapters over these.
import { accountService } from './accounts';
import { recordToolCall, type ToolCall } from './audit';
import { cartService } from './cart';
import { catalogService } from './catalog';
import { checkoutService } from './checkout';
import type { AuthContext, Deps } from './context';
import { listGuardrailEvents } from './guardrails';
import { orderService } from './orders';
import { countRequest, type RateLimit } from './rate-limit';

export { SESSION_DAYS } from './accounts';
export type { AuthContext, CoreConfig, Deps } from './context';
export { TwiggyError } from './errors';
export type { RateLimit, RateLimitState } from './rate-limit';

export function createServices(deps: Deps) {
  return {
    accounts: accountService(deps),
    catalog: catalogService(deps),
    cart: cartService(deps),
    checkout: checkoutService(deps),
    orders: orderService(deps),
    guardrailEvents: (ctx: AuthContext, limit: number) => listGuardrailEvents(deps, ctx, limit),
    recordToolCall: (ctx: AuthContext, call: ToolCall) => recordToolCall(deps, ctx, call),
    countRequest: (key: string, limit: RateLimit) => countRequest(deps, key, limit),
  };
}
export type Services = ReturnType<typeof createServices>;
