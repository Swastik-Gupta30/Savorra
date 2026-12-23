import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ApiError, api, messageOf } from '../lib/api';
import { ALLERGENS, type Allergen, type Diet } from '../lib/diet';
import { inr } from '../lib/format';
import { Link, navigate, useTitle } from '../lib/router';
import { useSession, type SignUp } from '../lib/session';
import { PRIVACY } from '../lib/privacy';
import type { Tone } from '../tiffin/live';
import { PackingTiffin } from '../tiffin/packing';
import { AllergyChoice, BudgetChoice, DietChoice } from '../ui/choices';
import { Button, Field, Problem } from '../ui/controls';
import { Icon } from '../ui/icons';
import { Sprig, Wordmark } from '../ui/sprig';

const STEPS = ['diet', 'allergies', 'address', 'budget', 'account'] as const;
const COLOURS: Record<(typeof STEPS)[number], Tone> = {
  diet: 'leaf',
  allergies: 'mirch',
  address: 'neel',
  budget: 'haldi',
  account: 'leaf',
};
const EATS: Record<Diet, string> = {
  nonveg: 'everything',
  eggetarian: 'eggetarian',
  veg: 'vegetarian',
  jain: 'jain',
};

/** "no peanuts +2" */
function without(allergens: readonly Allergen[], other: readonly string[]): string {
  const names = ALLERGENS.filter((a) => allergens.includes(a.allergen)).map((a) => a.name);
  const [first, ...more] = [...names.map((name) => name.toLowerCase()), ...other];
  if (!first) return 'no allergies';
  return `no ${first}${more.length > 0 ? ` +${more.length}` : ''}`;
}

/** Food first and the password last: by then the tiffin is worth keeping. */
export function Onboarding() {
  useTitle('Pack your tiffin');
  const { signUp } = useSession();
  const [at, setAt] = useState(0);
  const [cities, setCities] = useState<string[]>([
    'Bengaluru',
    'Mumbai',
    'Delhi',
    'Hyderabad',
    'Pune',
    'Chennai',
  ]);
  const [diet, setDiet] = useState<Diet | null>(null);
  const [allergens, setAllergens] = useState<Allergen[]>([]);
  const [other, setOther] = useState<string[]>([]);
  const [address, setAddress] = useState({ label: 'Home', line1: '', city: '' });
  const [budget, setBudget] = useState<number | null>(null);
  const [person, setPerson] = useState({ display_name: '', email: '', password: '' });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiError | string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const step = STEPS[at] ?? 'diet';

  useEffect(() => {
    api.get<{ name: string }[]>('/cities').then(
      (all) => setCities(all.map((c) => c.name)),
      () => {},
    );
  }, []);
  // Screen readers continue at the new question instead of at a button that has gone.
  useEffect(() => {
    if (at === 0) return;
    heading.current?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }, [at]);

  const next = async (event?: FormEvent) => {
    event?.preventDefault();
    if (at < STEPS.length - 1) return setAt(at + 1);
    if (!diet) return setAt(0);
    setBusy(true);
    setProblem(null);
    const details: SignUp = {
      ...person,
      diet,
      allergens: [...allergens, ...other],
      default_budget_inr: budget,
      address,
    };
    try {
      await signUp(details);
      navigate('/', { replace: true });
    } catch (error) {
      setProblem(error instanceof ApiError ? error : messageOf(error));
      setBusy(false);
    }
  };

  // Each answer is engraved on its own tier. An open question has an empty one.
  const picky = allergens.length + other.length > 0;
  const answers = [
    diet ? EATS[diet] : '',
    at > 1 || picky ? without(allergens, other) : '',
    address.city,
    budget !== null ? inr(budget) : at > 3 ? 'no limit' : '',
  ];
  const back = at === 0 ? undefined : () => setAt(at - 1);
  const shared = { heading, back };
  return (
    <div className="split onboarding">
      <div className={`split-scene tone-${COLOURS[step]}`}>
        <PackingTiffin
          words={answers}
          packed={Math.min(at + 1, 4)}
          lid={step !== 'account' ? 'off' : busy ? 'shut' : 'above'}
          tone={COLOURS[step]}
        />
      </div>
      <main className="split-form">
        <header>
          <Link href="/" aria-label="Twiggy, home">
            <Wordmark />
          </Link>
          <p className="onboarding-progress">
            <Sprig filled={at + 1} />
            <span className="visually-hidden">
              Step {at + 1} of {STEPS.length}
            </span>
          </p>
        </header>

        {step === 'diet' && (
          <Step
            {...shared}
            title="What do you eat?"
            about="Genie never suggests anything else, whoever asks."
          >
            <DietChoice value={diet} onChange={setDiet} />
            <Next onClick={() => void next()} disabled={diet === null} />
          </Step>
        )}
        {step === 'allergies' && (
          <Step
            {...shared}
            title="Anything that must stay off your plate?"
            about="Twiggy blocks these dishes on the server. No chat message can switch that off."
          >
            <AllergyChoice
              value={allergens}
              other={other}
              onChange={setAllergens}
              onOther={setOther}
            />
            <Next onClick={() => void next()}>
              {allergens.length + other.length === 0 ? 'No allergies' : 'Continue'}
            </Next>
          </Step>
        )}
        {step === 'address' && (
          <Step
            {...shared}
            title="Where should it go?"
            about="Twiggy delivers in six cities. This is a demo, so any street will do."
          >
            <form onSubmit={(event) => void next(event)}>
              <fieldset className="cities">
                <legend>City</legend>
                {cities.map((city) => (
                  <label key={city} className="pick">
                    <input
                      type="radio"
                      name="city"
                      required
                      checked={address.city === city}
                      onChange={() => setAddress({ ...address, city })}
                    />
                    {city}
                  </label>
                ))}
              </fieldset>
              <Field
                label="Street address"
                autoComplete="street-address"
                required
                maxLength={120}
                placeholder="12 MG Road"
                value={address.line1}
                onChange={(event) => setAddress({ ...address, line1: event.target.value })}
              />
              <Field
                label="Call it"
                required
                maxLength={30}
                value={address.label}
                onChange={(event) => setAddress({ ...address, label: event.target.value })}
              />
              <Next type="submit" />
            </form>
          </Step>
        )}
        {step === 'budget' && (
          <Step
            {...shared}
            title="What do you usually spend?"
            about="For one order, with GST, delivery and fees. Genie tells you when an order goes above it."
          >
            <BudgetChoice value={budget} onChange={setBudget} />
            <Next onClick={() => void next()}>
              {budget === null ? 'Continue without a limit' : 'Continue'}
            </Next>
          </Step>
        )}
        {step === 'account' && (
          <Step
            {...shared}
            title="Your tiffin is packed"
            about="Last thing: a name for the lid, and a way back in."
          >
            <form onSubmit={(event) => void next(event)}>
              {problem && (
                <Problem>{typeof problem === 'string' ? problem : problem.message}</Problem>
              )}
              <Field
                label="Name"
                autoComplete="given-name"
                required
                maxLength={60}
                value={person.display_name}
                onChange={(event) => setPerson({ ...person, display_name: event.target.value })}
              />
              <Field
                label="Email"
                type="email"
                autoComplete="email"
                required
                value={person.email}
                onChange={(event) => setPerson({ ...person, email: event.target.value })}
              />
              <Field
                label="Password"
                type="password"
                autoComplete="new-password"
                required
                minLength={10}
                maxLength={200}
                hint="At least 10 characters. A short sentence works well."
                value={person.password}
                onChange={(event) => setPerson({ ...person, password: event.target.value })}
              />
              <p className="onboarding-privacy">{PRIVACY}</p>
              <Next type="submit" busy={busy}>
                {busy ? 'Creating your account' : 'Create account'}
              </Next>
            </form>
          </Step>
        )}
        {at === 0 && (
          <p className="onboarding-login">
            Been here before? <Link href="/login">Log in</Link>
          </p>
        )}
      </main>
    </div>
  );
}

function Step({
  title,
  about,
  heading,
  back,
  children,
}: {
  title: string;
  about: string;
  heading: React.RefObject<HTMLHeadingElement | null>;
  back: (() => void) | undefined;
  children: ReactNode;
}) {
  return (
    <section className="onboarding-step">
      {back && (
        <button type="button" className="onboarding-back" onClick={back}>
          <Icon name="back" size={16} /> Back
        </button>
      )}
      <h1 ref={heading} tabIndex={-1}>
        {title}
      </h1>
      <p className="lead">{about}</p>
      {children}
    </section>
  );
}

function Next({ children = 'Continue', ...props }: React.ComponentProps<typeof Button>) {
  return (
    <Button look="primary" className="button-big" {...props}>
      {children}
    </Button>
  );
}
