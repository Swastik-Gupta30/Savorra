import { conversations, messages } from '@twiggy/db';
import type { ConversationOut } from '@twiggy/schemas';
import { and, asc, desc, eq, isNull, lt, or, sql } from 'drizzle-orm';
import type { AuthContext, Deps } from './context';
import { TwiggyError } from './errors';

/** Longer than any turn can take. After this, a turn that died no longer blocks the chat. */
const TURN_SECONDS = 90;
const LISTED = 30;

export interface Turn {
  conversationId: string;
  /** What the last turn saved, or {} in a new conversation. */
  state: unknown;
  version: number;
}

export interface TurnResult {
  state: object;
  title: string | null;
  /** The user's message and the reply, as AI SDK message parts. */
  user: object[];
  assistant: object[];
  /** One entry per language model call. */
  usage: object[];
}

/** Genie belongs to the web app: other clients bring their own model and use /mcp. */
function requireBrowser(ctx: AuthContext): void {
  if (ctx.kind !== 'session')
    throw new TwiggyError('FORBIDDEN', 'Genie is only available in the Twiggy web app.');
}

export function conversationService(deps: Deps) {
  const { db, now } = deps;
  const mine = (ctx: AuthContext, id: string) =>
    and(eq(conversations.id, id), eq(conversations.userId, ctx.userId));
  const notFound = () => new TwiggyError('NOT_FOUND', 'You have no such conversation.');

  return {
    /** Claims a conversation for one turn, or starts a new one. Two turns can never overlap. */
    async startTurn(ctx: AuthContext, id: string | undefined): Promise<Turn> {
      requireBrowser(ctx);
      const at = now();
      const busyUntil = new Date(at.getTime() + TURN_SECONDS * 1000);
      const claimed = {
        id: conversations.id,
        state: conversations.state,
        version: conversations.stateVersion,
      };
      const [row] =
        id === undefined
          ? await db
              .insert(conversations)
              .values({ userId: ctx.userId, busyUntil, createdAt: at, updatedAt: at })
              .returning(claimed)
          : await db
              .update(conversations)
              .set({ busyUntil, stateVersion: sql`${conversations.stateVersion} + 1` })
              .where(
                and(
                  mine(ctx, id),
                  or(isNull(conversations.busyUntil), lt(conversations.busyUntil, at)),
                ),
              )
              .returning(claimed);
      if (row) return { conversationId: row.id, state: row.state, version: row.version };
      if (id !== undefined && (await db.$count(conversations, mine(ctx, id))) > 0)
        throw new TwiggyError('CONVERSATION_BUSY', 'Genie is still answering your last message.');
      throw notFound();
    },

    /** Saves a turn and lets the next one start. */
    async finishTurn(ctx: AuthContext, turn: Turn, result: TurnResult): Promise<void> {
      const at = now();
      await db.transaction(async (tx) => {
        const [saved] = await tx
          .update(conversations)
          .set({
            state: result.state,
            title: sql`coalesce(${conversations.title}, ${result.title})`,
            busyUntil: null,
            updatedAt: at,
          })
          .where(and(mine(ctx, turn.conversationId), eq(conversations.stateVersion, turn.version)))
          .returning({ id: conversations.id });
        if (!saved) throw new TwiggyError('CONVERSATION_BUSY', 'A newer message took over.');
        const { conversationId } = turn;
        await tx.insert(messages).values([
          { conversationId, role: 'user', parts: result.user, createdAt: at },
          {
            conversationId,
            role: 'assistant',
            parts: result.assistant,
            usage: result.usage,
            createdAt: new Date(at.getTime() + 1), // sorts after the question
          },
        ]);
      });
    },

    /** Lets the next turn start after this one failed. */
    async abandonTurn(ctx: AuthContext, turn: Turn): Promise<void> {
      await db
        .update(conversations)
        .set({ busyUntil: null })
        .where(and(mine(ctx, turn.conversationId), eq(conversations.stateVersion, turn.version)));
    },

    async list(ctx: AuthContext): Promise<{ conversations: ConversationOut[] }> {
      requireBrowser(ctx);
      const rows = await db
        .select()
        .from(conversations)
        .where(eq(conversations.userId, ctx.userId))
        .orderBy(desc(conversations.updatedAt))
        .limit(LISTED);
      return { conversations: rows.map(summary) };
    },

    /** A conversation as AI SDK messages, oldest first. */
    async get(ctx: AuthContext, id: string) {
      requireBrowser(ctx);
      const [row] = await db.select().from(conversations).where(mine(ctx, id));
      if (!row) throw notFound();
      const saved = await db
        .select()
        .from(messages)
        .where(eq(messages.conversationId, id))
        .orderBy(asc(messages.createdAt));
      return {
        ...summary(row),
        messages: saved.map((m) => ({
          id: m.id,
          role: m.role,
          parts: m.parts,
          created_at: m.createdAt.toISOString(),
        })),
      };
    },

    async remove(ctx: AuthContext, id: string): Promise<void> {
      requireBrowser(ctx);
      const gone = await db
        .delete(conversations)
        .where(mine(ctx, id))
        .returning({ id: conversations.id });
      if (gone.length === 0) throw notFound();
    },
  };
}

const summary = (row: typeof conversations.$inferSelect): ConversationOut => ({
  conversation_id: row.id,
  title: row.title,
  updated_at: row.updatedAt.toISOString(),
});
