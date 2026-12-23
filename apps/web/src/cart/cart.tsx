import type { CartOut } from '@twiggy/schemas';
import { useState } from 'react';
import { messageOf } from '../lib/api';
import { inr, listed, plural, readable } from '../lib/format';
import { useGenie } from '../lib/genie';
import { isFinished, useKitchen } from '../lib/kitchen';
import { Link } from '../lib/router';
import { useAccount } from '../lib/session';
import type { Turn } from '../lib/turns';
import { headline } from '../orders/progress';
import { Button, Problem, Stepper } from '../ui/controls';
import { Spice, VegMark } from '../ui/food';
import { Tiffin } from '../ui/steel';
import { Bill } from './bill';

/** The cart as it is on the server. Genie, this panel and other assistants all change the same one. */
export function Cart({ card, onLeave }: { card: Turn | null; onLeave?: () => void }) {
  const { cart, setQuantity, clear } = useKitchen();
  const { say, busy } = useGenie();
  const [changing, setChanging] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  if (!cart) return <div className="cart cart-loading" aria-busy="true" />;
  if (cart.items.length === 0 || !cart.restaurant) return <EmptyCart />;

  const change = async (what: string, action: () => Promise<void>) => {
    setChanging(what);
    setProblem(null);
    try {
      await action();
    } catch (error) {
      setProblem(messageOf(error));
    } finally {
      setChanging(null);
    }
  };
  const review = () => {
    onLeave?.();
    if (card)
      document
        .getElementById('order-card')
        ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    else say('show my cart');
  };
  const total = cart.estimated_bill?.total_inr;
  const kitchen = cart.restaurant.cross_contact_warnings.map(({ allergen }) => readable(allergen));

  return (
    <div className="cart">
      <header className="cart-head">
        <h2>{cart.restaurant.name}</h2>
        <p>
          {cart.restaurant.cuisine}, about {cart.eta_minutes} min to you
        </p>
      </header>

      {/* A tier for each dish. The lid comes down once the order is ready for a yes. */}
      <div className={`cart-lid ${card ? 'is-down' : ''}`} aria-hidden="true" />
      <ul className="cart-lines">
        {cart.items.map((item) => (
          <li key={item.dish_id} aria-busy={changing === item.dish_id}>
            <div className="cart-line-about">
              <p>
                <VegMark type={item.veg_type} />
                {item.name}
              </p>
              <Spice level={item.spice_level} />
              {item.note && <small>{item.note}</small>}
            </div>
            <span className="money">{inr(item.line_total_inr)}</span>
            <Stepper
              name={item.name}
              quantity={item.quantity}
              max={cart.limits.max_quantity_per_line}
              busy={changing !== null || busy}
              onChange={(quantity) =>
                void change(item.dish_id, () => setQuantity(item.dish_id, quantity))
              }
            />
          </li>
        ))}
      </ul>

      {problem && <Problem>{problem}</Problem>}
      {[
        // The budget line below already says when the total is above it.
        ...cart.warnings.filter((w) => w.code !== 'OVER_DEFAULT_BUDGET').map((w) => w.message),
        ...(kitchen.length > 0 ? [`This kitchen also cooks with ${listed(kitchen)}.`] : []),
      ].map((message) => (
        <p key={message} className="cart-note">
          {message}
        </p>
      ))}

      <div className="cart-foot">
        {cart.estimated_bill && <Bill bill={cart.estimated_bill} />}
        <BudgetLine cart={cart} />
        <div className="cart-go">
          <Button look="primary" className="button-big" onClick={review} disabled={busy}>
            {card ? 'Go to the order card' : `Review order${total ? `, ${inr(total)}` : ''}`}
          </Button>
        </div>
        <Button
          look="quiet"
          disabled={busy || changing !== null}
          onClick={() => void change('all', clear)}
        >
          Empty the cart
        </Button>
      </div>
    </div>
  );
}

/** How this total sits against what the user usually spends. */
function BudgetLine({ cart }: { cart: CartOut }) {
  const budget = useAccount().profile.default_budget_inr;
  const total = cart.estimated_bill?.total_inr;
  if (budget === null || total === undefined) return null;
  const left = budget - total;
  return (
    <div className={`budget ${left < 0 ? 'is-over' : ''}`}>
      <div className="budget-bar" aria-hidden="true">
        <i style={{ transform: `scaleX(${Math.min(total / budget, 1)})` }} />
      </div>
      <p>
        {left < 0
          ? `${inr(-left)} over your usual ${inr(budget)}`
          : `${inr(left)} left of your usual ${inr(budget)}`}
      </p>
    </div>
  );
}

function EmptyCart() {
  const coming = Object.values(useKitchen().orders).filter((order) => !isFinished(order));
  if (coming.length > 0)
    return (
      <div className="cart cart-coming">
        <h2>Already on its way</h2>
        <ul>
          {coming.map((order) => (
            <li key={order.code}>
              <Link href={`/orders/${order.code}`}>
                <Tiffin tiers={order.items.map((i) => i.name)} />
                <strong>{listed(order.items.map((i) => `${i.quantity} × ${i.name}`))}</strong>
                <span>
                  {headline(order.status)}, {order.eta_minutes_remaining} min to go
                </span>
              </Link>
            </li>
          ))}
        </ul>
        <p>Your cart is empty, so you can start another order.</p>
      </div>
    );
  return (
    <div className="cart cart-empty">
      <Tiffin tiers={['khaali']} lid="open" />
      <h2>Nothing here yet</h2>
      <p>
        Whatever you and Genie pick shows up here, with the full price. You can change it at any
        time.
      </p>
    </div>
  );
}

export const cartSummary = (cart: CartOut | null): string | null => {
  const units = cart?.items.reduce((sum, item) => sum + item.quantity, 0) ?? 0;
  return units === 0 ? null : plural(units, 'item');
};
