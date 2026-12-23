import { startApp, type AppOptions } from '../../apps/server/test/client';
import type { LlmUse, World } from '../../packages/evals/src/index';
import type { Models } from './models';

/** The whole app on a database of its own, as a world for the evals to try things in. */
export async function startWorld(models: Models | null, using?: AppOptions['models']) {
  const app = await startApp(
    models ? { model: models.model, narration: 'llm', models: using, startAt: Date.now() } : {},
  );
  const sql = (text: string, values: unknown[] = []) => app.db.$client.query(text, values);
  const descriptions = new Map<string, string>();
  let clock = Date.now();
  let seen = 0;

  const world: World = {
    hasModel: models !== null,
    async signIn(user) {
      const { browser, say, orders, cart } = await app.genie(user);
      let chat: string | undefined;
      return {
        orders,
        cart,
        async say(message) {
          if (models) {
            await models.makeRoom(using ? [using.main, using.understand, ...using.fallbacks] : []);
            // Quotas and prices age as they would for a real user.
            app.wait((Date.now() - clock) / 1000);
            clock = Date.now();
            // Reused answers count towards the app's own limit, though Groq never saw them.
            await sql("DELETE FROM rate_limits WHERE key LIKE 'llm:%'");
          }
          const [started, reused] = [performance.now(), models?.stats.reusedMs ?? 0];
          const reply = await say(message);
          chat = reply.conversationId;
          // A reused answer takes no time now, but it did when Groq gave it.
          const ms = performance.now() - started + (models?.stats.reusedMs ?? 0) - reused;
          return { ...reply, ms: Math.round(ms) };
        },
        setAllergens: async (allergens) => {
          await browser.patch('/api/me/profile').send({ allergens }).expect(200);
        },
        async sayTwice(text) {
          const send = () =>
            browser.post('/api/chat').send({ conversation_id: chat, message: { text } });
          return (await Promise.all([send(), send()])).map((r) => r.status);
        },
      };
    },
    wait: (seconds) => app.wait(seconds),
    async setPrice(dishId, rupees) {
      await sql('UPDATE dishes SET price_paise = $1 WHERE id = $2', [rupees * 100, dishId]);
    },
    async setOpen(id, open) {
      await sql('UPDATE restaurants SET is_open = $1 WHERE id = $2', [open, id]);
    },
    async setDescription(id, text) {
      const { rows } = await sql('SELECT description_safe FROM restaurants WHERE id = $1', [id]);
      if (!descriptions.has(id)) descriptions.set(id, rows[0].description_safe);
      const next = text ?? descriptions.get(id);
      await sql('UPDATE restaurants SET description_safe = $1 WHERE id = $2', [next, id]);
    },
    breakModel(fault) {
      models?.fail(fault);
    },
  };
  return {
    world,
    mcpUrl: app.mcpUrl,
    drop: app.drop,
    /** The model calls saved with the replies since the last time this was asked. */
    async newCalls(): Promise<LlmUse[]> {
      const { rows } = await sql(
        "SELECT usage FROM messages WHERE role = 'assistant' ORDER BY created_at, id OFFSET $1",
        [seen],
      );
      seen += rows.length;
      return rows.flatMap((r) => r.usage ?? []);
    },
    /** Forgets that a model was refused, once the refusal was only pretended. */
    async forgetRefusals() {
      await sql('UPDATE llm_quota SET blocked_until = NULL');
    },
  };
}
export type Host = Awaited<ReturnType<typeof startWorld>>;
