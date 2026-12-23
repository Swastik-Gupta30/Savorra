import type { PreviewOut } from '@twiggy/schemas';
import { useGenie } from '../lib/genie';
import { capital, countdown, inr, listed, readable } from '../lib/format';
import type { Turn } from '../lib/turns';
import { useNow } from '../lib/use-now';
import { Bill } from '../cart/bill';
import { Button } from '../ui/controls';
import { VegMark } from '../ui/food';
import { Icon } from '../ui/icons';
import { Katori } from '../ui/katori';
import { Tiffin } from '../ui/steel';

const DIETS = {
  eggetarian: 'Eggetarian',
  veg: 'Vegetarian',
  jain: 'Jain',
};
type Check = PreviewOut['checks'][number];

/** "₹120.60 ≤ ₹300.00 (fees included)" is about a budget of ₹300. */
const budgetIn = (detail: string): string =>
  inr(Number(detail.replaceAll(',', '').match(/₹([\d.]+)(?!.*₹)/)?.[1] ?? 0));

/** The server's checks, in the words of someone about to pay. */
function explain(
  { check, status, detail }: Check,
  { eta_minutes, second_yes }: PreviewOut & { second_yes?: boolean },
): string | null {
  switch (check) {
    case 'diet':
      return detail === 'nonveg'
        ? 'You eat everything'
        : `${DIETS[detail as keyof typeof DIETS] ?? capital(detail)}: every dish fits`;
    case 'allergens':
      return detail === 'none set'
        ? 'No allergies on your profile'
        : `No ${listed(detail.replace('excluded: ', '').split(', '), 'or')} listed in any dish`;
    case 'restaurant_open':
      return 'Open now';
    case 'serviceable':
      return `Delivers to you, ${Number.parseFloat(detail).toFixed(1)} km`;
    case 'budget':
      if (status === 'not_requested') return null;
      return `${status === 'pass' ? 'Within' : 'Above'} your ${budgetIn(detail)} budget, fees included`;
    case 'eta':
      return status === 'not_requested'
        ? null
        : `Here in ${eta_minutes} min, inside your time limit`;
    case 'high_value':
      if (status === 'pass') return null;
      return `Above ₹2,000, so ${second_yes ? 'this is your second yes' : 'Genie will ask you twice'}`;
  }
}

/** The order as it would be placed. Nothing is ordered until the button on it is pressed. */
export function OrderCard({
  turn,
  isCurrent,
  canRenew,
}: {
  turn: Turn;
  isCurrent: boolean;
  /** Its time ran out or the cart changed, and there is still something to order. */
  canRenew: boolean;
}) {
  const { act, say, busy } = useGenie();
  const { preview } = turn;
  const now = useNow(1_000, isCurrent);
  if (!preview) return null;

  const { bill, items, restaurant, eta_breakdown: eta } = preview;
  const secondsLeft = Math.max(0, (Date.parse(preview.expires_at) - now) / 1000);
  const warnings = restaurant.cross_contact_warnings.map(({ allergen }) => readable(allergen));
  const total = inr(bill.total_inr);
  const checks = preview.checks.flatMap((check) => {
    const words = explain(check, preview);
    return words ? [{ check: check.check, ok: check.status === 'pass', words }] : [];
  });
  const passed = checks.filter(({ ok }) => ok);
  // What still needs a decision sits next to the button, never further up.
  const worries = [
    ...checks.filter(({ ok }) => !ok).map(({ words }) => words),
    ...(warnings.length > 0 ? [`This kitchen also cooks with ${listed(warnings)}`] : []),
  ];

  if (!isCurrent || secondsLeft === 0) {
    const state = !canRenew
      ? 'Not ordered.'
      : secondsLeft === 0
        ? 'Its price was held for five minutes.'
        : 'Your cart has changed since.';
    return (
      <div className="order-past">
        <Tiffin tiers={items.map(() => '')} lid="open" />
        <p>
          <strong>{items.map((i) => `${i.quantity} × ${i.name}`).join(', ')}</strong>
          <span>
            {restaurant.name}, {total}. {state}
          </span>
        </p>
        {canRenew && (
          <Button disabled={busy} onClick={() => say('show my cart')}>
            See it as it is now
          </Button>
        )}
      </div>
    );
  }

  return (
    <article
      className="order-card"
      aria-label={`Your order from ${restaurant.name}`}
      id="order-card"
    >
      <div className="order-paper">
        <div className="order-scene tone-leaf">
          <Katori name={items[0]?.name ?? ''} />
          <Tiffin tiers={items.map((item) => item.name)} lid="open" />
        </div>
        <div className="order-words">
          <header className="order-head">
            <div>
              <h3>{restaurant.name}</h3>
              <p>
                to {preview.deliver_to.label}, {preview.deliver_to.city}
              </p>
            </div>
            <div className="order-eta">
              <strong>{preview.eta_minutes} min</strong>
              <span>
                {eta.prep_minutes} cooking, {eta.handover_minutes + eta.ride_minutes} on the way
              </span>
            </div>
          </header>

          <ul className="order-items">
            {items.map((item) => (
              <li key={item.dish_id}>
                <VegMark type={item.veg_type} />
                <span className="order-item-name">
                  {item.quantity} × {item.name}
                  {item.allergens.length > 0 && (
                    <small>Contains {listed(item.allergens.map(readable))}</small>
                  )}
                </span>
                <span className="money">{inr(item.line_total_inr)}</span>
              </li>
            ))}
          </ul>

          <Bill bill={bill} />

          <section className="order-checks" aria-label="Safety checks">
            <h4>Checked before asking you</h4>
            <ul>
              {passed.map(({ check, words }) => (
                <li key={check}>
                  <Icon name="check" size={16} />
                  {words}
                </li>
              ))}
            </ul>
          </section>

          <footer className="order-actions">
            {worries.length > 0 && (
              <ul className="needs-you">
                {worries.map((words) => (
                  <li key={words}>
                    <Icon name="warning" size={16} />
                    {words}
                  </li>
                ))}
              </ul>
            )}
            <Button
              look="primary"
              className="button-big"
              disabled={busy}
              onClick={() =>
                act(preview.second_yes ? 'confirm_high_value' : 'confirm', preview.confirmation_id)
              }
            >
              {preview.second_yes ? `Yes, place it for ${total}` : `Confirm order, ${total}`}
            </Button>
            <Button
              look="quiet"
              disabled={busy}
              onClick={() => act('reject', preview.confirmation_id)}
            >
              Not this one
            </Button>
            <p>
              Price held for <time>{countdown(secondsLeft)}</time>
            </p>
          </footer>
        </div>
      </div>
    </article>
  );
}
