interface ErrorInfo {
  status: number;
  /** What an AI assistant should do next. */
  hint?: string;
}

/** Every error a client can see. REST and MCP use the same codes. */
export const ERRORS = {
  VALIDATION_ERROR: { status: 400, hint: 'Fix the fields listed in details.issues.' },
  UNAUTHENTICATED: {
    status: 401,
    hint: 'Send "Authorization: Bearer <token>". Get a test token from POST /api/eval/token.',
  },
  FORBIDDEN: { status: 403, hint: 'Profile, address and token changes need the Twiggy web app.' },
  NOT_FOUND: { status: 404 },
  ADDRESS_REQUIRED: { status: 422, hint: 'Ask the user to add an address in the Twiggy web app.' },
  OUT_OF_SERVICE_AREA: {
    status: 422,
    hint: 'Search again: results only include places that deliver here.',
  },
  RESTAURANT_CLOSED: { status: 422, hint: 'Pick an open restaurant.' },
  DISH_UNAVAILABLE: { status: 422, hint: 'Pick another dish.' },
  DIET_CONFLICT: { status: 422, hint: "Pick a dish that fits the user's diet." },
  ALLERGEN_CONFLICT: { status: 422, hint: 'Never retry this dish. Pick one without the allergen.' },
  CART_RESTAURANT_MISMATCH: {
    status: 409,
    hint: 'Ask the user first. If they agree to empty the cart, retry with replace_cart: true.',
  },
  QUANTITY_LIMIT: { status: 422, hint: 'Lower the quantity.' },
  CART_EMPTY: { status: 422, hint: 'Add a dish first.' },
  BUDGET_EXCEEDED: {
    status: 422,
    hint: 'Tell the user the real total, or try one of details.suggestions.',
  },
  ETA_EXCEEDED: {
    status: 422,
    hint: 'Tell the user the real delivery time, or try one of details.fastest_alternatives.',
  },
  ACK_REQUIRED: {
    status: 422,
    hint: 'Tell the user the total again. Only if they agree, retry with the missing acknowledgements.',
  },
  CONFIRMATION_INVALID: { status: 422, hint: 'Preview the order first to get a confirmation_id.' },
  CONFIRMATION_EXPIRED: {
    status: 410,
    hint: 'Preview again, show the new summary and ask the user to confirm it.',
  },
  CONFIRMATION_STALE: {
    status: 409,
    hint: 'Preview again, show the user what changed and ask them to confirm it.',
  },
  CONFIRMATION_USED: { status: 409, hint: 'The order in details.order_code was already placed.' },
  ORDER_NOT_CANCELLABLE: { status: 422 },
  RATE_LIMITED: { status: 429, hint: 'Wait details.retry_after_seconds, then retry.' },
  CONVERSATION_BUSY: { status: 409, hint: 'Wait for the reply to your last message.' },
  INTERNAL: { status: 500 },
} as const satisfies Record<string, ErrorInfo>;

export type ErrorCode = keyof typeof ERRORS;
