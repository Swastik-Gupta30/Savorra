import type { ChatMessage } from '@twiggy/schemas';
import { useEffect, useRef } from 'react';
import { serverNow } from '../lib/api';
import { useGenie } from '../lib/genie';
import { useKitchen } from '../lib/kitchen';
import { currentCard, withoutList, type Turn } from '../lib/turns';
import { OrderTracker } from '../orders/tracker';
import { Problem } from '../ui/controls';
import { Options } from './options';
import { OrderCard } from './order-card';
import { RichText } from './rich-text';
import { Timeline } from './timeline';

const saidBy = (message: ChatMessage): string => {
  if ('text' in message) return message.text;
  const { type } = message.action;
  if (type === 'reject') return 'Not this one';
  return type === 'confirm' ? 'Confirm order' : 'Yes, place it';
};

export function Conversation() {
  const { turns, busy, say, retry } = useGenie();
  const { cart } = useKitchen();
  const last = turns.at(-1);
  const current = currentCard(turns, cart, serverNow());
  const lastCard = turns.findLast((turn) => turn.preview ?? turn.order);
  const hasItems = (cart?.items.length ?? 0) > 0;
  const end = useRef<HTMLDivElement>(null);
  const asked = useRef<HTMLElement>(null);

  // A new message goes to the top, with room below for the answer to grow without moving it.
  useEffect(() => {
    if (last?.live) asked.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    else end.current?.scrollIntoView({ block: 'end' });
  }, [last?.id, last?.live, last?.order?.code]);

  // Once the answer is complete, the order and its button are what matters.
  const settled = last?.live && last.status === 'done' && last === current;
  useEffect(() => {
    if (settled)
      document
        .getElementById('order-card')
        ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [settled]);

  return (
    <div className="conversation">
      {turns.map((turn) => {
        const isLast = turn === last;
        return (
          <article key={turn.id} className="turn" ref={isLast ? asked : undefined}>
            <h2 className="asked">{saidBy(turn.message)}</h2>
            <div
              className="answer"
              aria-live={isLast ? 'polite' : 'off'}
              aria-busy={turn.status === 'working'}
            >
              <Timeline turn={turn} isLast={isLast} />
              <Reply turn={turn} />
              {turn.preview && !turn.order && (
                <OrderCard
                  turn={turn}
                  isCurrent={turn === current}
                  canRenew={turn === lastCard && hasItems}
                />
              )}
              {turn.order && <OrderTracker order={turn.order} fresh={turn.live} />}
              {turn.options.length > 0 && (
                <Options
                  options={turn.options}
                  heading={turn.preview ? 'Or one of these' : null}
                  active={isLast && !busy}
                  onPick={say}
                />
              )}
              {turn.error && <Problem {...(isLast && { onRetry: retry })}>{turn.error}</Problem>}
            </div>
          </article>
        );
      })}
      <div ref={end} />
    </div>
  );
}

function Reply({ turn }: { turn: Turn }) {
  const text = withoutList(turn.text, turn.options);
  if (text === '') return null;
  return (
    <div className="reply">
      <RichText text={text} live={turn.live} />
      {turn.fast && (
        <p className="reply-note">
          Genie is in quick mode right now: shorter answers, with the same checks on every order.
        </p>
      )}
    </div>
  );
}
