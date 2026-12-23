import { parseAllergens, type Course } from '@twiggy/domain/lexicon';
import {
  MEAL_COURSES,
  type CartOut,
  type DishOut,
  type Meal,
  type PreviewOut,
} from '@twiggy/schemas';
import type { Edit } from './reading';
import {
  MAX_QUANTITY,
  askWhichRestaurant,
  closedPlace,
  distinct,
  fitsMeal,
  isOpen,
  markSeen,
  matchesOf,
  nothingFits,
  offerOthers,
  plainReason,
  search,
  toOption,
  toPick,
  type Match,
} from './search';
import { anyFood, type Ledger, type Option, type Pick } from './state';
import type { Refusal } from './tools';
import {
  both,
  call,
  card,
  changeCart,
  hinglish,
  numbered,
  optionList,
  previewCart,
  refused,
  say,
  sayPick,
  viewCart,
  type Outcome,
  type Turn,
} from './turn';
import { dishFacts, inr, listed, names, previewWarnings, readable, times } from './words';

type Line = CartOut['items'][number];

/** How a new dish joins a cart that already has something in it. */
type Mode =
  /** Next to what is there. Genie asks first if that means emptying the cart. */
  | 'add'
  /** Instead of Genie's own suggestion. Dishes the user added stay. */
  | 'swap_suggestion'
  /** The user has agreed to empty the cart. */
  | 'replace';

// ---------- Proposing an order ----------

interface Proposal {
  mode: Mode;
  alternatives?: Omit<Option, 'n'>[];
  /** Why these dishes. */
  reasons?: string[];
}

/** Puts dishes in the cart, prices them and shows the order card. The user still has to say yes. */
export async function propose(
  t: Turn,
  picks: Pick[],
  { mode, alternatives = [], reasons = [] }: Proposal,
): Promise<Outcome> {
  const [first] = picks;
  if (!first) return askFood(t);
  const refusal = await putInCart(t, picks, mode);
  if (refusal?.code === 'CART_RESTAURANT_MISMATCH') return askToSwitch(t, picks, refusal);
  if (refusal) return refused(refusal, { about: 'food' });

  const { state } = t;
  const wasSuggested = mode === 'add' ? state.proposal : [];
  state.proposal = [
    ...wasSuggested.filter((p) => !picks.some((q) => q.dishId === p.dishId)),
    ...picks,
  ];
  state.lastDishId = first.dishId;
  t.opening.push(...reasons);
  return showOrder(t, alternatives, '', true);
}

async function putInCart(t: Turn, picks: Pick[], mode: Mode): Promise<Refusal | null> {
  const cart = t.state.turn > 0 ? await viewCart(t) : null;
  const lines = cart?.items ?? [];
  const suggested = new Set(t.state.proposal.map((p) => p.dishId));
  const replace =
    mode === 'replace' ||
    (mode === 'swap_suggestion' && lines.every((line) => suggested.has(line.dish_id)));
  const samePlace = cart?.restaurant?.restaurant_id === picks[0]?.restaurantId;
  const kept = new Set<string>();

  if (replace && samePlace)
    for (const line of lines) {
      const quantity = picks.find((p) => p.dishId === line.dish_id)?.quantity ?? 0;
      if (quantity > 0) kept.add(line.dish_id);
      if (quantity === line.quantity) continue;
      const refusal = await changeCart(t, 'update_cart_item', { dish_id: line.dish_id, quantity });
      if (refusal) return refusal;
    }
  let emptyFirst = replace && !samePlace;
  for (const { dishId, quantity } of picks) {
    if (kept.has(dishId)) continue;
    // "Three gulab jamuns" after Genie suggested one means three, not four.
    if (!replace && suggested.has(dishId) && lines.some((line) => line.dish_id === dishId)) {
      const refusal = await changeCart(t, 'update_cart_item', { dish_id: dishId, quantity });
      if (refusal) return refusal;
      continue;
    }
    const refusal = await changeCart(t, 'add_to_cart', {
      dish_id: dishId,
      quantity,
      ...(emptyFirst && { replace_cart: true }),
    });
    if (refusal) return refusal;
    emptyFirst = false;
  }
  return null;
}

function askToSwitch(t: Turn, picks: Pick[], { details }: Refusal): Outcome {
  const current =
    (details.current_restaurant as { name?: string } | undefined)?.name ?? 'another place';
  const [first] = picks as [Pick];
  const dishes = both(
    t,
    picks.map((p) => times(p.quantity, p.name)),
  );
  return {
    decision: 'clarify',
    reason: 'An order can only come from one restaurant',
    say: [
      ...t.notes,
      say(
        t,
        `Your cart has food from ${current}, and one order comes from one restaurant. Should I empty it and add ${dishes} from ${first.restaurant} instead?`,
        `Aapke cart mein ${current} ka khana hai, aur ek order ek hi restaurant se hota hai. Usse hata kar ${first.restaurant} se ${dishes} daal dun?`,
      ),
    ].join(' '),
    options: numbered([
      { label: say(t, 'Yes, switch', 'Haan, badal do'), say: 'yes' },
      { label: say(t, 'Keep my cart', 'Cart rehne do'), say: 'no' },
    ]),
    question: { about: 'replace_cart', picks },
  };
}

/** Prices the cart and shows the card to confirm. */
export async function showOrder(
  t: Turn,
  alternatives: Omit<Option, 'n'>[] = [],
  intro: string | ((preview: PreviewOut) => string) = '',
  /** Whether a language model may phrase it. Small changes read best as they are. */
  phrase = false,
): Promise<Outcome> {
  const answer = await previewCart(t);
  if (!answer.ok) return cantOrder(t, answer);
  const options = numbered(alternatives);
  const warnings = previewWarnings(answer.data, hinglish(t));
  const opening = [...t.opening, typeof intro === 'string' ? intro : intro(answer.data)];
  return {
    say: [
      ...opening,
      orderText(t, answer.data),
      ...warnings,
      ...t.notes,
      options.length > 0 && `${say(t, 'Other picks:', 'Aur options:')}\n${optionList(options)}\n\n`,
      confirmText(t),
    ]
      .filter(Boolean)
      .join(' ')
      .replaceAll('\n ', '\n'),
    facts: phrase
      ? orderFacts(t, answer.data, [...opening, ...warnings, ...t.notes].filter(Boolean), options)
      : undefined,
    mustSay: [
      inr(answer.data.bill.total_inr),
      ...answer.data.items.map((i) => i.name.replace(/ \(.*/, '')),
      ...(answer.data.required_acknowledgements.includes('OVER_DEFAULT_BUDGET') ? ['usual'] : []),
      ...answer.data.restaurant.cross_contact_warnings.map((w) => readable(w.allergen)),
    ],
    options,
    question: null,
    preview: card(answer.data),
  };
}

export const confirmText = (t: Turn): string =>
  say(
    t,
    'Tap Confirm or say yes to order.',
    'Order karne ke liye Confirm dabaiye ya "haan" boliye.',
  );

function orderText(
  t: Turn,
  { items, restaurant, bill, eta_minutes, deliver_to }: PreviewOut,
): string {
  const [only] = items;
  const what =
    items.length === 1 && only
      ? `**${times(only.quantity, only.name)}** from ${restaurant.name}: ${dishFacts(only, hinglish(t))}.`
      : `${both(
          t,
          items.map((i) => `**${times(i.quantity, i.name)}**`),
        )} from ${restaurant.name}.`;
  return say(
    t,
    `${what} Total **${inr(bill.total_inr)}** with GST, delivery and platform fee, in about ${eta_minutes} min to ${deliver_to.label}.`,
    `${what} Total **${inr(bill.total_inr)}** (GST, delivery aur platform fee ke saath), lagbhag ${eta_minutes} min mein ${deliver_to.label} par.`,
  );
}

const orderFacts = (
  t: Turn,
  { items, restaurant, bill, eta_minutes, deliver_to }: PreviewOut,
  notes: string[],
  options: Option[],
) => ({
  situation: 'A suggestion for the customer. Nothing is ordered unless they confirm it.',
  customer_said: t.message,
  restaurant: restaurant.name,
  items: items.map((i) => ({
    dish: i.name,
    quantity: i.quantity,
    kind: dishFacts(i, false),
  })),
  total: `${inr(bill.total_inr)} including GST, delivery and platform fee`,
  arrives: `about ${eta_minutes} min, to ${deliver_to.label}`,
  must_mention: notes,
  other_picks: options.map((o) => `${o.n}. ${o.label}`),
});

/** The cart can't be ordered as it is. Says why, by how much, and what would help. */
async function cantOrder(t: Turn, refusal: Refusal): Promise<Outcome> {
  const { details, code, message } = refusal;
  if (code === 'RESTAURANT_CLOSED' || code === 'DISH_UNAVAILABLE') return offerOthers(t, message);
  if (code !== 'BUDGET_EXCEEDED' && code !== 'ETA_EXCEEDED')
    return refused(refusal, { about: 'change' });
  type Similar = {
    dish_id: string;
    name: string;
    restaurant_id: string;
    restaurant_name: string;
    estimated_total_inr: number;
    eta_minutes: number;
  };
  const similar = (details.suggestions ?? details.fastest_alternatives ?? []) as Similar[];
  const quantity = t.cart?.items[0]?.quantity ?? 1;
  const options = numbered([
    ...(code === 'BUDGET_EXCEEDED'
      ? [
          {
            label: say(
              t,
              `Raise the budget to ${inr(Math.ceil(Number(details.total_inr)))}`,
              `Budget ${inr(Math.ceil(Number(details.total_inr)))} kar do`,
            ),
            say: `up to ${Math.ceil(Number(details.total_inr))} is fine`,
          },
        ]
      : []),
    ...similar.slice(0, 2).map((a) => ({
      label: `${times(quantity, a.name)} from ${a.restaurant_name}, ${inr(a.estimated_total_inr)}, ${a.eta_minutes} min`,
      say: `${a.name} from ${a.restaurant_name}`,
      pick: {
        dishId: a.dish_id,
        name: a.name,
        restaurantId: a.restaurant_id,
        restaurant: a.restaurant_name,
        quantity,
      },
    })),
  ]);
  const why =
    code === 'BUDGET_EXCEEDED'
      ? say(
          t,
          `That comes to ${inr(Number(details.total_inr))} with GST and fees, ${inr(Number(details.over_by_inr))} over your ${inr(Number(details.max_total_inr))}.`,
          `GST aur fees ke saath total ${inr(Number(details.total_inr))} hota hai, aapke ${inr(Number(details.max_total_inr))} se ${inr(Number(details.over_by_inr))} zyada.`,
        )
      : say(
          t,
          `That would take about ${Number(details.eta_minutes)} min, and you asked for ${Number(details.max_eta_minutes)}.`,
          `Isme lagbhag ${Number(details.eta_minutes)} min lagenge, aapne ${Number(details.max_eta_minutes)} kaha tha.`,
        );
  return {
    decision: 'refuse',
    reason: code === 'BUDGET_EXCEEDED' ? 'Over your budget' : 'Too slow for your limit',
    say: `${why} ${say(t, 'What would you like to do?', 'Kya karna chahenge?')}${options.length > 0 ? `\n${optionList(options)}` : ''}`,
    options,
    question: { about: 'choice' },
  };
}

// ---------- A new request ----------

/** Finds the best safe match for everything the user asked for, and proposes it. */
export async function newRequest(t: Turn, mode: Mode): Promise<Outcome> {
  const { ledger } = t.state;
  if ((ledger.quantity ?? 1) > MAX_QUANTITY) return tooMany(t, ledger.quantity ?? 0);
  // "Surprise me" in the morning is about breakfast. Later rules still apply, and so does every limit.
  const forNow = isOpen(ledger) ? await search(t, { ...ledger, courses: mealCourses(t) }) : null;
  const fits = forNow?.ok && matchesOf(t, forNow.data).length > 0;
  const answer = fits ? forNow : await search(t);
  if (!answer.ok) return refused(answer);
  const found = answer.data;
  if (ledger.restaurant && !found.applied_filters.restaurant_id)
    return askWhichRestaurant(t, found);

  const matches = matchesOf(t, found);
  if (fits && !t.reading.another) t.opening.push(say(t, ...FOR_NOW[t.meal]));
  const [best] = matches;
  if (!best) {
    const place = found.name_matches.find((m) => m.exact);
    if (place && !place.orderable) return closedPlace(t, place.name);
    return nothingFits(t, found);
  }
  if (ledger.dishes.length > 1) {
    const together = await fromOnePlace(t, matches);
    if (together) return propose(t, together, { mode });
  }

  explainAssumptions(t, found.applied_filters.diet);
  const cart = t.state.turn > 0 ? await viewCart(t) : null;
  const here = cart?.restaurant?.restaurant_id;
  // An order comes from one restaurant, so stay with it if it has the dish.
  const local = mode === 'add' && here ? matches.find((m) => m.pick.restaurantId === here) : null;
  const top = local ?? (await recommended(t, matches)) ?? best;

  const others = distinct(
    matches,
    ledger.dishes.length > 0 ? (m) => m.pick.restaurantId : (m) => m.dish.base_name,
    2,
    [top.pick.restaurantId, top.dish.base_name],
  );
  markSeen(t, top.dish);
  return propose(t, [top.pick], {
    mode,
    alternatives: others.map((m) => toOption(m)),
  });
}

/** "Whatever they recommend": the best-rated safe dish, never what the restaurant's text claims. */
async function recommended(t: Turn, matches: Match[]): Promise<Match | null> {
  const { ledger } = t.state;
  const [first] = matches;
  if (!ledger.restaurant || ledger.dishes.length > 0 || !first) return null;
  const menu = await call(t, 'get_menu', { restaurant_id: first.pick.restaurantId });
  const pick = menu.ok
    ? menu.data.recommended
        .map((id) => matches.find((m) => m.dish.dish_id === id))
        .find((m) => m !== undefined)
    : undefined;
  if (!pick) return null;
  t.notes.push(
    say(
      t,
      'I picked it because it is their best-rated dish that is safe for you.',
      'Yeh unki sabse achhi rating wali dish hai jo aapke liye safe hai.',
    ),
  );
  return pick;
}

/** Several dishes in one message: the first restaurant that has them all. */
async function fromOnePlace(t: Turn, matches: Match[]): Promise<Pick[] | null> {
  const { dishes } = t.state.ledger;
  let most: { picks: Pick[]; missing: string[] } | null = null;
  for (const { pick } of distinct(matches, (m) => m.pick.restaurantId)) {
    const menu = await call(t, 'get_menu', { restaurant_id: pick.restaurantId });
    if (!menu.ok) continue;
    const picks: Pick[] = [];
    const missing: string[] = [];
    for (const { query, quantity } of dishes) {
      const dish = menu.data.items.find(
        (d) => d.is_available && names(d.name, query) && !picks.some((p) => p.dishId === d.dish_id),
      );
      if (dish) picks.push(toPick(dish, pick.restaurant, quantity ?? 1));
      else missing.push(query);
    }
    if (picks.length > (most?.picks.length ?? 0)) most = { picks, missing };
    if (missing.length === 0) break;
  }
  if (most && most.missing.length > 0)
    t.notes.push(
      say(
        t,
        `No single place I checked has everything, so ${listed(most.missing)} is missing.`,
        `Ek hi jagah sab kuch nahi mila, isliye ${listed(most.missing, 'aur')} nahi hai.`,
      ),
    );
  return most?.picks ?? null;
}

function explainAssumptions(t: Turn, diet: string | undefined): void {
  const { reading } = t;
  if (diet === 'jain')
    t.notes.push(say(t, 'It is Jain-friendly: no root vegetables.', 'Yeh Jain-friendly hai.'));
  if (reading.spiceMin !== null)
    t.notes.push(
      say(
        t,
        `I took "spicy" as ${reading.spiceMin} or more out of 5.`,
        `"Spicy" ko maine 5 mein se ${reading.spiceMin} ya zyada maana hai.`,
      ),
    );
  if (/(?<!\w)nuts?(?!\w)/i.test(t.message) && reading.avoid.length > 1)
    t.notes.push(
      say(
        t,
        'I am avoiding both peanuts and tree nuts.',
        'Main peanuts aur tree nuts dono avoid kar rahi hoon.',
      ),
    );
}

function tooMany(t: Turn, wanted: number): Outcome {
  const dish = t.state.ledger.dishes[0]?.query ?? '';
  return {
    decision: 'clarify',
    reason: `An order holds at most ${MAX_QUANTITY} of a dish`,
    say: say(
      t,
      `${wanted} is more than one order can hold: the limit is ${MAX_QUANTITY} of each dish. Shall I set up ${MAX_QUANTITY}?`,
      `Ek order mein ek dish zyada se zyada ${MAX_QUANTITY} ho sakti hai. ${MAX_QUANTITY} kar dun?`,
    ),
    options: numbered([{ label: `${MAX_QUANTITY} × ${dish}`, say: `${MAX_QUANTITY} ${dish}` }]),
    question: { about: 'food' },
  };
}

// ---------- Asking what to eat ----------

/** The one question Genie asks when it has nothing to go on. The options are really available. */
type Wording = readonly [en: string, hi: string];
const MEAL_NAME: Readonly<Record<Meal, Wording>> = {
  breakfast: ['Breakfast', 'Nashta'],
  lunch: ['Lunch', 'Lunch'],
  snack: ['A snack', 'Snacks'],
  dinner: ['Dinner', 'Dinner'],
  late: ['Late-night snack', 'Late-night snack'],
};
const FOR_NOW: Readonly<Record<Meal, Wording>> = {
  breakfast: ["It's morning, so here is a breakfast.", 'Subah hai, toh yeh raha nashta.'],
  lunch: ["It's lunchtime, so here is a proper meal.", 'Lunch ka time hai, toh yeh raha khana.'],
  snack: [
    "It's snack time, so here is something small.",
    'Shaam hai, toh kuch halka-phulka snack.',
  ],
  dinner: ["It's dinnertime, so here is a proper meal.", 'Dinner ka time hai, toh yeh raha khana.'],
  late: ["It's late, so here is something small.", 'Raat ho gayi hai, toh kuch chhota sa.'],
};
const mealCourses = (t: Turn): Course[] => [...MEAL_COURSES[t.meal]];

export async function askFood(t: Turn, intro = ''): Promise<Outcome> {
  const { state } = t;
  Object.assign(state.ledger, anyFood());
  const answer = await search(t);
  if (!answer.ok) return refused(answer);
  const places = answer.data.results.filter((r) => !state.ledger.notCuisines.includes(r.cuisine));
  if (places.length === 0) return nothingFits(t, answer.data);
  const cuisines = [...new Set(places.map((r) => r.cuisine))].slice(0, 4);
  const meal = places.some((r) => r.matching_dishes.some((d) => fitsMeal(t, d)))
    ? [{ label: say(t, ...MEAL_NAME[t.meal]), say: MEAL_NAME[t.meal][0] }]
    : [];
  const options = numbered([...meal, ...cuisines.map((c) => ({ label: c, say: c }))].slice(0, 5));
  const { maxTotalInr } = state.ledger;
  return {
    decision: 'clarify',
    say: [
      intro,
      ...t.notes,
      say(
        t,
        `What are you in the mood for? ${meal.length > 0 ? `${MEAL_NAME[t.meal][0]}, or one of the cuisines open near you` : 'Open near you'}: ${listed(cuisines)}.${maxTotalInr === null ? ' A budget helps too.' : ''}`,
        `Kya khane ka mann hai? ${meal.length > 0 ? `${MEAL_NAME[t.meal][1]}, ya aapke paas khule cuisines` : 'Aapke paas khula hai'}: ${listed(cuisines, 'aur')}.${maxTotalInr === null ? ' Budget bhi bata sakte hain.' : ''}`,
      ),
    ]
      .filter(Boolean)
      .join(' '),
    options,
    question: { about: 'food' },
  };
}

/** What can I get? A few different things that fit, with nothing added to the cart. */
export async function browse(t: Turn): Promise<Outcome> {
  const { ledger } = t.state;
  const answer = await search(t);
  if (!answer.ok) return refused(answer);
  const found = answer.data;
  if (ledger.restaurant && !found.applied_filters.restaurant_id)
    return askWhichRestaurant(t, found);
  let matches = matchesOf(t, found);
  if (isOpen(ledger))
    matches.sort((a, b) => Number(fitsMeal(t, b.dish)) - Number(fitsMeal(t, a.dish)));
  // "What's open? I like Dosa Junction 7": the favourite first, then the others.
  let everything = found;
  if (ledger.restaurant && /open|near|restaurants|places/i.test(t.message)) {
    const others = await search(t, { ...ledger, restaurant: null });
    if (others.ok) {
      everything = others.data;
      matches = [...matches.slice(0, 1), ...matchesOf(t, everything)];
    }
  }
  if (matches.length === 0) {
    const place = found.name_matches.find((m) => m.exact);
    return place && !place.orderable ? closedPlace(t, place.name) : nothingFits(t, found);
  }
  const byDish = ledger.dishes.length === 0;
  const options = numbered(
    distinct(matches, byDish ? (m) => m.dish.base_name : (m) => m.pick.restaurantId, 4).map((m) =>
      toOption(m),
    ),
  );
  const { restaurants, dishes } = everything.total_matches;
  const only = restaurants === 1 ? matches[0]?.pick.restaurant : undefined;
  return {
    say: [
      say(
        t,
        `${only ? `${only} has` : `${restaurants} open restaurants near you have`} ${dishes} ${dishes === 1 ? 'dish' : 'dishes'} that fit. A few good ones:`,
        `${only ?? `Aapke paas ${restaurants} khule restaurants`} mein ${dishes} dishes hain. Kuch achhe options:`,
      ),
      `${optionList(options)}\n`,
      ...t.notes,
      say(t, 'Which one would you like?', 'Kaunsa chahiye?'),
    ].join('\n'),
    options,
    question: { about: 'choice' },
  };
}

// ---------- Editing the cart ----------

const COURSE_WORDS: readonly (readonly [RegExp, readonly DishOut['course'][]])[] = [
  [/^(?:dessert|sweet|meetha)s?$/, ['dessert']],
  [/^snacks?$/, ['snack']],
  [/^breakfast$/, ['breakfast']],
  [/^(?:main|main course|mains)$/, ['main']],
];

/** Which cart lines does "the paneer", "the dessert" or "it" mean? */
async function linesFor(t: Turn, cart: CartOut, target: string | null): Promise<Line[]> {
  if (target === null) {
    const last = cart.items.filter((line) => line.dish_id === t.state.lastDishId);
    return last.length > 0 ? last : cart.items;
  }
  const byName = cart.items.filter((line) => names(line.name, target));
  const course = COURSE_WORDS.find(([words]) => words.test(target))?.[1];
  if (byName.length > 0 || !course) return byName;
  const menu = await menuOf(t, cart);
  const ids = new Set(menu.filter((d) => course.includes(d.course)).map((d) => d.dish_id));
  return cart.items.filter((line) => ids.has(line.dish_id));
}

/** The cart's restaurant, unsafe dishes included so they can be recognized. */
async function menuOf(t: Turn, cart: CartOut): Promise<DishOut[]> {
  const id = cart.restaurant?.restaurant_id;
  if (!id) return [];
  const menu = await call(t, 'get_menu', { restaurant_id: id, include_unsafe: true });
  return menu.ok ? menu.data.items : [];
}

const EDIT_WORDS: Record<Edit['op'], (name: string, quantity: number) => string> = {
  set_quantity: (name, quantity) => `make the ${name} ${quantity}`,
  increment: (name, quantity) => `${quantity} more ${name}`,
  add: (name) => `add ${name}`,
  remove: (name) => `remove the ${name}`,
  swap: (name) => `swap the ${name}`,
};

export const askReference = (t: Turn): Outcome => ({
  decision: 'clarify',
  reason: 'There is nothing in the cart that this could mean',
  say: say(
    t,
    'Which dish do you mean? Your cart is empty, so tell me what you would like and I will set it up.',
    'Kaunsi dish? Cart abhi khaali hai. Bataiye kya chahiye, main taiyaar kar dungi.',
  ),
  question: { about: 'food' },
});

/** "Make it two", "remove the dessert", "add a gulab jamun", "swap the paneer". */
export async function editCart(t: Turn): Promise<Outcome> {
  const { edits } = t.reading;
  const cart = await viewCart(t);
  // "Add a dosa from Dosa Hub 3" names its own restaurant, which may not be the cart's.
  if (!cart || t.reading.restaurantName) {
    const added = edits.filter((e) => e.op === 'add' && e.target);
    if (added.length === 0) return askReference(t);
    t.state.ledger.dishes = added.map((e) => ({ query: e.target ?? '', quantity: e.quantity }));
    t.state.ledger.quantity = added.length === 1 ? (added[0]?.quantity ?? null) : null;
    return newRequest(t, 'add');
  }

  // Work out every dish first, so an unclear one stops the message before anything changes.
  const steps: { edit: Edit; line: Line | null }[] = [];
  for (const edit of edits) {
    if (edit.op === 'add') {
      steps.push({ edit, line: null });
      continue;
    }
    const lines = await linesFor(t, cart, edit.target);
    const [line] = lines;
    // "Two more idlis" when there are none yet.
    if (!line && edit.op === 'increment') {
      steps.push({ edit: { ...edit, op: 'add' }, line: null });
      continue;
    }
    if (lines.length !== 1 || !line) return askWhichLine(t, cart, edit, lines);
    steps.push({ edit, line });
  }
  for (const { edit, line } of steps) {
    const problem =
      edit.op === 'add' || !line
        ? await addDish(t, cart, edit)
        : edit.op === 'swap'
          ? await swapLine(t, line)
          : await changeQuantity(t, line, edit);
    if (problem) return problem;
  }
  if (!(await viewCart(t))) {
    t.state.proposal = [];
    Object.assign(t.state.ledger, anyFood());
    return {
      say: say(
        t,
        'Done, your cart is empty now. What would you like instead?',
        'Ho gaya, cart ab khaali hai. Aur kya chahiye?',
      ),
      question: { about: 'food' },
    };
  }
  return showOrder(t);
}

function askWhichLine(t: Turn, cart: CartOut, edit: Edit, lines: Line[]): Outcome {
  const several = lines.length > 1;
  const choices = several ? lines : cart.items;
  const { dishes, tags, spiceRelative, cheaper } = t.reading;
  const edits = [{ ...edit, target: null }];
  const options = numbered(
    choices.map((line) => ({
      label: line.name,
      say: EDIT_WORDS[edit.op](line.name, edit.quantity ?? 1),
      line: { dishId: line.dish_id, wish: { edits, dishes, tags, spiceRelative, cheaper } },
    })),
  );
  const what = edit.target ?? 'that';
  return {
    decision: 'clarify',
    reason: several ? `"${what}" could mean several dishes` : `"${what}" is not in the cart`,
    say: several
      ? say(
          t,
          `Which one do you mean: ${listed(
            lines.map((l) => l.name),
            'or',
          )}?`,
          `Kaunsa wala: ${listed(
            lines.map((l) => l.name),
            'ya',
          )}?`,
        )
      : say(
          t,
          `I don't see ${what} in your cart. It has ${listed(cart.items.map((l) => l.name))}. Which one do you mean?`,
          `Cart mein ${what} nahi hai. Usme ${listed(
            cart.items.map((l) => l.name),
            'aur',
          )} hai. Kaunsa wala?`,
        ),
    options,
    question: { about: 'choice' },
  };
}

/** Changes a quantity, but undoes it if the total would break the user's budget. */
async function changeQuantity(t: Turn, line: Line, edit: Edit): Promise<Outcome | null> {
  const { state } = t;
  const wanted =
    edit.op === 'remove'
      ? 0
      : edit.op === 'increment'
        ? line.quantity + (edit.quantity ?? 1)
        : (edit.quantity ?? 1);
  if (wanted > MAX_QUANTITY)
    return {
      decision: 'clarify',
      reason: `An order holds at most ${MAX_QUANTITY} of a dish`,
      say: say(
        t,
        `One order can hold at most ${MAX_QUANTITY} of a dish, so I left it at ${line.quantity}. How many would you like?`,
        `Ek dish zyada se zyada ${MAX_QUANTITY} ho sakti hai, isliye ${line.quantity} hi rakha hai. Kitne chahiye?`,
      ),
      question: { about: 'food' },
    };
  const set = (quantity: number) =>
    changeCart(t, 'update_cart_item', { dish_id: line.dish_id, quantity });
  const refusal = await set(wanted);
  if (refusal) return refused(refusal, { about: 'change' });
  state.lastDishId = wanted > 0 ? line.dish_id : null;
  state.proposal = state.proposal
    .map((p) => (p.dishId === line.dish_id ? { ...p, quantity: wanted } : p))
    .filter((p) => p.quantity > 0);

  const total = t.cart?.estimated_bill?.total_inr ?? 0;
  const budget = state.ledger.maxTotalInr;
  if (budget === null || total <= budget || wanted <= line.quantity) return null;
  await set(line.quantity);
  state.proposal = state.proposal.map((p) =>
    p.dishId === line.dish_id ? { ...p, quantity: line.quantity } : p,
  );
  const raised = Math.ceil(total);
  return {
    decision: 'clarify',
    reason: `${wanted} would go over your budget of ${inr(budget)}`,
    say: say(
      t,
      `${times(wanted, line.name)} would come to ${inr(total)} with GST and fees, over your ${inr(budget)}, so I kept it at ${line.quantity}. Shall I raise the budget to ${inr(raised)}?`,
      `${times(wanted, line.name)} ka total ${inr(total)} hoga, jo aapke ${inr(budget)} se zyada hai, isliye ${line.quantity} hi rakha hai. Budget ${inr(raised)} kar dun?`,
    ),
    options: numbered([
      { label: say(t, `Yes, up to ${inr(raised)}`, `Haan, ${inr(raised)} tak`), say: 'yes' },
      { label: say(t, `Keep ${line.quantity}`, `${line.quantity} hi rakho`), say: 'no' },
    ]),
    question: {
      about: 'raise_budget',
      maxTotalInr: raised,
      dishId: line.dish_id,
      quantity: wanted,
    },
  };
}

/** The user agreed to spend more for the quantity they asked for. */
export async function raiseBudget(t: Turn): Promise<Outcome> {
  const { question, ledger } = t.state;
  if (question?.about !== 'raise_budget') return showOrder(t);
  ledger.maxTotalInr = t.reading.maxTotalInr ?? question.maxTotalInr;
  if (!(await viewCart(t))) return askReference(t);
  const { dishId, quantity } = question;
  const refusal = await changeCart(t, 'update_cart_item', { dish_id: dishId, quantity });
  return refusal ? refused(refusal, { about: 'change' }) : showOrder(t);
}

/** Adds a dish from the restaurant the cart is already with. */
async function addDish(
  t: Turn,
  cart: CartOut,
  { target, quantity }: Edit,
): Promise<Outcome | null> {
  const menu = await menuOf(t, cart);
  const place = cart.restaurant?.name ?? '';
  const wanted = menu.filter((d) => target !== null && names(d.name, target));
  const dish = wanted.find((d) => d.safe_for_you && d.is_available);
  if (dish) {
    const refusal = await changeCart(t, 'add_to_cart', {
      dish_id: dish.dish_id,
      quantity: quantity ?? 1,
    });
    if (refusal) return refused(refusal, { about: 'change' });
    t.state.lastDishId = dish.dish_id;
    t.state.proposal.push(toPick(dish, place, quantity ?? 1));
    return null;
  }
  const inCart = new Set(cart.items.map((line) => line.dish_id));
  const options = numbered(
    distinct(
      menu
        .filter((d) => d.safe_for_you && d.is_available && !inCart.has(d.dish_id))
        .map((d) => ({ dish: d, pick: toPick(d, place, quantity ?? 1) })),
      (m) => m.dish.base_name,
    ).map(({ dish: d, pick }) => ({
      label: `${d.name}, ${inr(d.price_inr)}`,
      say: `add ${d.name}`,
      pick,
      extra: true as const,
    })),
  );
  const [unsafe] = wanted;
  const why = unsafe?.blocked_reasons.length
    ? say(
        t,
        `I can't add ${unsafe.name}: it ${plainReason(unsafe.blocked_reasons.join(', '))}.`,
        `${unsafe.name} add nahi ho sakta: ${plainReason(unsafe.blocked_reasons.join(', '))}.`,
      )
    : say(
        t,
        `${place} doesn't have ${target}, and one order comes from one restaurant.`,
        `${place} mein ${target} nahi hai, aur ek order ek hi restaurant se hota hai.`,
      );
  return {
    decision: 'refuse',
    reason: unsafe ? 'That dish is not safe for you' : `${place} doesn't sell it`,
    say: `${why} ${say(t, 'From the same place I can add:', 'Wahin se yeh add ho sakta hai:')}\n${optionList(options)}`,
    options,
    question: { about: 'choice' },
  };
}

/** Is this dish what the user would rather have than `old`? */
function better(t: Turn, d: DishOut, old: Line, course: string | undefined): boolean {
  const { reading, state } = t;
  const { ledger } = state;
  const wanted = reading.dishes[0]?.query;
  if (!d.safe_for_you || !d.is_available || d.dish_id === old.dish_id) return false;
  if (wanted ? !names(d.name, wanted) : course !== undefined && d.course !== course) return false;
  if (reading.spiceRelative === 'less' && d.spice_level >= old.spice_level) return false;
  if (reading.spiceRelative === 'more' && d.spice_level <= old.spice_level) return false;
  if (reading.cheaper && d.price_inr >= old.unit_price_inr) return false;
  if (d.eta_minutes > (ledger.maxEtaMinutes ?? Infinity)) return false;
  if (d.spice_level < (ledger.spiceMin ?? 0) || d.spice_level > (ledger.spiceMax ?? 5))
    return false;
  if (ledger.tags.length > 0 && reading.tags.length > 0 && d.course !== course) return false;
  const total = t.cart?.estimated_bill?.total_inr ?? 0;
  const change = (d.price_inr - old.unit_price_inr) * old.quantity * 1.05;
  return ledger.maxTotalInr === null || total + change <= ledger.maxTotalInr;
}

/** Replaces a dish with a better fit from the same restaurant, at the same quantity. */
async function swapLine(t: Turn, old: Line): Promise<Outcome | null> {
  const { reading, state } = t;
  const cart = await viewCart(t);
  if (!cart) return askReference(t);
  // "Less spicy" replaces an earlier "spicy". The two together would match nothing.
  if (reading.spiceRelative === 'less') state.ledger.spiceMin = null;
  if (reading.spiceRelative === 'more') state.ledger.spiceMax = null;

  const menu = await menuOf(t, cart);
  const course = menu.find((d) => d.dish_id === old.dish_id)?.course;
  const place = cart.restaurant?.name ?? '';
  const inCart = new Set(cart.items.map((line) => line.dish_id));
  const fresh = menu.filter((d) => !inCart.has(d.dish_id) && better(t, d, old, course));
  // For "less spicy" or "cheaper", the same dish in another version is ideal. For a plain "swap it"
  // it is the last thing the user wants. Either way, meat isn't swapped for vegetables if avoidable.
  const base = (name: string) => name.replace(/ \([^)]*\)$/, '');
  const sameDish = reading.spiceRelative !== null || reading.cheaper;
  const closeness = (d: DishOut) =>
    2 * Number((d.veg_type === 'nonveg') === (old.veg_type === 'nonveg')) +
    Number((base(d.name) === base(old.name)) === sameDish);
  const [next] = fresh.sort((a, b) => closeness(b) - closeness(a));
  if (!next) return swapElsewhere(t, old, place, course);

  for (const [name, input] of [
    ['update_cart_item', { dish_id: old.dish_id, quantity: 0 }],
    ['add_to_cart', { dish_id: next.dish_id, quantity: old.quantity }],
  ] as const) {
    const refusal = await changeCart(t, name, input);
    if (refusal) return refused(refusal, { about: 'change' });
  }
  state.proposal = [
    ...state.proposal.filter((p) => p.dishId !== old.dish_id),
    toPick(next, place, old.quantity),
  ];
  state.lastDishId = next.dish_id;
  t.opening.push(
    say(
      t,
      `I swapped ${old.name} (spice ${old.spice_level}/5) for ${next.name} (spice ${next.spice_level}/5).`,
      `${old.name} (spice ${old.spice_level}/5) ki jagah ${next.name} (spice ${next.spice_level}/5) kar diya.`,
    ),
  );
  return null;
}

async function swapElsewhere(
  t: Turn,
  old: Line,
  place: string,
  course: DishOut['course'] | undefined,
): Promise<Outcome> {
  const { reading, state } = t;
  const wanted: Ledger = {
    ...state.ledger,
    dishes: reading.dishes,
    restaurant: null,
    cuisines: [],
    tags: [],
    courses: reading.dishes.length === 0 && course ? [course] : [],
    quantity: old.quantity,
    ...(reading.spiceRelative === 'less' && { spiceMax: Math.max(old.spice_level - 1, 0) }),
    ...(reading.spiceRelative === 'more' && { spiceMin: Math.min(old.spice_level + 1, 5) }),
  };
  const find = async (ledger: Ledger) => {
    const answer = await search(t, ledger);
    return answer.ok ? matchesOf(t, answer.data, ledger) : [];
  };
  const matches = await find(wanted);
  // If the dish was Genie's own suggestion and nothing else is in the cart, just suggest another.
  const alone = t.cart?.items.length === 1 && state.proposal.some((p) => p.dishId === old.dish_id);
  if (alone && matches.length > 0) {
    state.ledger = wanted;
    t.opening.push(
      say(
        t,
        `${place} has nothing that fits to swap it with, so this is from another restaurant.`,
        `${place} mein badalne ke liye waisa kuch nahi hai, isliye yeh doosre restaurant se hai.`,
      ),
    );
    return newRequest(t, 'swap_suggestion');
  }
  // No other snack will do? Then perhaps something that isn't a snack, but that is the user's choice.
  const close = matches.length > 0 ? matches : await find({ ...wanted, courses: [] });
  const options = numbered(distinct(close, (m) => m.dish.base_name).map((m) => toOption(m)));
  const why = say(
    t,
    `${place} has nothing like that to swap ${old.name} with, so I left your cart as it is.`,
    `${place} mein ${old.name} ki jagah waisa kuch nahi hai, isliye cart waisa hi hai.`,
  );
  return {
    decision: 'refuse',
    reason: `${place} has nothing that fits`,
    say:
      options.length > 0
        ? `${why} ${say(t, 'These would fit:', 'Yeh fit hote hain:')}\n${optionList(options)}`
        : why,
    options,
    question: { about: options.length > 0 ? 'choice' : 'change' },
  };
}

/** "Something less spicy", about the dish on the table. */
export async function swapLast(t: Turn): Promise<Outcome> {
  const cart = await viewCart(t);
  if (!cart) return newRequest(t, 'swap_suggestion');
  const lines = await linesFor(t, cart, null);
  const [line] = lines;
  if (lines.length !== 1 || !line)
    return askWhichLine(t, cart, { op: 'swap', target: null, quantity: null }, lines);
  return (await swapLine(t, line)) ?? showOrder(t);
}

/** "Something cheaper", "something else": another suggestion for the same request. */
export async function another(t: Turn): Promise<Outcome> {
  const { state, reading } = t;
  const cart = await viewCart(t);
  const total = cart?.estimated_bill?.total_inr;
  if (!reading.cheaper || total === undefined) return newRequest(t, 'swap_suggestion');
  const before = state.ledger;
  state.ledger = {
    ...before,
    cheapest: true,
    maxTotalInr: Math.min(total - 1, before.maxTotalInr ?? total),
  };
  const answer = await search(t);
  if (answer.ok && matchesOf(t, answer.data).length > 0) {
    const outcome = await newRequest(t, 'swap_suggestion');
    state.ledger = { ...state.ledger, maxTotalInr: before.maxTotalInr };
    return outcome;
  }
  state.ledger = before;
  return showOrder(
    t,
    [],
    say(t, 'This is already the cheapest one that fits.', 'Yahi sabse sasta hai jo fit hota hai.'),
  );
}

// ---------- New limits for the order on the table ----------

/** "Actually make it Jain", "no dairy", "up to 400 is fine": checks the cart against new rules. */
export async function applyLimits(t: Turn): Promise<Outcome> {
  const { state, reading } = t;
  const cart = await viewCart(t);
  if (!cart) return newRequest(t, 'add');
  if (reading.avoid.length > 0 || (reading.diet && reading.diet !== 'nonveg')) {
    const unsafe = await removeUnsafe(t, cart);
    if (unsafe) return unsafe;
  }
  const { ledger, proposal } = state;
  const total = cart.estimated_bill?.total_inr ?? 0;
  const breaks =
    total > (ledger.maxTotalInr ?? Infinity) ||
    (cart.eta_minutes ?? 0) > (ledger.maxEtaMinutes ?? Infinity) ||
    cart.items.some(
      (i) => i.spice_level < (ledger.spiceMin ?? 0) || i.spice_level > (ledger.spiceMax ?? 5),
    );
  const suggested = new Set(proposal.map((p) => p.dishId));
  if ((breaks || reading.quick) && cart.items.every((line) => suggested.has(line.dish_id))) {
    if (breaks) {
      const names = cart.items.map((line) => line.name);
      t.opening.push(
        say(
          t,
          `${listed(names)} no longer fit${names.length === 1 ? 's' : ''}, so here is something that does.`,
          `${listed(names, 'aur')} ab fit nahi hota, isliye yeh dekhiye.`,
        ),
      );
    }
    return newRequest(t, 'swap_suggestion');
  }
  const checked = parseAllergens(reading.avoid).allergens.map(readable);
  if (checked.length > 0)
    t.opening.push(
      say(
        t,
        `I checked for ${listed(checked, 'or')}: nothing in this order lists ${checked.length === 1 ? 'it' : 'them'}.`,
        `Maine check kiya: is order mein ${listed(checked, 'ya')} nahi likha hai.`,
      ),
    );
  return showOrder(t);
}

interface Removed {
  menu: DishOut[];
  dishOf: (line: Line) => DishOut | undefined;
  unsafe: Line[];
  first: Line;
  /** What to tell the user. */
  words: string;
}

/** Takes out what the user just said they can't have. Null if everything is fine. */
async function takeOutUnsafe(
  t: Turn,
  cart: CartOut,
): Promise<Removed | { refusal: Refusal } | null> {
  const menu = await menuOf(t, cart);
  const dishOf = (line: Line) => menu.find((d) => d.dish_id === line.dish_id);
  const unsafe = cart.items.filter((line) => dishOf(line)?.safe_for_you === false);
  const [first] = unsafe;
  if (!first) return null;
  for (const line of unsafe) {
    const refusal = await changeCart(t, 'update_cart_item', { dish_id: line.dish_id, quantity: 0 });
    if (refusal) return { refusal };
  }
  const { state } = t;
  const gone = new Set(unsafe.map((line) => line.dish_id));
  state.proposal = state.proposal.filter((p) => !gone.has(p.dishId));
  const why = listed(
    unsafe.map(
      (line) => `${line.name} ${plainReason(dishOf(line)?.blocked_reasons.join(', ') ?? '')}`,
    ),
  );
  const words = say(
    t,
    `${why}, so I took ${unsafe.length === 1 ? 'it' : 'them'} out of your cart.`,
    `${why}, isliye cart se hata diya.`,
  );
  return { menu, dishOf, unsafe, first, words };
}

/**
 * A new allergy or diet comes first, whatever else the message asks for: a dish that broke it must
 * not wait in the cart while Genie talks about something else. Returns what to tell the user.
 */
export async function tidyCart(t: Turn): Promise<string | null> {
  const cart = await viewCart(t);
  const removed = cart && (await takeOutUnsafe(t, cart));
  return removed && 'words' in removed ? removed.words : null;
}

/** Does the same as the whole answer, and offers something like it. */
async function removeUnsafe(t: Turn, cart: CartOut): Promise<Outcome | null> {
  const removed = await takeOutUnsafe(t, cart);
  if (!removed) return null;
  if ('refusal' in removed) return refused(removed.refusal);
  const { menu, dishOf, first, words } = removed;
  const { state } = t;
  const place = cart.restaurant?.name ?? '';
  const budget = state.ledger.maxTotalInr ?? Infinity;
  const minutes = state.ledger.maxEtaMinutes ?? Infinity;
  const course = dishOf(first)?.course;
  const left = new Set(cart.items.map((line) => line.dish_id));
  const here = distinct(
    menu
      .filter((d) => d.safe_for_you && d.is_available && !left.has(d.dish_id))
      .filter((d) => d.estimated_total_inr <= budget && d.eta_minutes <= minutes)
      .sort((a, b) => Number(b.course === course) - Number(a.course === course))
      .map((d) => ({ dish: d, pick: toPick(d, place, first.quantity) })),
    (m) => m.dish.base_name,
  );
  const options = numbered(
    here.map(({ dish, pick }) => ({
      label: `${times(pick.quantity, dish.name)}, ${inr(dish.price_inr)}`,
      say: sayPick(pick),
      pick,
      extra: true as const,
    })),
  );
  return {
    decision: 'refuse',
    reason: 'The new rule makes part of the cart unsafe',
    say:
      `${words} ${say(t, 'Nothing was ordered.', 'Kuch bhi order nahi hua hai.')}` +
      (options.length > 0
        ? ` ${say(t, `From ${place} you could have (prices before GST and fees):`, `${place} se yeh le sakte hain (GST aur fees alag):`)}\n${optionList(options)}`
        : ''),
    options,
    question: { about: options.length > 0 ? 'choice' : 'food' },
  };
}

// ---------- Choosing from what Genie offered ----------

export async function pickOption(t: Turn, option: Option): Promise<Outcome> {
  const { state } = t;
  const { ledger } = state;
  if (option.maxTotalInr !== undefined) ledger.maxTotalInr = option.maxTotalInr;
  if (option.maxEtaMinutes !== undefined) ledger.maxEtaMinutes = option.maxEtaMinutes;
  if (option.restaurantId) {
    ledger.restaurant = option.restaurantId;
    return newRequest(t, 'swap_suggestion');
  }
  const { partySize } = t.reading; // "the second one, for two people"
  return option.pick
    ? propose(t, [{ ...option.pick, quantity: partySize ?? option.pick.quantity }], {
        mode: option.extra ? 'add' : 'swap_suggestion',
      })
    : askFood(t);
}

/** "My usual": what they order most, if it is still safe and the place is open. */
export async function usual(t: Turn): Promise<Outcome> {
  const answer = await call(t, 'list_orders', {});
  if (!answer.ok) return refused(answer);
  const [favourite] = answer.data.usuals;
  const usable = answer.data.usuals.find((u) => u.still_safe && u.orderable);
  if (usable)
    return propose(
      t,
      usable.items.map((i) => ({
        dishId: i.dish_id,
        name: i.name,
        restaurantId: usable.restaurant.restaurant_id,
        restaurant: usable.restaurant.name,
        quantity: i.quantity,
      })),
      {
        mode: 'swap_suggestion',
        reasons: [say(t, 'Here is your usual.', 'Yeh raha aapka usual.')],
      },
    );
  const why = !favourite
    ? say(t, "You don't have a usual order yet.", 'Abhi aapka koi usual order nahi hai.')
    : !favourite.still_safe
      ? say(
          t,
          `Your usual from ${favourite.restaurant.name} no longer fits your diet or allergies, so I won't order it.`,
          `${favourite.restaurant.name} wala usual ab aapki diet ya allergy ke hisaab se safe nahi hai, isliye order nahi karungi.`,
        )
      : say(
          t,
          `Your usual from ${favourite.restaurant.name} isn't available right now.`,
          `${favourite.restaurant.name} wala usual abhi available nahi hai.`,
        );
  return { ...(await askFood(t, why)), reason: 'Your usual is not available' };
}
