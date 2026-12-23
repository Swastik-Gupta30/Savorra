import type { OrderOut } from '@twiggy/schemas';
import { useEffect, useState } from 'react';
import { Bill } from '../cart/bill';
import { ApiError, api, messageOf } from '../lib/api';
import { countdown, inr, plural } from '../lib/format';
import { useKitchen } from '../lib/kitchen';
import { Link, useTitle } from '../lib/router';
import { useNow } from '../lib/use-now';
import { cancelSeconds, headline, toneOf } from '../orders/progress';
import { Route } from '../orders/route';
import { Eta, Stages, useLiveOrder } from '../orders/tracker';
import { Button, Confirm, Problem } from '../ui/controls';
import { VegMark } from '../ui/food';
import { Tiffin } from '../ui/steel';

export function Track({ code }: { code: string }) {
  const { loadOrder } = useKitchen();
  const order = useLiveOrder(code);
  const [problem, setProblem] = useState<ApiError | null>(null);
  useTitle(order ? headline(order.status) : 'Your order');

  useEffect(() => {
    if (!order) loadOrder(code).catch((e: unknown) => e instanceof ApiError && setProblem(e));
  }, [code, order, loadOrder]);

  if (!order)
    return (
      <main className="page">
        {problem ? (
          <>
            <h1>{problem.status === 404 ? 'No such order' : 'Something went wrong'}</h1>
            <p className="lead">{problem.message}</p>
            <Link className="button button-plain" href="/orders">
              See all your orders
            </Link>
          </>
        ) : (
          <div className="page-loading" aria-busy="true" />
        )}
      </main>
    );

  return (
    <main className="track">
      <section className={`track-stage ${toneOf(order.status)}`}>
        <header>
          <div>
            <h1 key={order.status}>{headline(order.status)}</h1>
            <p className="lead">
              {order.restaurant.name} to {order.deliver_to.label}, {order.deliver_to.city}
            </p>
          </div>
          <Eta order={order} />
        </header>
        <Route order={order} />
        <Stages order={order} times />
        <div role="status" className="visually-hidden">
          {order.summary}
        </div>
        <Cancel order={order} />
      </section>

      <aside className="track-order" aria-label="What you ordered">
        <Tiffin tiers={order.items.map((item) => item.name)} />
        <div className="track-bill">
          <h2>{order.code}</h2>
          <ul className="order-items">
            {order.items.map((item) => (
              <li key={item.dish_id}>
                <VegMark type={item.veg_type} />
                <span className="order-item-name">
                  {item.quantity} × {item.name}
                </span>
                <span className="money">{inr(item.line_total_inr)}</span>
              </li>
            ))}
          </ul>
          <Bill bill={order.bill} />
        </div>
      </aside>
    </main>
  );
}

function Cancel({ order }: { order: OrderOut }) {
  const { putOrder } = useKitchen();
  const now = useNow(1_000, order.cancellable);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  if (order.refund)
    return (
      <p className="track-note">
        Your refund of {inr(order.refund.amount_inr)} is on its way. The kitchen hadn't started.
      </p>
    );
  if (!order.cancellable)
    return order.status === 'DELIVERED' ? null : (
      <p className="track-note">
        The kitchen has started, so this order can't be cancelled any more.
      </p>
    );

  const cancel = async () => {
    setBusy(true);
    try {
      putOrder(await api.post<OrderOut>(`/orders/${order.code}/cancel`));
    } catch (error) {
      setProblem(messageOf(error));
    } finally {
      setBusy(false);
      setAsking(false);
    }
  };
  const seconds = cancelSeconds(order, now);
  return (
    <div className="track-cancel">
      {problem && <Problem>{problem}</Problem>}
      <Button onClick={() => setAsking(true)}>Cancel order</Button>
      <p>
        {order.status === 'ACCEPTED'
          ? `Possible for another ${countdown(seconds)}, until the kitchen starts.`
          : 'Possible until the kitchen starts cooking.'}
      </p>
      <Confirm
        open={asking}
        title="Cancel this order?"
        yes="Cancel order"
        no="Keep it"
        busy={busy}
        onYes={() => void cancel()}
        onClose={() => setAsking(false)}
      >
        <p>
          {plural(order.items.length, 'dish', 'dishes')} from {order.restaurant.name}. You get{' '}
          {inr(order.bill.total_inr)} back.
        </p>
      </Confirm>
    </div>
  );
}
