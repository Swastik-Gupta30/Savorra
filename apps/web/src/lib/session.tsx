import type { AccountOut, LoginInput, ProfileOut } from '@twiggy/schemas';
import { createContext, use, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, whenSignedOut } from './api';

interface Session {
  /** Undefined until the server has said who this is, and null for a visitor. */
  account: AccountOut | null | undefined;
  signUp: (details: SignUp) => Promise<void>;
  logIn: (details: LoginInput) => Promise<void>;
  logOut: () => Promise<void>;
  setProfile: (profile: ProfileOut) => void;
  /** Loads the account again after its addresses changed. */
  reload: () => Promise<void>;
}

export interface SignUp {
  email: string;
  password: string;
  display_name: string;
  diet: string;
  allergens: string[];
  default_budget_inr: number | null;
  address: { label: string; line1: string; city: string };
}

const SessionContext = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [account, setAccount] = useState<AccountOut | null>();

  useEffect(() => {
    whenSignedOut(() => setAccount(null));
    api.get<AccountOut>('/auth/me').then(setAccount, () => setAccount(null));
  }, []);

  const session = useMemo<Session>(
    () => ({
      account,
      signUp: async (details) => setAccount(await api.post<AccountOut>('/auth/signup', details)),
      logIn: async (details) => setAccount(await api.post<AccountOut>('/auth/login', details)),
      logOut: async () => {
        await api.post('/auth/logout');
        setAccount(null);
      },
      setProfile: (profile) => setAccount((a) => a && { ...a, profile }),
      reload: async () => setAccount(await api.get<AccountOut>('/auth/me')),
    }),
    [account],
  );
  return <SessionContext value={session}>{children}</SessionContext>;
}

export function useSession(): Session {
  const session = use(SessionContext);
  if (!session) throw new Error('useSession needs a SessionProvider');
  return session;
}

/** For screens that only exist once someone is signed in. */
export function useAccount(): AccountOut {
  const { account } = useSession();
  if (!account) throw new Error('useAccount needs a signed-in user');
  return account;
}
