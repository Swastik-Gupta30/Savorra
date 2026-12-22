import { ERRORS, type ErrorCode } from '@twiggy/schemas';

/** A refusal the client can act on. Anything else that is thrown is a bug and becomes INTERNAL. */
export class TwiggyError extends Error {
  readonly status: number;
  readonly hint: string | undefined;

  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'TwiggyError';
    const info: { status: number; hint?: string } = ERRORS[code];
    this.status = info.status;
    this.hint = info.hint;
  }
}
