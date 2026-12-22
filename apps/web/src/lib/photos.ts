import credits from './photos.json';

export interface Credit {
  dish: string;
  artist: string;
  licence: string;
  licenceUrl: string;
  page: string;
}
const CREDITS: Readonly<Record<string, Credit>> = credits;

const slug = (name: string) => name.toLowerCase().replaceAll(' ', '-');

/** "Pav Bhaji (Special) from Urban Junction 109" is a photo of pav bhaji. */
export function photoOf(name: string): { small: string; large: string } | null {
  const dish = slug(name.replace(/ (?:\(|from ).*$/, ''));
  if (!(dish in CREDITS)) return null;
  return { small: `/food/${dish}-small.webp`, large: `/food/${dish}.webp` };
}

export const allCredits = Object.values(CREDITS);
