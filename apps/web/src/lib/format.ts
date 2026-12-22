const whole = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
const exact = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2 });

/** ₹300.60, but ₹343 for whole rupees. */
export const inr = (amount: number): string =>
  `₹${(Number.isInteger(amount) ? whole : exact).format(amount)}`;

export const plural = (n: number, one: string, many = `${one}s`): string =>
  `${n} ${n === 1 ? one : many}`;

export function listed(words: readonly string[], joiner = 'and'): string {
  if (words.length <= 1) return words[0] ?? '';
  return `${words.slice(0, -1).join(', ')} ${joiner} ${words.at(-1)}`;
}

/** "tree_nut" becomes "tree nut". */
export const readable = (code: string): string => code.replaceAll('_', ' ').toLowerCase();

/** The server explains refusals to an assistant, "not safe for this user: contains egg (profile)". */
export const toYou = (message: string): string =>
  message
    .replaceAll('this user', 'you')
    .replace('The user has', 'You have')
    .replace(' (profile)', ', which is on your profile');

export const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

export const clockTime = (iso: string): string =>
  new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });

export function dayOf(iso: string, now = new Date()): string {
  const date = new Date(iso);
  const days = Math.round((startOfDay(now) - startOfDay(date)) / 86_400_000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return date.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'long',
    ...(date.getFullYear() !== now.getFullYear() && { year: 'numeric' }),
  });
}
const startOfDay = (date: Date) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

/** 272 seconds become "4:32". */
export const countdown = (seconds: number): string =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
