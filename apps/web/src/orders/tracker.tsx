import type { OrderOut } from '@twiggy/schemas';
import { useEffect } from 'react';
import { clockTime, inr } from '../lib/format';
import { isFinished, useKitchen } from '../lib/kitchen';
import { Link } from '../lib/router';
import { useNow } from '../lib/use-now';
import { Tiffin } from '../ui/steel';
import { headline, STAGES, stageIndex, stageProgress, toneOf } from './progress';
import { Route } from './route';

const EVERY_MS = 4_000;

/** The order as it is now. The stream reports each new stage; asking again keeps the minutes right. */
export function useLiveOrder(code: string, known?: OrderOut): OrderOut | undefined {
  const { orders, loadOrder } = useKitchen();
  const order = orders[code] ?? known;
  const active = order !== undefined && !isFinished(order);
  useEffect(() => {
    if (!active) return;
    const load = () => {
      if (!document.hidden) loadOrder(code).catch(() => {});
    };
    load();
    const timer = setInterval(load, EVERY_MS);
    return () => clearInterval(timer);
  }, [code, active, loadOrder]);
  return order;
}

/** The order in the chat: the lid shuts when it was just placed, then it moves along. */
export function OrderTracker({ order: known, fresh }: { order: OrderOut; fresh: boolean }) {
  const order = useLiveOrder(known.code, known) ?? known;
  return (
    <article className={`tracker ${toneOf(order.status)}`}>
      <header>
        <Tiffin tiers={order.items.map((i) => i.name)} closing={fresh} />
        <div>
          <h3>{headline(order.status)}</h3>
          <p>
            {order.items.map((i) => `${i.quantity} × ${i.name}`).join(', ')} from{' '}
            {order.restaurant.name}
          </p>
        </div>
        <Eta order={order} />
      </header>
      <Route order={order} />
      <Stages order={order} />
      <footer>
        <span className="plate">
          {order.code}
          <small>{inr(order.bill.total_inr)}</small>
        </span>
        <Link className="button button-plain" href={`/orders/${order.code}`}>
          Follow this order
        </Link>
      </footer>
    </article>
  );
}

export function Eta({ order }: { order: OrderOut }) {
  if (order.status === 'CANCELLED') return null;
  if (order.status === 'DELIVERED')
    return (
      <p className="eta">
        <strong>{clockTime(order.timeline.at(-1)?.at ?? order.placed_at)}</strong>
        <span>at your door</span>
      </p>
    );
  return (
    <p className="eta">
      <strong key={order.eta_minutes_remaining}>{order.eta_minutes_remaining} min</strong>
      <span>to go</span>
    </p>
  );
}

/** A bar for each stage: full for what is done, and filling up for what is happening. */
export function Stages({ order, times = false }: { order: OrderOut; times?: boolean }) {
  const now = useNow(500, !isFinished(order));
  const at = stageIndex(order.status);
  const cancelled = order.status === 'CANCELLED';
  const shown = cancelled
    ? STAGES.filter((stage) => order.timeline.some((t) => t.status === stage.status))
    : STAGES;
  const progress = stageProgress(order, now);
  return (
    <ol className={`stages ${times ? 'stages-times' : ''}`}>
      {shown.map((stage, index) => {
        const reached = order.timeline.find((t) => t.status === stage.status);
        const isNow = index === at && !isFinished(order);
        const state = isNow ? 'is-now' : reached ? 'is-done' : '';
        return (
          <li key={stage.status} className={state} aria-current={isNow ? 'step' : undefined}>
            <i
              style={{ transform: `scale(var(--along, ${isNow ? progress : reached ? 1 : 0}), 1)` }}
            />
            <span>{stage.name}</span>
            {times && reached && <time dateTime={reached.at}>{clockTime(reached.at)}</time>}
          </li>
        );
      })}
      {cancelled && (
        <li className="is-cancelled">
          <i />
          <span>Cancelled</span>
          {times && <time>{clockTime(order.timeline.at(-1)?.at ?? order.placed_at)}</time>}
        </li>
      )}
    </ol>
  );
}
