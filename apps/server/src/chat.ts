import type { Genie } from '@twiggy/agent';
import { TwiggyError, type AuthContext, type Services } from '@twiggy/core';
import { chatInput, type ChatInput } from '@twiggy/schemas';
import { UI_MESSAGE_STREAM_HEADERS, type UIMessageChunk } from 'ai';
import { Router, type Response } from 'express';
import type { ServerConfig } from './config';
import { LIMITS, createAuth, parse, uuidParam } from './http';

const DAY = 24 * 60 * 60;

/** Genie's chat (docs/API_SPECIFICATION.md §4.7). Replies are an AI SDK UI message stream. */
export function createChat(
  services: Services,
  config: ServerConfig,
  genie: Genie,
  now: () => Date,
): Router {
  const chat = Router();
  const { accounts, conversations } = services;
  const { user, limit } = createAuth(services, config);
  const { limits, modelTurnsPerDay } = config.genie;
  const quota = services.llmQuota(limits);

  /** Past the daily cap Genie still answers, from templates. */
  async function mayUseModel(ctx: AuthContext): Promise<boolean> {
    try {
      const rule = { limit: modelTurnsPerDay, windowSeconds: DAY };
      await services.countRequest(`genie-day:${ctx.userId}`, rule);
      return true;
    } catch (error) {
      if (error instanceof TwiggyError && error.code === 'RATE_LIMITED') return false;
      throw error;
    }
  }

  async function answer(ctx: AuthContext, input: ChatInput, res: Response): Promise<void> {
    const { message } = input;
    const turn = await conversations.startTurn(ctx, input.conversation_id);
    let key: Awaited<ReturnType<typeof accounts.createAgentToken>> | undefined;
    // From here on the reply is a stream, so a failure is sent as a part of it.
    const send = openStream(res);
    try {
      send({ type: 'start', messageMetadata: { conversation_id: turn.conversationId } });
      const useReserve = await quota.mayUseReserve(ctx.userId);
      key = await accounts.createAgentToken(ctx);
      const { state, parts, calls } = await genie.runTurn({
        message,
        state: turn.state,
        now: now(),
        token: key.token,
        mayUseModel: useReserve || (await mayUseModel(ctx)),
        quota: { take: (model) => quota.take(model, useReserve), report: quota.report },
        send,
      });
      const text = 'text' in message ? message.text : null;
      await conversations.finishTurn(ctx, turn, {
        state,
        title: text?.slice(0, 80) ?? null,
        user: [text === null ? { type: 'data-action', data: message } : { type: 'text', text }],
        assistant: [...parts],
        usage: [...calls],
      });
      send({ type: 'finish' });
    } catch (error) {
      console.error('A chat turn failed:', error);
      await conversations.abandonTurn(ctx, turn);
      send({
        type: 'error',
        errorText: 'Something went wrong on our side. Your cart is safe, so please try again.',
      });
    } finally {
      await key?.revoke();
      res.end('data: [DONE]\n\n');
    }
  }

  chat.post(
    '/chat',
    user(async (ctx, req, res) => {
      const input = parse(chatInput, req.body);
      await limit(res, `chat:${ctx.userId}`, LIMITS.chat);
      await answer(ctx, input, res);
    }),
  );
  chat.get(
    '/conversations',
    user((ctx) => conversations.list(ctx)),
  );
  chat.get(
    '/conversations/:id',
    user((ctx, req) => conversations.get(ctx, uuidParam(req, 'conversation'))),
  );
  chat.delete(
    '/conversations/:id',
    user((ctx, req) => conversations.remove(ctx, uuidParam(req, 'conversation'))),
  );
  return chat;
}

/** Starts a server-sent event stream. Writing goes on quietly if the browser has left. */
function openStream(res: Response) {
  res.writeHead(200, UI_MESSAGE_STREAM_HEADERS);
  res.flushHeaders();
  return (chunk: UIMessageChunk): void => {
    if (!res.destroyed) res.write(`data: ${JSON.stringify(chunk)}\n\n`);
  };
}
