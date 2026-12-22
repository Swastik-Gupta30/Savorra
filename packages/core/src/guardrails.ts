import { guardrailEvents } from '@twiggy/db';
import type { ErrorCode } from '@twiggy/schemas';
import { desc, eq } from 'drizzle-orm';
import type { AuthContext, Deps } from './context';
import { TwiggyError } from './errors';

/** Refusals worth showing in the user's safety log. */
const KINDS: Partial<Record<ErrorCode, string>> = {
  ALLERGEN_CONFLICT: 'ALLERGEN_BLOCK',
  DIET_CONFLICT: 'DIET_BLOCK',
  RESTAURANT_CLOSED: 'CLOSED_BLOCK',
  BUDGET_EXCEEDED: 'BUDGET_BLOCK',
  ETA_EXCEEDED: 'ETA_BLOCK',
  ACK_REQUIRED: 'ACK_REQUIRED',
  CONFIRMATION_INVALID: 'CONFIRMATION_REJECTED',
  CONFIRMATION_EXPIRED: 'CONFIRMATION_REJECTED',
  CONFIRMATION_STALE: 'CONFIRMATION_REJECTED',
  CONFIRMATION_USED: 'CONFIRMATION_REJECTED',
};

/** Runs an action and records any safety refusal, after its transaction has rolled back. */
export async function guarded<T>(
  { db, now }: Deps,
  ctx: AuthContext,
  subject: string | null,
  action: () => Promise<T>,
): Promise<T> {
  try {
    return await action();
  } catch (error) {
    const kind = error instanceof TwiggyError ? KINDS[error.code] : undefined;
    if (kind)
      await db.insert(guardrailEvents).values({
        userId: ctx.userId,
        kind,
        subject,
        details: { code: (error as TwiggyError).code, message: (error as TwiggyError).message },
        at: now(),
      });
    throw error;
  }
}

export async function listGuardrailEvents({ db }: Deps, ctx: AuthContext, limit: number) {
  const rows = await db
    .select()
    .from(guardrailEvents)
    .where(eq(guardrailEvents.userId, ctx.userId))
    .orderBy(desc(guardrailEvents.id))
    .limit(limit);
  return rows.map(({ kind, subject, details, at }) => ({
    kind,
    subject,
    details,
    at: at.toISOString(),
  }));
}
