import { useState, type FormEvent } from 'react';
import { Bill } from '../cart/bill';
import { messageOf } from '../lib/api';
import { inr } from '../lib/format';
import { Link, navigate, useTitle } from '../lib/router';
import { SAMPLES } from '../lib/samples';
import { useSession } from '../lib/session';
import { PackingTiffin } from '../tiffin/packing';
import { Story } from '../tiffin/story';
import { Button, CopyBox, Field, Problem } from '../ui/controls';
import { Katori } from '../ui/katori';
import { Wordmark } from '../ui/sprig';
import { Tiffin } from '../ui/steel';

const billOf = ({ item, gst, delivery, platform, total }: (typeof SAMPLES)[number]) => ({
  item_total_inr: item,
  gst_inr: gst,
  delivery_fee_inr: delivery,
  platform_fee_inr: platform,
  total_inr: total,
});

export function Welcome() {
  useTitle('');
  const [sample] = SAMPLES;
  return (
    <div className="welcome">
      <main>
        <Story>
          <header className="welcome-bar">
            <Wordmark />
            <nav aria-label="Main">
              <a href="#try">Try it</a>
              <a href="#assistants">Your assistant</a>
              <Link href="/login">Log in</Link>
            </nav>
          </header>
          <div className="panel panel-hero">
            <h1>Say what you feel like eating.</h1>
            <div className="hero-foot">
              <p className="lead">
                Genie packs it to your rules and shuts the lid only when you say yes.
              </p>
              <Link className="button button-primary button-big" href="/start">
                Get started
              </Link>
            </div>
          </div>
          <div className="panel">
            <h2>Ask the way you talk.</h2>
            <p className="lead">
              “kuch teekha chahiye, 300 ke andar, 30 min mein” is a complete order.
            </p>
            <p className="fact">
              <b>157</b> nut-free spicy dishes in Bengaluru to choose from.
            </p>
          </div>
          <div className="panel">
            <h2>Cashews don’t get in.</h2>
            <p className="lead">
              Tell Twiggy once. The server refuses every dish that lists tree nuts, whatever anyone
              types later.
            </p>
            <p className="fact">
              <b>32</b> dishes near you list them. None can reach your cart.
            </p>
          </div>
          <div className="panel">
            <h2>The last price is the first price.</h2>
            <p className="lead">GST, delivery and fees are in before you decide.</p>
            <div className="fact">{sample && <Bill bill={billOf(sample)} />}</div>
          </div>
          <div className="panel">
            <h2>Nothing moves until “haan”.</h2>
            <p className="lead">
              No yes, no order. Not from Genie, and not from any other assistant you connect.
            </p>
            <p className="fact">A yes counts once, for this cart, at this price.</p>
          </div>
          <div className="panel panel-last">
            <h2>Packed. 29 minutes to your door.</h2>
            <p className="lead">
              Urban Junction 109 cooks for 12, the ride is 14, and 3 go on handing it over.
            </p>
          </div>
        </Story>

        <SampleOrder />

        <section className="anywhere tone-mirch" id="assistants">
          <div>
            <h2>Order from Claude, Cursor or any assistant you already use.</h2>
            <p className="lead">
              Twiggy speaks MCP. Connect an assistant once, and the same diet, the same allergies
              and the same final yes come along.
            </p>
            <CopyBox text={`${window.location.origin}/mcp`} label="address" />
          </div>
          <Tiffin tiers={['Claude', 'Cursor', 'VS Code', 'your own']} />
        </section>
      </main>
      <footer className="welcome-foot tone-mirch">
        <Wordmark />
        <p>Twiggy is a demo. No restaurant cooks and no money moves.</p>
      </footer>
    </div>
  );
}

/** One order from start to finish, with nothing to sign up for. */
function SampleOrder() {
  const [index, setIndex] = useState(0);
  const [ordered, setOrdered] = useState(false);
  const sample = SAMPLES[index];
  if (!sample) return null;
  return (
    <section className="sample" id="try">
      <div className="sample-talk">
        <h2>Pack one yourself.</h2>
        <fieldset className="picks">
          <legend className="visually-hidden">Try a request</legend>
          {SAMPLES.map(({ short }, i) => (
            <label key={short} className="pick">
              <input
                type="radio"
                name="sample"
                checked={i === index}
                onChange={() => {
                  setIndex(i);
                  setOrdered(false);
                }}
              />
              {short}
            </label>
          ))}
        </fieldset>
        <div key={sample.short} className="sample-chat" aria-live="polite">
          <p className="asked">{sample.say}</p>
          <ol className="tiers">
            {sample.checks.map(([title, result]) => (
              <li key={title} className="step is-done">
                <span className="step-title">{title}</span>
                <span className="step-result">{result}</span>
              </li>
            ))}
          </ol>
          <p className="reply">
            {sample.dish} from {sample.place}, at your door in about {sample.minutes} minutes for{' '}
            {inr(sample.total)}. {ordered ? '' : 'Say haan and it is packed.'}
          </p>
          {ordered && (
            <>
              <p className="asked">haan</p>
              <p className="reply">
                Packed. That was a sample, so no kitchen has heard about it. Yours takes a minute to
                set up.
              </p>
            </>
          )}
        </div>
      </div>
      <div className="sample-side tone-leaf">
        <div className="sample-dish">
          <Katori name={sample.dish} />
          <div>
            <h3>{sample.dish}</h3>
            <p>
              {sample.place}, about {sample.minutes} min
            </p>
          </div>
        </div>
        <Tiffin
          key={`${index} ${ordered}`}
          tiers={[sample.dish, ordered ? 'haan' : inr(sample.total)]}
          lid={ordered ? 'shut' : 'open'}
          closing={ordered}
        />
        <Bill bill={billOf(sample)} />
        {ordered ? (
          <Link className="button button-primary button-big" href="/start">
            Order a real one
          </Link>
        ) : (
          <Button look="primary" className="button-big" onClick={() => setOrdered(true)}>
            Haan, pack it
          </Button>
        )}
      </div>
    </section>
  );
}

export function Login() {
  useTitle('Log in');
  const { logIn } = useSession();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setProblem(null);
    try {
      await logIn({ email: String(form.get('email')), password: String(form.get('password')) });
      navigate('/', { replace: true });
    } catch (error) {
      setProblem(messageOf(error));
      setBusy(false);
    }
  };
  return (
    <div className="split">
      <div className="split-scene tone-haldi">
        <PackingTiffin words={GREETING} packed={4} lid="shut" tone="haldi" />
      </div>
      <main className="split-form">
        <Link href="/" aria-label="Twiggy, home">
          <Wordmark />
        </Link>
        <form onSubmit={(event) => void submit(event)}>
          <h1>Welcome back</h1>
          {problem && <Problem>{problem}</Problem>}
          <Field label="Email" name="email" type="email" autoComplete="email" required autoFocus />
          <Field
            label="Password"
            name="password"
            type="password"
            autoComplete="current-password"
            required
          />
          <Button look="primary" type="submit" className="button-big" busy={busy}>
            {busy ? 'Logging in' : 'Log in'}
          </Button>
          <p>
            New here? <Link href="/start">Create an account</Link>
          </p>
        </form>
      </main>
    </div>
  );
}
/** Engraved from the bottom tier up. */
const GREETING = ['lagi?', 'bhookh', 'back.', 'welcome'];
