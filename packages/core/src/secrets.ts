import { createHash, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import type { TokenKind } from './context';

export const sha256 = (text: string): Buffer => createHash('sha256').update(text).digest();

const PREFIX: Record<TokenKind, string> = {
  session: 'tw_ses_',
  pat: 'tw_pat_',
  eval: 'tw_eval_',
  agent: 'tw_agent_',
};
const secret = () => randomBytes(32).toString('base64url');

/** 256 random bits. Only the hash is stored, so a database leak reveals no tokens. */
export function newToken(kind: TokenKind) {
  const token = PREFIX[kind] + secret();
  return {
    token,
    hash: sha256(token),
    displayPrefix: `${token.slice(0, PREFIX[kind].length + 4)}…`,
  };
}

export const isToken = (text: string) => /^tw_(?:ses|pat|eval|agent)_[\w-]{43}$/.test(text);

export const newConfirmationId = () => `cnf_${secret()}`;
export const isConfirmationId = (text: string) => /^cnf_[\w-]{43}$/.test(text);

/** "TW-8F3K2Q". No I, L, O or U, so codes can be read aloud. Lookups are always per user. */
export function newOrderCode(): string {
  const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  return `TW-${Array.from({ length: 6 }, () => alphabet[randomInt(alphabet.length)]).join('')}`;
}

// scrypt is built into Node, so there is no native module to ship. The settings are OWASP's.
const COST = { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };

const derive = (password: string, salt: Buffer): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    scrypt(password.normalize('NFKC'), salt, 32, COST, (error, key) =>
      error ? reject(error) : resolve(key),
    );
  });

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt);
  return `scrypt$${salt.toString('base64url')}$${key.toString('base64url')}`;
}

const NO_USER = `scrypt$${'A'.repeat(22)}$${'A'.repeat(43)}`;

/** Takes as long for an unknown user (null) as for a wrong password. */
export async function verifyPassword(password: string, stored: string | null): Promise<boolean> {
  const [, salt = '', key = ''] = (stored ?? NO_USER).split('$');
  const actual = await derive(password, Buffer.from(salt, 'base64url'));
  return timingSafeEqual(actual, Buffer.from(key, 'base64url')) && stored !== null;
}
