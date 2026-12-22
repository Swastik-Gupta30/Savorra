import { useEffect } from 'react';
import { toYou } from './lib/format';
import { GenieProvider } from './lib/genie';
import { KitchenProvider, useKitchen } from './lib/kitchen';
import { Link, navigate, usePath } from './lib/router';
import { useAccount, useSession } from './lib/session';
import { Login, Welcome } from './screens/welcome';
import { Onboarding } from './screens/onboarding';
import { Orders } from './screens/orders';
import { Photos } from './screens/photos';
import { Settings } from './screens/settings';
import { Table } from './screens/table';
import { Track } from './screens/track';
import { Icon } from './ui/icons';
import { SafetyNet } from './ui/safety-net';
import { Wordmark } from './ui/sprig';

export function App() {
  const path = usePath();
  const { account } = useSession();
  if (path === '/photos') return <Photos />;
  if (account === undefined) return <div className="page-loading is-full" aria-busy="true" />;
  if (account === null) {
    if (path === '/login') return <Login />;
    if (path === '/start') return <Onboarding />;
    return path === '/' ? <Welcome /> : <GoTo path="/login" />;
  }
  return (
    <KitchenProvider key={account.user.user_id}>
      <GenieProvider>
        <a className="skip" href="#content">
          Skip to content
        </a>
        <Masthead path={path} />
        <div id="content" className="content">
          <SafetyNet key={path}>
            <Screen path={path} />
          </SafetyNet>
        </div>
        <StoppedNotice />
      </GenieProvider>
    </KitchenProvider>
  );
}

function Screen({ path }: { path: string }) {
  const order = /^\/orders\/([\w-]+)$/.exec(path)?.[1];
  if (order) return <Track key={order} code={order} />;
  if (path === '/orders') return <Orders />;
  if (path === '/settings') return <Settings />;
  if (path === '/') return <Table />;
  if (path === '/login' || path === '/start') return <GoTo path="/" />;
  return (
    <main className="page">
      <h1>There is nothing on this page</h1>
      <p className="lead">The link may be old, or mistyped.</p>
      <Link className="button button-primary" href="/">
        Back to Genie
      </Link>
    </main>
  );
}

function GoTo({ path }: { path: string }) {
  useEffect(() => navigate(path, { replace: true }), [path]);
  return null;
}

const PAGES = [
  ['/', 'Genie'],
  ['/orders', 'Orders'],
  ['/settings', 'Settings'],
] as const;

function Masthead({ path }: { path: string }) {
  const { addresses } = useAccount();
  const home = addresses.find((address) => address.is_default);
  return (
    <header className="masthead">
      <Link href="/" aria-label="Twiggy, home">
        <Wordmark />
      </Link>
      <nav aria-label="Main">
        {PAGES.map(([href, name]) => (
          <Link
            key={href}
            href={href}
            aria-current={
              path === href || (href !== '/' && path.startsWith(`${href}/`)) ? 'page' : undefined
            }
          >
            {name}
          </Link>
        ))}
      </nav>
      {home && (
        <Link className="masthead-address" href="/settings#addresses">
          <Icon name="pin" size={16} />
          {home.label}, {home.city}
        </Link>
      )}
    </header>
  );
}

/** Appears when a rule stopped something, also when another assistant tried it. */
function StoppedNotice() {
  const { stopped } = useKitchen();
  const isSafety = stopped?.kind === 'ALLERGEN_BLOCK' || stopped?.kind === 'DIET_BLOCK';
  return (
    <div className="notice" role="status">
      {stopped && isSafety && (
        <p key={stopped.at}>
          <Icon name="stop" />
          <span>
            <strong>Twiggy stopped that.</strong> {toYou(stopped.details.message)}
          </span>
        </p>
      )}
    </div>
  );
}
