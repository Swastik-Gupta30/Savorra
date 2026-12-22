import type { AddressOut, GuardrailOut, ProfileOut, TokenOut } from '@twiggy/schemas';
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { api, messageOf } from '../lib/api';
import type { Allergen } from '../lib/diet';
import { capital, clockTime, dayOf, listed, readable, toYou } from '../lib/format';
import { Link, navigate, useTitle } from '../lib/router';
import { useAccount, useSession } from '../lib/session';
import { AllergyChoice, BudgetChoice, DietChoice } from '../ui/choices';
import { Button, Confirm, Field, Problem } from '../ui/controls';
import { Icon } from '../ui/icons';

const SECTIONS = [
  ['food', 'What you eat'],
  ['addresses', 'Addresses'],
  ['assistants', 'AI assistants'],
  ['stopped', 'What Twiggy stopped'],
  ['account', 'Account'],
] as const;

export function Settings() {
  useTitle('Settings');
  useEffect(() => {
    document.getElementById(window.location.hash.slice(1))?.scrollIntoView();
  }, []);
  return (
    <div className="settings">
      <nav aria-label="Settings">
        <h1>Settings</h1>
        <ul>
          {SECTIONS.map(([id, name]) => (
            <li key={id}>
              <a href={`#${id}`}>{name}</a>
            </li>
          ))}
        </ul>
      </nav>
      <main>
        <FoodSettings />
        <Addresses />
        <Assistants />
        <Stopped />
        <Account />
      </main>
    </div>
  );
}

function Section({ id, about, children }: { id: string; about: ReactNode; children: ReactNode }) {
  const title = SECTIONS.find(([key]) => key === id)?.[1];
  return (
    <section id={id} aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{title}</h2>
      <p className="section-about">{about}</p>
      {children}
    </section>
  );
}

const STRICTNESS = ['nonveg', 'eggetarian', 'veg', 'jain'];

/** What a change would allow that is blocked today. Those need a second look. */
function loosened(before: ProfileOut, after: ProfileOut): string[] {
  const changes = [
    ...before.allergens.filter((a) => !after.allergens.includes(a)),
    ...before.custom_allergen_terms.filter((t) => !after.custom_allergen_terms.includes(t)),
  ].map((a) => `dishes with ${readable(a)}`);
  if (STRICTNESS.indexOf(after.diet) < STRICTNESS.indexOf(before.diet))
    changes.unshift(after.diet === 'nonveg' ? 'meat and fish' : `food that is not ${before.diet}`);
  return changes;
}

function FoodSettings() {
  const { profile } = useAccount();
  const { setProfile } = useSession();
  const [draft, setDraft] = useState(profile);
  const [asking, setAsking] = useState(false);
  const [state, setState] = useState<'idle' | 'busy' | 'saved'>('idle');
  const [problem, setProblem] = useState<string | null>(null);
  const changed = JSON.stringify(draft) !== JSON.stringify(profile);
  const looser = useMemo(() => loosened(profile, draft), [profile, draft]);
  const change = (patch: Partial<ProfileOut>) => {
    setState('idle');
    setDraft({ ...draft, ...patch });
  };

  const save = async () => {
    setAsking(false);
    setState('busy');
    setProblem(null);
    try {
      const saved = await api.patch<ProfileOut>('/me/profile', draft);
      setProfile(saved);
      setDraft(saved);
      setState('saved');
    } catch (error) {
      setProblem(messageOf(error));
      setState('idle');
    }
  };
  return (
    <Section
      id="food"
      about="These rules hold everywhere: in this app, in Claude and in any other assistant. They can only be changed here."
    >
      <h3>Diet</h3>
      <DietChoice value={draft.diet} onChange={(diet) => change({ diet })} />
      <h3>Allergies</h3>
      <AllergyChoice
        value={draft.allergens}
        other={draft.custom_allergen_terms}
        onChange={(allergens: Allergen[]) => change({ allergens })}
        onOther={(custom_allergen_terms) => change({ custom_allergen_terms })}
      />
      <h3>Usual budget for one order</h3>
      <BudgetChoice
        value={draft.default_budget_inr}
        onChange={(default_budget_inr) => change({ default_budget_inr })}
      />
      {problem && <Problem>{problem}</Problem>}
      <div className={`save-bar ${changed ? 'is-open' : ''}`}>
        <p role="status">{state === 'saved' && !changed ? 'Saved' : ''}</p>
        {changed && (
          <>
            <Button
              look="primary"
              busy={state === 'busy'}
              onClick={() => (looser.length > 0 ? setAsking(true) : void save())}
            >
              Save changes
            </Button>
            <Button look="quiet" onClick={() => setDraft(profile)}>
              Undo
            </Button>
          </>
        )}
      </div>
      <Confirm
        open={asking}
        risky
        title="Allow this again?"
        yes="Yes, allow it"
        onYes={() => void save()}
        onClose={() => setAsking(false)}
      >
        <p>
          Every assistant connected to your account will be able to order {listed(looser)}. If this
          is about an allergy, please be sure.
        </p>
      </Confirm>
    </Section>
  );
}

function Addresses() {
  const { addresses } = useAccount();
  const { reload } = useSession();
  const [adding, setAdding] = useState(false);
  const [cities, setCities] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    api.get<{ name: string }[]>('/cities').then(
      (all) => setCities(all.map((c) => c.name)),
      () => {},
    );
  }, []);
  const change = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setProblem(null);
    try {
      await action();
      await reload();
      setAdding(false);
    } catch (error) {
      setProblem(messageOf(error));
    } finally {
      setBusy(false);
    }
  };
  const add = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void change(() =>
      api.post('/me/addresses', {
        label: form.get('label'),
        line1: form.get('line1'),
        city: form.get('city'),
        is_default: true,
      }),
    );
  };
  return (
    <Section
      id="addresses"
      about="Orders go to the address marked here. Assistants can't add or change one, so nobody can send your food elsewhere."
    >
      {problem && <Problem>{problem}</Problem>}
      <ul className="addresses">
        {addresses.map((address: AddressOut) => (
          <li key={address.address_id} className={address.is_default ? 'is-default' : ''}>
            <Icon name="pin" />
            <p>
              <strong>{address.label}</strong>
              {address.line1}, {address.city}
            </p>
            {address.is_default ? (
              <span className="tag">Delivering here</span>
            ) : (
              <>
                <Button
                  disabled={busy}
                  onClick={() =>
                    void change(() =>
                      api.patch(`/me/addresses/${address.address_id}`, { is_default: true }),
                    )
                  }
                >
                  Deliver here
                </Button>
                <Button
                  look="quiet"
                  disabled={busy}
                  aria-label={`Remove ${address.label}`}
                  onClick={() =>
                    void change(() => api.delete(`/me/addresses/${address.address_id}`))
                  }
                >
                  Remove
                </Button>
              </>
            )}
          </li>
        ))}
      </ul>
      {adding ? (
        <form className="address-form" onSubmit={add}>
          <Field
            label="Call it"
            name="label"
            required
            maxLength={30}
            placeholder="Office"
            autoFocus
          />
          <Field label="Street address" name="line1" required maxLength={120} />
          <div className="field">
            <label htmlFor="new-city">City</label>
            <div className="field-box">
              <select id="new-city" name="city" required defaultValue="">
                <option value="" disabled>
                  Choose a city
                </option>
                {cities.map((city) => (
                  <option key={city}>{city}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="row">
            <Button look="primary" type="submit" busy={busy}>
              Add address
            </Button>
            <Button look="quiet" onClick={() => setAdding(false)}>
              Never mind
            </Button>
          </div>
        </form>
      ) : (
        <Button onClick={() => setAdding(true)}>Add an address</Button>
      )}
    </Section>
  );
}

type NewToken = TokenOut & { token: string; mcp_url: string };

const CLIENTS = [
  {
    name: 'Claude Desktop',
    where:
      'In Claude: Settings, Developer, Edit Config. Paste this, save, and restart Claude. It needs Node.js.',
    text: (url: string, token: string) =>
      JSON.stringify(
        {
          mcpServers: {
            twiggy: {
              command: 'npx',
              args: ['-y', 'mcp-remote@0.19', url, '--header', 'Authorization:${TWIGGY_AUTH}'],
              env: { TWIGGY_AUTH: `Bearer ${token}` },
            },
          },
        },
        null,
        2,
      ),
  },
  {
    name: 'Claude Code',
    where: 'Run this once in a terminal.',
    text: (url: string, token: string) =>
      `claude mcp add --transport http twiggy ${url} --header "Authorization: Bearer ${token}"`,
  },
  {
    name: 'Cursor',
    where: 'Put this in ~/.cursor/mcp.json.',
    text: (url: string, token: string) =>
      JSON.stringify(
        { mcpServers: { twiggy: { url, headers: { Authorization: `Bearer ${token}` } } } },
        null,
        2,
      ),
  },
  {
    name: 'Anything else',
    where: 'Any MCP client that supports Streamable HTTP and a bearer token.',
    text: (url: string, token: string) =>
      `URL      ${url}\nHeader   Authorization: Bearer ${token}`,
  },
];

function Assistants() {
  const [tokens, setTokens] = useState<TokenOut[] | null>(null);
  const [created, setCreated] = useState<NewToken | null>(null);
  const [removing, setRemoving] = useState<TokenOut | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const load = () =>
    api
      .get<TokenOut[]>('/me/tokens')
      .then(setTokens, (error: unknown) => setProblem(messageOf(error)));
  useEffect(() => void load(), []);

  const create = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setProblem(null);
    try {
      setCreated(
        await api.post<NewToken>('/me/tokens', {
          name: form.get('name'),
          ttl_days: Number(form.get('days')),
        }),
      );
      await load();
    } catch (error) {
      setProblem(messageOf(error));
    } finally {
      setBusy(false);
    }
  };
  const revoke = async (token: TokenOut) => {
    setBusy(true);
    try {
      await api.delete(`/me/tokens/${token.token_id}`);
      if (created?.token_id === token.token_id) setCreated(null);
      await load();
    } catch (error) {
      setProblem(messageOf(error));
    } finally {
      setBusy(false);
      setRemoving(null);
    }
  };
  return (
    <Section
      id="assistants"
      about="A key (an MCP bearer token) lets an assistant search, fill your cart and order for you, with your diet and allergies always on. It can't change your settings or your address."
    >
      {problem && <Problem>{problem}</Problem>}
      {created ? (
        <Connect token={created} onDone={() => setCreated(null)} />
      ) : (
        <form className="token-form" onSubmit={(event) => void create(event)}>
          <Field
            label="Which assistant is it for?"
            name="name"
            required
            maxLength={40}
            placeholder="Claude on my laptop"
          />
          <div className="field">
            <label htmlFor="days">Works for</label>
            <div className="field-box">
              <select id="days" name="days" defaultValue="30">
                <option value="7">7 days</option>
                <option value="30">30 days</option>
                <option value="90">90 days</option>
              </select>
            </div>
          </div>
          <Button look="primary" type="submit" busy={busy}>
            Create a key
          </Button>
        </form>
      )}

      {tokens && tokens.length > 0 && (
        <ul className="tokens">
          {tokens.map((token) => (
            <li key={token.token_id}>
              <p>
                <strong>{token.name}</strong>
                <code>{token.display_prefix}…</code>
              </p>
              <span>
                {token.last_used_at
                  ? `Last used ${dayOf(token.last_used_at).toLowerCase()}, ${clockTime(token.last_used_at)}`
                  : 'Not used yet'}
                <small>Until {dayOf(token.expires_at)}</small>
              </span>
              <Button look="quiet" onClick={() => setRemoving(token)}>
                Disconnect
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Confirm
        open={removing !== null}
        title={`Disconnect ${removing?.name ?? ''}?`}
        yes="Disconnect"
        busy={busy}
        onYes={() => removing && void revoke(removing)}
        onClose={() => setRemoving(null)}
      >
        <p>Its key stops working at once. You can connect it again with a new one.</p>
      </Confirm>
    </Section>
  );
}

function Connect({ token, onDone }: { token: NewToken; onDone: () => void }) {
  const [client, setClient] = useState(0);
  const { where, text } = CLIENTS[client] ?? CLIENTS[0]!;
  return (
    <div className="connect">
      <h3>Your key for {token.name}</h3>
      <p>
        <strong>Copy it now.</strong> It is shown only this once, because Twiggy doesn't keep a copy
        it could read.
      </p>
      <CopyBox text={token.token} label="key" />
      <div className="connect-clients" role="tablist" aria-label="Assistant">
        {CLIENTS.map(({ name }, index) => (
          <button
            key={name}
            type="button"
            role="tab"
            id={`client-${index}`}
            aria-selected={client === index}
            aria-controls="client-setup"
            onClick={() => setClient(index)}
          >
            {name}
          </button>
        ))}
      </div>
      <div id="client-setup" role="tabpanel" aria-labelledby={`client-${client}`}>
        <p>{where}</p>
        <CopyBox text={text(token.mcp_url, token.token)} label="setup" />
      </div>
      <Button onClick={onDone}>I've copied it</Button>
    </div>
  );
}

function CopyBox({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2_000);
    } catch {
      // Without clipboard access the text can still be selected by hand.
    }
  };
  return (
    <div className="copy-box">
      <pre tabIndex={0}>{text}</pre>
      <button type="button" onClick={() => void copy()} aria-label={`Copy the ${label}`}>
        <Icon name={copied ? 'check' : 'copy'} size={18} />
        <span aria-live="polite">{copied ? 'Copied' : 'Copy'}</span>
      </button>
    </div>
  );
}

const KINDS: Record<string, string> = {
  ALLERGEN_BLOCK: 'Allergy',
  DIET_BLOCK: 'Diet',
  CLOSED_BLOCK: 'Closed restaurant',
  BUDGET_BLOCK: 'Over budget',
  ETA_BLOCK: 'Too slow',
  ACK_REQUIRED: 'Needed a second yes',
  CONFIRMATION_REJECTED: 'Outdated yes',
};

function Stopped() {
  const [events, setEvents] = useState<GuardrailOut[] | null>(null);
  useEffect(() => {
    api.get<GuardrailOut[]>('/me/guardrail-events?limit=20').then(setEvents, () => setEvents([]));
  }, []);
  return (
    <Section
      id="stopped"
      about="Every time an assistant tried something your rules don't allow, whichever assistant it was."
    >
      {events?.length === 0 && <p>Nothing so far.</p>}
      <ul className="stopped">
        {events?.map((event) => (
          <li key={event.at + event.kind}>
            <strong>{KINDS[event.kind] ?? capital(readable(event.kind))}</strong>
            <p>{toYou(event.details.message)}</p>
            <time dateTime={event.at}>
              {dayOf(event.at)}, {clockTime(event.at)}
            </time>
          </li>
        ))}
      </ul>
    </Section>
  );
}

function Account() {
  const { user } = useAccount();
  const { logOut } = useSession();
  const [problem, setProblem] = useState<string | null>(null);
  const leave = () =>
    logOut().then(
      () => navigate('/'),
      (error: unknown) => setProblem(messageOf(error)),
    );
  return (
    <Section id="account" about={`${user.display_name}, ${user.email ?? 'no email'}`}>
      {problem && <Problem>{problem}</Problem>}
      <div className="row">
        <Button onClick={() => void leave()}>Log out</Button>
        <Link href="/photos">Photo credits</Link>
      </div>
    </Section>
  );
}
