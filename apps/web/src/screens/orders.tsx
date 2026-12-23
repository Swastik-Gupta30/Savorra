import type { OrderListOut, OrderOut, UsualOut } from '@twiggy/schemas';
import { useEffect, useState } from 'react';
import { api, messageOf } from '../lib/api';
import { clockTime, dayOf, inr, listed } from '../lib/format';
import { useGenie } from '../lib/genie';
import { toneAt } from '../lib/tones';
import { isFinished, useKitchen } from '../lib/kitchen';
import { Link, navigate, useTitle } from '../lib/router';
import { headline } from '../orders/progress';
import { Button, Problem } from '../ui/controls';
import { Katori } from '../ui/katori';
import { Tiffin } from '../ui/steel';

export function Orders() {
  useTitle('Your orders');
  const { orders: live } = useKitchen();
  const [pages, setPages] = useState<OrderListOut | null>(null);
  const [usuals, setUsuals] = useState<UsualOut[]>([]);
  const [problem, setProblem] = useState<string | null>(null);

  const load = async (cursor?: string) => {
    setProblem(null);
    try {
      const next = await api.get<OrderListOut>(
        `/orders?limit=20${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
      );
      setPages((now) => ({
        orders: [...(cursor ? (now?.orders ?? []) : []), ...next.orders],
        next_cursor: next.next_cursor,
      }));
    } catch (error) {
      setProblem(messageOf(error));
    }
  };
  useEffect(() => {
    void load();
    api.get<UsualOut[]>('/me/usuals').then(setUsuals, () => {}); // the list works without them
  }, []);

  const orders = pages?.orders.map((order) => live[order.code] ?? order) ?? [];
  const active = orders.filter((order) => !isFinished(order));
  const past = orders.filter(isFinished);
  const repeated = usuals.filter((usual) => usual.times_ordered > 1);

  return (
    <main className="page orders">
      <h1>Your orders</h1>
      {problem && <Problem onRetry={() => void load()}>{problem}</Problem>}
      {!pages && !problem && <div className="page-loading" aria-busy="true" />}
      {pages && orders.length === 0 && (
        <div className="nothing">
          <p className="lead">You haven't ordered anything yet. Tell Genie what you feel like.</p>
          <Link className="button button-primary" href="/">
            Find something to eat
          </Link>
        </div>
      )}

      {active.length > 0 && (
        <section>
          <h2>On its way</h2>
          <ul className="order-list">
            {active.map((order) => (
              <OrderRow key={order.code} order={order} />
            ))}
          </ul>
        </section>
      )}

      {repeated.length > 0 && (
        <section>
          <h2>Your usuals</h2>
          <ul className="usuals">
            {repeated.map((usual, index) => (
              <Usual key={usual.last_ordered_at} usual={usual} tone={toneAt(index)} />
            ))}
          </ul>
        </section>
      )}

      {past.length > 0 && (
        <section>
          <h2>Before</h2>
          <ul className="order-list">
            {past.map((order) => (
              <OrderRow key={order.code} order={order} />
            ))}
          </ul>
        </section>
      )}
      {pages?.next_cursor && (
        <Button onClick={() => void load(pages.next_cursor ?? undefined)}>Show older orders</Button>
      )}
    </main>
  );
}

function OrderRow({ order }: { order: OrderOut }) {
  return (
    <li>
      <Link href={`/orders/${order.code}`}>
        <Tiffin
          tiers={order.items.map(() => '')}
          lid={order.status === 'CANCELLED' ? 'open' : 'shut'}
        />
        <span className="order-row-what">
          {listed(order.items.map((i) => `${i.quantity} × ${i.name}`))}
          <small>{order.restaurant.name}</small>
        </span>
        <span className="order-row-when">
          {isFinished(order) && order.status === 'DELIVERED'
            ? `${dayOf(order.placed_at)}, ${clockTime(order.placed_at)}`
            : headline(order.status)}
        </span>
        <span className="money">{inr(order.bill.total_inr)}</span>
      </Link>
    </li>
  );
}

function Usual({ usual, tone }: { usual: UsualOut; tone: string }) {
  const { say, busy } = useGenie();
  const again = () => {
    say(
      `${usual.items.map((i) => `${i.quantity} ${i.name}`).join(' and ')} from ${usual.restaurant.name}`,
    );
    navigate('/');
  };
  const problem = !usual.still_safe
    ? 'No longer fits your diet or allergies'
    : !usual.orderable
      ? 'Closed or sold out right now'
      : null;
  return (
    <li className={`dish ${tone}`}>
      <Katori name={usual.items[0]?.name ?? ''} />
      <h3>{listed(usual.items.map((i) => i.name))}</h3>
      <p>
        {usual.restaurant.name}, ordered {usual.times_ordered} times
      </p>
      {problem ? (
        <p className="usual-problem">{problem}</p>
      ) : (
        <Button onClick={again} disabled={busy}>
          Order it again
        </Button>
      )}
    </li>
  );
}
