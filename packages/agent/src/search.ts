import { MEAL_COURSES, type DishOut } from '@twiggy/schemas';
import { anyFood, type Ledger, type Option, type Pick } from './state';
import type { Answer, Input, Output } from './tools';
import { call, numbered, optionList, priced, say, sayPick, type Outcome, type Turn } from './turn';
import { describeFood, inr, listed, readable } from './words';

export const MAX_QUANTITY = 20;
const MAX_OPTIONS = 3;
type Found = Output<'search_restaurants'>;

export interface Match {
  dish: DishOut;
  pick: Pick;
}

export const toPick = (d: DishOut, restaurant: string, quantity: number): Pick => ({
  dishId: d.dish_id,
  name: d.name,
  restaurantId: d.restaurant_id,
  restaurant,
  quantity,
});

/** Turns everything the user asked for into one search. */
export function search(
  t: Turn,
  ledger: Ledger = t.state.ledger,
  extra: Input<'search_restaurants'> = {},
): Promise<Answer<'search_restaurants'>> {
  const query = [
    ledger.nonVeg ? 'non veg' : '',
    ledger.dishes.map((d) => d.query).join(' and '),
    ledger.restaurant ? `from ${ledger.restaurant}` : '',
  ]
    .filter(Boolean)
    .join(' ');
  const list = <T>(values: T[]) => (values.length > 0 ? values : undefined);
  const given = {
    query: query === '' ? undefined : query.slice(0, 200),
    cuisine: list(ledger.cuisines),
    course: list(ledger.courses),
    tags: list(ledger.tags),
    spice_min: ledger.spiceMin ?? undefined,
    spice_max: ledger.spiceMax ?? undefined,
    quantity: ledger.quantity ?? undefined,
    sort: ledger.cheapest ? ('price' as const) : ledger.quick ? ('eta' as const) : undefined,
    limit: 10,
    ...extra,
  };
  const input = Object.fromEntries(Object.entries(given).filter(([, v]) => v !== undefined));
  return call(t, 'search_restaurants', input, ledger);
}

/** The dishes a search found, best first, without those already turned down. */
export function matchesOf(t: Turn, found: Found, ledger: Ledger = t.state.ledger): Match[] {
  const { state, reading } = t;
  const seen = [...state.seen, ...state.proposal.map((p) => p.dishId)];
  const here = new Set(reading.elsewhere ? state.proposal.map((p) => p.restaurantId) : []);
  return found.results
    .filter((r) => !ledger.notCuisines.includes(r.cuisine) && !here.has(r.restaurant_id))
    .flatMap((place) =>
      place.matching_dishes.map((dish) => ({
        dish,
        pick: toPick(dish, place.name, ledger.quantity ?? 1),
      })),
    )
    .filter(
      ({ dish }) =>
        !reading.another ||
        ![dish.dish_id, sameDish(dish), ledger.dishes.length === 0 ? dish.base_name : ''].some(
          (key) => seen.includes(key),
        ),
    );
}

/** The user left the food to Genie: they named no dish, kind of food, restaurant or order of preference. */
export const isOpen = (l: Ledger): boolean =>
  l.dishes.length + l.cuisines.length + l.courses.length + l.tags.length === 0 &&
  l.restaurant === null &&
  l.spiceMin === null &&
  l.spiceMax === null &&
  !(l.nonVeg || l.quick || l.cheapest);

export const fitsMeal = (t: Turn, { course }: { course: DishOut['course'] }): boolean =>
  MEAL_COURSES[t.meal].includes(course);

/** A dish in any size, at one restaurant. */
const sameDish = (d: DishOut) => `${d.restaurant_id} ${d.base_name}`;
export const markSeen = (t: Turn, d: DishOut): void => {
  t.state.seen.push(d.dish_id, d.base_name, sameDish(d));
};

/** The first few that are really different choices. */
export function distinct(
  matches: readonly Match[],
  by: (m: Match) => string,
  count = MAX_OPTIONS,
  skip: readonly string[] = [],
): Match[] {
  const taken = new Set(skip);
  const out: Match[] = [];
  for (const match of matches) {
    const key = by(match);
    if (out.length === count) break;
    if (!taken.has(key)) out.push(match);
    taken.add(key);
  }
  return out;
}

export const toOption = (
  { dish, pick }: Match,
  more: Partial<Option> = {},
  note = '',
): Omit<Option, 'n'> => ({
  label: priced(pick, dish.estimated_total_inr, dish.eta_minutes) + note,
  say: sayPick(pick),
  pick,
  ...more,
});

// ---------- When nothing fits ----------

/** The same request with less of the food part, nearest first: "egg fried rice" → "fried rice". */
function relaxed(ledger: Ledger): Ledger[] {
  const out: Ledger[] = [];
  const dish = ledger.dishes[0]?.query.split(' ') ?? [];
  if (dish.length > 2)
    out.push({ ...ledger, dishes: [{ query: dish.slice(1).join(' '), quantity: null }] });
  if (dish.length > 1)
    for (const word of [dish.at(-1), dish[0]])
      if (word) out.push({ ...ledger, dishes: [{ query: word, quantity: null }] });
  return [...out, { ...ledger, ...anyFood(), spiceMin: null, spiceMax: null }];
}

/** Up to three safe dishes like the one that can't be had, within the same budget and time. */
async function similar(t: Turn, ledger: Ledger): Promise<Match[]> {
  const found: Match[] = [];
  for (const wider of relaxed({ ...ledger, restaurant: null }).slice(-3)) {
    const answer = await search(t, wider);
    if (answer.ok) found.push(...matchesOf(t, answer.data, wider));
    const options = distinct(found, (m) => m.dish.base_name);
    if (options.length >= 2) return options;
  }
  return distinct(found, (m) => m.dish.base_name);
}

/** The closest dish that breaks a limit the user set, so they can decide whether to move it. */
async function nearMiss(
  t: Turn,
  ledger: Ledger,
): Promise<{ text: string; option: Omit<Option, 'n'> } | null> {
  const { maxTotalInr, maxEtaMinutes, spiceMin, spiceMax } = ledger;
  const food = describeFood(ledger);
  const tries: [Partial<Ledger>, 'price' | 'eta'][] = [];
  if (maxTotalInr !== null) tries.push([{ maxTotalInr: null }, 'price']);
  if (maxEtaMinutes !== null) tries.push([{ maxEtaMinutes: null }, 'eta']);
  if (tries.length === 2) tries.push([{ maxTotalInr: null, maxEtaMinutes: null }, 'price']);
  const anySpice = { spiceMin: null, spiceMax: null };
  if (spiceMin !== null || spiceMax !== null)
    tries.push(
      [anySpice, 'price'],
      [{ ...anySpice, maxTotalInr: null, maxEtaMinutes: null }, 'price'],
    );
  for (const [without, sort] of tries) {
    const answer = await search(t, { ...ledger, ...without }, { sort, limit: 1 });
    const [best] = answer.ok ? matchesOf(t, answer.data, ledger) : [];
    if (!best) continue;
    const { estimated_total_inr: total, eta_minutes: eta, spice_level: spice } = best.dish;
    const dish = sayPick(best.pick);
    const over = maxTotalInr !== null && total > maxTotalInr ? total - maxTotalInr : 0;
    const late = maxEtaMinutes !== null && eta > maxEtaMinutes;
    const text = [
      (spice < (spiceMin ?? 0) || spice > (spiceMax ?? 5)) &&
        say(
          t,
          `The closest is ${dish}, but its spice level is ${spice} out of 5.`,
          `Sabse kareeb ${dish} hai, par uska spice level 5 mein se ${spice} hai.`,
        ),
      over > 0 &&
        say(
          t,
          `The cheapest ${food} I can get you is ${dish}: ${inr(total)} with GST and fees, which is ${inr(Number(over.toFixed(2)))} over your ${inr(maxTotalInr ?? 0)}.`,
          `Sabse sasta ${food} hai ${dish}: GST aur fees ke saath ${inr(total)}, yaani aapke ${inr(maxTotalInr ?? 0)} se ${inr(Number(over.toFixed(2)))} zyada.`,
        ),
      late &&
        say(
          t,
          `The fastest ${food} is ${dish}, in about ${eta} min. You asked for ${maxEtaMinutes} min.`,
          `Sabse jaldi ${food} ${dish} se aayega, lagbhag ${eta} min mein. Aapne ${maxEtaMinutes} min kaha tha.`,
        ),
    ]
      .filter(Boolean)
      .join(' ');
    return {
      text,
      option: toOption(best, {
        ...(over > 0 && { maxTotalInr: Math.ceil(total) }),
        ...(late && { maxEtaMinutes: eta }),
      }),
    };
  }
  return null;
}

/** "contains shellfish (profile), not jain (profile)" → "contains shellfish and is not jain" */
export const plainReason = (reason: string): string =>
  listed(
    reason
      .replaceAll(/ \((?:profile|request)\)/g, '')
      .split(', ')
      .map((part) => readable(part.replace(/^not /, 'is not ').replace('jain', 'Jain'))),
  );

/**
 * Explains why the request can't be met and offers the nearest things that can. Nothing goes in
 * the cart: a substitute is the user's choice to make.
 */
export async function nothingFits(t: Turn, found: Found): Promise<Outcome> {
  const { ledger } = t.state;
  const food = describeFood(ledger);
  const [blocked] = found.blocked_matches;
  const city = found.deliver_to.city;

  const others = await similar(t, ledger);
  const near =
    (blocked ? null : await nearMiss(t, ledger)) ??
    // Nothing at all fits the limits, so show what the nearest thing to them is.
    (others.length === 0 ? await nearMiss(t, { ...ledger, ...anyFood() }) : null);
  const options = numbered([
    ...(near ? [near.option] : []),
    ...others
      .filter((m) => m.pick.dishId !== near?.option.pick?.dishId)
      .slice(0, near ? 2 : MAX_OPTIONS)
      .map((m) => toOption(m)),
  ]);
  const gap = blocked
    ? say(
        t,
        `I can't offer you ${food}: ${blocked.name} ${plainReason(blocked.reason)}, and nothing else that matches is safe for you either.`,
        `${food} aapke liye safe nahi hai: ${blocked.name} ${plainReason(blocked.reason)}. Isliye maine kuch add nahi kiya.`,
      )
    : near && others.length > 0
      ? ''
      : ledger.restaurant
        ? say(
            t,
            `I couldn't find ${food} at that restaurant${limitsText(ledger)}.`,
            `Us restaurant mein ${food} nahi mila${limitsText(ledger)}.`,
          )
        : say(
            t,
            `No open place that delivers to you in ${city} has ${food}${limitsText(ledger)}.`,
            `${city} mein abhi koi bhi khula restaurant ${food} deliver nahi karta${limitsText(ledger)}.`,
          );
  const why = [gap, near?.text].filter(Boolean).join(' ');
  const offer =
    options.length > 0
      ? options.length > 1
        ? say(t, 'Would one of these do?', 'Inme se kuch chalega?')
        : say(t, 'Would you like it?', 'Yeh chalega?')
      : say(t, 'Would you like to change something?', 'Kya kuch badalna chahenge?');
  return {
    decision: 'refuse',
    reason: blocked
      ? `Every match is unsafe for you: ${plainReason(blocked.reason)}`
      : near
        ? 'Nothing fits your limits'
        : `Nobody nearby has ${food}`,
    say: [why, options.length > 0 ? `${offer}\n${optionList(options)}` : offer].join(' '),
    facts: {
      situation: blocked
        ? 'The dish asked for is unsafe for this customer, so it was refused.'
        : 'Nothing matches the request. Nothing was added to the cart.',
      customer_said: t.message,
      asked_for: food,
      why,
      safe_options: options.map((o) => `${o.n}. ${o.label}`),
    },
    mustSay: options.flatMap((o) => (o.pick ? [o.pick.name] : [])),
    options,
    question: { about: options.length > 0 ? 'choice' : 'food' },
  };
}

function limitsText({ maxTotalInr, maxEtaMinutes }: Ledger): string {
  const limits = [
    maxTotalInr === null ? '' : `under ${inr(maxTotalInr)}`,
    maxEtaMinutes === null ? '' : `within ${maxEtaMinutes} min`,
  ].filter(Boolean);
  return limits.length > 0 ? ` ${limits.join(' ')}` : '';
}

/** What the user wanted can't be had right now, such as from a closed place: offers others. */
export async function offerOthers(t: Turn, why: string, mustSay: string[] = []): Promise<Outcome> {
  const others = await similar(t, t.state.ledger);
  const options = numbered(others.map((m) => toOption(m)));
  const offer =
    options.length > 0
      ? `${say(t, 'You could have one of these instead:', 'Iski jagah yeh le sakte hain:')}\n${optionList(options)}`
      : say(t, 'What else would you like?', 'Aur kya chahiye?');
  return {
    decision: 'refuse',
    reason: why,
    say: `${why} ${offer}`,
    facts: {
      situation: 'What the customer asked for is not available. Nothing was ordered.',
      customer_said: t.message,
      why,
      other_options: options.map((o) => `${o.n}. ${o.label}`),
    },
    mustSay: [...mustSay, ...options.flatMap((o) => (o.pick ? [o.pick.name] : []))],
    options,
    question: { about: options.length > 0 ? 'choice' : 'food' },
  };
}

export function closedPlace(t: Turn, name: string): Promise<Outcome> {
  t.state.ledger.restaurant = null;
  return offerOthers(t, say(t, `${name} is closed right now.`, `${name} abhi band hai.`), [name]);
}

/** No restaurant has exactly that name. Many differ only by number, so Genie never guesses. */
export function askWhichRestaurant(t: Turn, found: Found): Outcome {
  const { city } = found.deliver_to;
  const wanted = t.state.ledger.restaurant ?? '';
  // It leads nowhere, so it must not narrow down whatever the user asks for next.
  t.state.ledger.restaurant = null;
  // Say the name the way the user typed it.
  const typed =
    new RegExp(wanted.replaceAll(/[^\p{L}\p{N}]+/gu, '[^\\p{L}\\p{N}]+'), 'iu').exec(
      t.message,
    )?.[0] ?? wanted;
  const elsewhere = found.name_matches.find((m) => m.exact && m.city !== city);
  const options = numbered(
    found.name_matches
      .filter((m) => m.orderable)
      .slice(0, MAX_OPTIONS)
      .map((m) => ({ label: m.name, say: `order from ${m.name}`, restaurantId: m.restaurant_id })),
  );
  const why = elsewhere
    ? say(
        t,
        `${elsewhere.name} is in ${elsewhere.city} and can't deliver to ${city}.`,
        `${elsewhere.name} ${elsewhere.city} mein hai aur ${city} mein deliver nahi karta.`,
      )
    : say(t, `I couldn't find ${typed} in ${city}.`, `Mujhe ${city} mein ${typed} nahi mila.`);
  const which = say(
    t,
    `Did you mean ${listed(
      options.map((o) => o.label),
      'or',
    )}?`,
    `Kya aapka matlab ${listed(
      options.map((o) => o.label),
      'ya',
    )} tha?`,
  );
  return {
    decision: 'clarify',
    reason: `No restaurant here is called ${typed}`,
    say: `${why} ${options.length > 0 ? which : say(t, 'What would you like to eat?', 'Aap kya khana chahenge?')}`,
    options,
    question: { about: options.length > 0 ? 'choice' : 'food' },
  };
}
