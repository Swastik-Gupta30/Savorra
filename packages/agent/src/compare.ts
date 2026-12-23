import { normalizeRequest } from '@twiggy/domain/lexicon';
import type { DishOut } from '@twiggy/schemas';
import { matchesOf, search, toOption, toPick, type Match } from './search';
import { emptyOrder } from './state';
import { call, numbered, optionList, say, type Outcome, type Turn } from './turn';
import { dishFacts } from './words';

const MOST = 4;

interface Criterion {
  asked: RegExp;
  /** The lowest wins. */
  of: (d: DishOut) => number;
  wins: readonly [en: string, hi: string];
  same: readonly [en: string, hi: string];
}

/** What the menus can settle. The first one that was asked about counts. */
const CRITERIA: readonly Criterion[] = [
  {
    asked: /spici(?:er|est)|(?:more|most|zyada|sabse|jyada) (?:spicy|teekha|mirch)/,
    of: (d) => -d.spice_level,
    wins: ['is the spicier one', 'zyada teekha hai'],
    same: ['They are equally spicy', 'Dono barabar teekhe hain'],
  },
  {
    asked: /spicy|teekha|mirch|mild/,
    of: (d) => d.spice_level,
    wins: ['is the milder one', 'kam teekha hai'],
    same: ['They are equally spicy', 'Dono barabar teekhe hain'],
  },
  {
    asked: /cheap|sast[aie]|price|less expensive|kam (?:paise|daam)/,
    of: (d) => d.estimated_total_inr,
    wins: ['is cheaper, with GST and fees', 'GST aur fees ke saath sasta hai'],
    same: ['They cost the same', 'Dono ka daam barabar hai'],
  },
  {
    asked: /fast|quick|soon|jaldi|pehle/,
    of: (d) => d.eta_minutes,
    wins: ['gets to you first', 'pehle pahunchega'],
    same: ['They take equally long', 'Dono mein barabar time lagega'],
  },
  {
    asked: /better|best|rat(?:ed|ing)|accha|behtar|badhiya/,
    of: (d) => -d.rating,
    wins: ['is rated higher', 'ki rating zyada hai'],
    same: ['They are rated the same', 'Dono ki rating barabar hai'],
  },
];

/** The dishes the question names, or else the ones Genie just offered. */
async function candidates(t: Turn): Promise<Match[]> {
  const { reading, state } = t;
  const found: Match[] = [];
  const add = (match: Match | undefined) => {
    if (match && !found.some((m) => m.dish.dish_id === match.dish.dish_id)) found.push(match);
  };
  if (reading.dishes.length > 1) {
    const { diet, avoid } = state.ledger;
    for (const dish of reading.dishes.slice(0, MOST)) {
      const ledger = { ...emptyOrder(), diet, avoid, dishes: [dish] };
      const answer = await search(t, ledger);
      if (answer.ok) add(matchesOf(t, answer.data, ledger)[0]);
    }
    return found.length === Math.min(reading.dishes.length, MOST) ? found : [];
  }
  if (reading.dishes.length === 1) return []; // "is the dosa spicier than a curry?"
  const offered = [...state.proposal, ...state.options.flatMap((o) => o.pick ?? [])];
  for (const pick of offered.slice(0, MOST)) {
    const menu = await call(t, 'get_menu', { restaurant_id: pick.restaurantId });
    const dish = menu.ok ? menu.data.items.find((d) => d.dish_id === pick.dishId) : undefined;
    if (dish) add({ dish, pick: toPick(dish, pick.restaurant, pick.quantity) });
  }
  return found;
}

/**
 * "Dosa or idli, which is less spicy?" The menus know, so this costs no quota and can't be guessed
 * wrong. Null if there is nothing to compare, or if only a language model could say. With `anyway`
 * it lists the facts even then.
 */
export async function compare(t: Turn, anyway = false): Promise<Outcome | null> {
  const asked = normalizeRequest(t.message);
  const criterion = CRITERIA.find((c) => c.asked.test(asked));
  if (!criterion && !anyway) return null;
  const dishes = await candidates(t);
  if (dishes.length < 2) return null;
  const options = numbered(
    dishes.map((m) =>
      toOption(
        m,
        {},
        ` (${dishFacts(m.dish, t.state.language === 'hinglish')}, ★${m.dish.rating})`,
      ),
    ),
  );
  return {
    decision: 'answer',
    reason: 'You compared dishes, and the menus have the answer',
    say: [
      criterion
        ? verdict(t, criterion, dishes)
        : say(
            t,
            "The menus don't say that, but this is what they do say:",
            'Menu mein yeh nahi likha, par itna pata hai:',
          ),
      `${optionList(options)}\n`,
      say(t, 'Which one would you like?', 'Kaunsa chahiye?'),
    ].join('\n'),
    options,
    question: { about: 'choice' },
  };
}

function verdict(t: Turn, { of, wins, same }: Criterion, dishes: readonly Match[]): string {
  const best = Math.min(...dishes.map((m) => of(m.dish)));
  const winners = dishes.filter((m) => of(m.dish) === best);
  if (winners.length === dishes.length) return `${say(t, ...same)}.`;
  const [first] = winners;
  return `**${first?.pick.name}** ${say(t, ...wins)}.`;
}
