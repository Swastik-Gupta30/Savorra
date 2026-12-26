import {
  MEAL_COURSES,
  mealAt,
  type CartOut,
  type ConversationOut,
  type SearchOut,
} from '@twiggy/schemas';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Cart, cartSummary } from '../cart/cart';
import { Composer } from '../chat/composer';
import { Conversation } from '../chat/conversation';
import { ReadAloud } from '../chat/read-aloud';
import { ApiError, api, messageOf, serverNow } from '../lib/api';
import { dayOf, inr } from '../lib/format';
import { useGenie } from '../lib/genie';
import { isFinished, useKitchen } from '../lib/kitchen';
import { OPENINGS } from '../lib/meals';
import { Link, useTitle } from '../lib/router';
import { useAccount } from '../lib/session';
import { toneAt } from '../lib/tones';
import { currentCard } from '../lib/turns';
import { useNow } from '../lib/use-now';
import { headline, toneOf } from '../orders/progress';
import { Button, Confirm, Dialog, Problem } from '../ui/controls';
import { VegMark } from '../ui/food';
import { Icon } from '../ui/icons';
import { Katori } from '../ui/katori';

/** The main screen: talking to Genie on one side, what is being ordered on the other. */
export function Table() {
  const { turns, startOver, loading } = useGenie();
  const { cart, orders } = useKitchen();
  const [showCart, setShowCart] = useState(false);
  const [showChats, setShowChats] = useState(false);
  const card = currentCard(turns, cart, useNow(5_000, turns.length > 0));
  const summary = cartSummary(cart);
  const started = turns.length > 0;
  // On its way, whoever ordered it, and not already on screen as the latest reply
  const coming = Object.values(orders).findLast(
    (order) => !isFinished(order) && order.code !== turns.at(-1)?.order?.code,
  );
  useTitle('');

  return (
    <div className="table">
      <main className="table-chat">
        <div className="table-bar">
          <button type="button" onClick={() => setShowChats(true)}>
            <Icon name="chats" size={18} /> Earlier chats
          </button>
          {started && (
            <button type="button" onClick={startOver}>
              <Icon name="plus" size={18} /> New chat
            </button>
          )}
          <ReadAloud />
        </div>
        <div className="table-scroll">
          {loading ? (
            <div className="page-loading" aria-busy="true" />
          ) : started ? (
            <Conversation />
          ) : (
            <Opening />
          )}
        </div>
        <div className="table-dock">
          {summary && cart && !card && (
            <button type="button" className="cart-bar" onClick={() => setShowCart(true)}>
              <CartBar cart={cart} summary={summary} />
            </button>
          )}
          {!summary && coming && (
            <Link href={`/orders/${coming.code}`} className={`order-bar ${toneOf(coming.status)}`}>
              <span className="cart-bar-what">
                {headline(coming.status)}
                <small>{coming.restaurant.name}</small>
              </span>
              <strong>{coming.eta_minutes_remaining} min</strong>
            </Link>
          )}
          <Composer
            placeholder={started ? 'Change something, or ask' : 'Paneer under ₹300, no nuts'}
          />
        </div>
      </main>

      <aside className="table-cart tone-leaf" aria-label="Your cart">
        <Cart card={card} />
      </aside>
      <Dialog
        open={showCart}
        onClose={() => setShowCart(false)}
        label="Your cart"
        className="cart-sheet tone-leaf"
      >
        <button
          type="button"
          className="sheet-close"
          onClick={() => setShowCart(false)}
          aria-label="Close the cart"
        >
          <Icon name="down" />
        </button>
        <Cart card={card} onLeave={() => setShowCart(false)} />
      </Dialog>
      <EarlierChats open={showChats} onClose={() => setShowChats(false)} />
    </div>
  );
}

function CartBar({ cart, summary }: { cart: CartOut; summary: string }) {
  return (
    <>
      <span className="cart-bar-what">
        {summary}
        <small>{cart.restaurant?.name}</small>
      </span>
      <strong key={cart.version} className="money">
        {inr(cart.estimated_bill?.total_inr ?? 0)}
      </strong>
      <Icon name="down" />
    </>
  );
}

type Found = SearchOut['results'][number]['matching_dishes'][number] & { place: string };

/** One of each dish, all open and safe for this user. */
function pickFor(results: SearchOut['results'], count: number): Found[] {
  const seen = new Set<string>();
  return results
    .flatMap((place) => place.matching_dishes.map((dish) => ({ ...dish, place: place.name })))
    .filter((dish) => !seen.has(dish.base_name) && seen.add(dish.base_name))
    .slice(0, count);
}

/** An empty chat: what is good and open near you, and a few ways to begin. */
function Opening() {
  const { user, addresses } = useAccount();
  const { say, busy } = useGenie();
  const [found, setFound] = useState<SearchOut['results'] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const home = addresses.find((address) => address.is_default);
  const [meal] = useState(() => mealAt(new Date(serverNow())));
  const opening = OPENINGS[meal];

  const load = () => {
    setProblem(null);
    const best = '/restaurants?sort=rating&limit=10';
    // What suits the hour comes first, and other dishes fill up a short list.
    Promise.all([
      api.get<SearchOut>(`${best}&course=${MEAL_COURSES[meal].join(',')}`),
      api.get<SearchOut>(best),
    ]).then(
      (lists) => setFound(lists.flatMap((list) => list.results)),
      (error: unknown) => setProblem(messageOf(error)),
    );
  };
  useEffect(load, [home?.address_id, meal]);
  const dishes = useMemo(() => pickFor(found ?? [], 5), [found]);

  return (
    <div className="opening">
      <h1>
        {opening.title}, {user.display_name.split(' ')[0]}?
      </h1>
      <ul className="opening-asks">
        {opening.asks.map((ask) => (
          <li key={ask}>
            <button type="button" disabled={busy} onClick={() => say(ask)}>
              {ask}
            </button>
          </li>
        ))}
      </ul>

      <section className="nearby">
        <h2>
          {opening.dishes} near {home?.label ?? 'you'}
          <small>
            Open now. Everything here fits your diet and allergies. Prices include GST, delivery and
            fees.
          </small>
        </h2>
        {problem && <Problem onRetry={load}>{problem}</Problem>}
        {!found && !problem && <div className="page-loading" aria-busy="true" />}
        <ul className="nearby-dishes">
          {dishes.map((dish, index) => (
            <NearbyDish key={dish.dish_id} dish={dish} tone={toneAt(index)} />
          ))}
        </ul>
        {found && dishes.length === 0 && (
          <p>No open restaurant nearby has something that fits your profile right now.</p>
        )}
      </section>
    </div>
  );
}

function NearbyDish({ dish, tone }: { dish: Found; tone: string }) {
  const { add } = useKitchen();
  const [state, setState] = useState<'idle' | 'adding' | 'added'>('idle');
  const [conflict, setConflict] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const put = async (replace = false) => {
    setState('adding');
    setProblem(null);
    try {
      await add(dish.dish_id, { replace });
      setConflict(null);
      setState('added');
      timer.current = setTimeout(() => setState('idle'), 1_600);
    } catch (error) {
      setState('idle');
      if (error instanceof ApiError && error.code === 'CART_RESTAURANT_MISMATCH')
        setConflict(
          (error.details.current_restaurant as { name?: string } | undefined)?.name ??
            'another place',
        );
      else setProblem(messageOf(error));
    }
  };
  return (
    <li className={`dish ${tone}`}>
      <Katori name={dish.name} />
      <div className="nearby-about">
        <h3>
          <VegMark type={dish.veg_type} />
          {dish.name}
        </h3>
        <p>
          {dish.place}, {dish.eta_minutes} min
        </p>
        <span className="money">{inr(dish.estimated_total_inr)}</span>
        <button
          type="button"
          className={`add ${state === 'added' ? 'is-added' : ''}`}
          disabled={state === 'adding'}
          onClick={() => void put()}
          aria-label={state === 'added' ? `${dish.name} added` : `Add ${dish.name} to your cart`}
        >
          <Icon name={state === 'added' ? 'check' : 'plus'} />
        </button>
        {problem && <p role="alert">{problem}</p>}
      </div>
      <Confirm
        open={conflict !== null}
        title="Start a new cart?"
        yes="Switch restaurant"
        no="Keep my cart"
        busy={state === 'adding'}
        onYes={() => void put(true)}
        onClose={() => setConflict(null)}
      >
        <p>
          Your cart has food from {conflict}, and one order comes from one restaurant. Adding{' '}
          {dish.name} empties it first.
        </p>
      </Confirm>
    </li>
  );
}

function EarlierChats({ open, onClose }: { open: boolean; onClose: () => void }) {
  const genie = useGenie();
  const [chats, setChats] = useState<ConversationOut[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setProblem(null);
    api.get<{ conversations: ConversationOut[] }>('/conversations').then(
      ({ conversations }) => setChats(conversations),
      (error: unknown) => setProblem(messageOf(error)),
    );
  }, [open]);

  const remove = async (id: string) => {
    try {
      await api.delete(`/conversations/${id}`);
      setChats((all) => all?.filter((chat) => chat.conversation_id !== id) ?? null);
      if (genie.conversationId === id) genie.startOver();
    } catch (error) {
      setProblem(messageOf(error));
    }
  };
  return (
    <Dialog open={open} onClose={onClose} label="Earlier chats" className="drawer">
      <header>
        <h2>Earlier chats</h2>
        <button type="button" onClick={onClose} aria-label="Close">
          <Icon name="close" />
        </button>
      </header>
      {problem && <Problem>{problem}</Problem>}
      {chats?.length === 0 && <p>Your chats with Genie will be kept here.</p>}
      <ul className="chats">
        {chats?.map((chat) => (
          <li key={chat.conversation_id}>
            <button
              type="button"
              aria-current={chat.conversation_id === genie.conversationId || undefined}
              onClick={() => {
                void genie.open(chat.conversation_id);
                onClose();
              }}
            >
              {chat.title ?? 'A chat with Genie'}
              <small>{dayOf(chat.updated_at)}</small>
            </button>
            <button
              type="button"
              aria-label={`Delete the chat "${chat.title ?? ''}"`}
              onClick={() => void remove(chat.conversation_id)}
            >
              <Icon name="close" size={16} />
            </button>
          </li>
        ))}
      </ul>
      {genie.turns.length > 0 && (
        <Button
          onClick={() => {
            genie.startOver();
            onClose();
          }}
        >
          Start a new chat
        </Button>
      )}
    </Dialog>
  );
}
