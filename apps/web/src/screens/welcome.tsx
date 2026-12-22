import { useState, type FormEvent } from 'react';
import { messageOf } from '../lib/api';
import { Link, navigate, useTitle } from '../lib/router';
import { useSession } from '../lib/session';
import { Button, Field, Problem } from '../ui/controls';
import { DishPhoto } from '../ui/food';
import { Wordmark } from '../ui/sprig';

export function Welcome() {
  useTitle('');
  return (
    <div className="welcome">
      <header className="welcome-bar">
        <Wordmark />
        <Link href="/login">Log in</Link>
      </header>
      <main>
        <section className="hero">
          <div className="hero-words">
            <h1>Say what you feel like eating.</h1>
            <p className="lead">
              Genie finds it nearby, checks it against your diet, allergies and budget, and orders
              only when you say yes.
            </p>
            <Link className="button button-primary button-big" href="/start">
              Get started
            </Link>
          </div>
          <div className="hero-photos" aria-hidden="true">
            <DishPhoto name="Veg Thali" large eager />
            <DishPhoto name="Masala Dosa" large eager />
            <DishPhoto name="Gulab Jamun" large eager />
          </div>
        </section>

        <section className="exchange" aria-label="What talking to Genie is like">
          <p className="asked">kuch teekha chahiye, 300 ke andar, 30 min mein</p>
          <p className="exchange-reply">
            Something spicy, under ₹300, within 30 minutes. In English, Hinglish or a bit of both.
            The price you agree to already has GST, delivery and fees in it.
          </p>
          <p className="asked">my cousin gets hives from cashews</p>
          <p className="exchange-reply">
            Then nothing that lists tree nuts gets into your cart. Every dish is checked by code
            against the allergens on its menu, never by a language model's guess.
          </p>
        </section>

        <section className="anywhere">
          <h2>Or order from Claude, Cursor or any assistant you already use.</h2>
          <p>
            Twiggy speaks MCP. Connect an assistant once, and the same diet, the same allergies and
            the same final yes come along.
          </p>
        </section>
      </main>
      <footer className="welcome-foot">
        <p>Twiggy is a demo. No restaurant cooks and no money moves.</p>
        <Link href="/photos">Photo credits</Link>
      </footer>
    </div>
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
      <div className="split-photo">
        <DishPhoto name="Idli Sambar" large eager />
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
