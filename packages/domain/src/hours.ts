export interface OpeningHours {
  /** Minutes after midnight, IST. */
  opensAt: number;
  closesAt: number;
}

const HOURS = /^([01]\d|2[0-3]):([0-5]\d)-([01]\d|2[0-3]):([0-5]\d)$/;
const IST_OFFSET_MINUTES = 330;

/** Parses "11:00-23:00". A closing time before the opening time means it closes after midnight. */
export function parseOpeningHours(text: string): OpeningHours {
  const match = HOURS.exec(text);
  if (!match) throw new Error(`Invalid opening hours: ${JSON.stringify(text)}`);
  const [openH, openM, closeH, closeM] = match.slice(1).map(Number) as [
    number,
    number,
    number,
    number,
  ];
  return { opensAt: openH * 60 + openM, closesAt: closeH * 60 + closeM };
}

export function isOvernight({ opensAt, closesAt }: OpeningHours): boolean {
  return closesAt < opensAt;
}

export function isOpenBySchedule(hours: OpeningHours, at: Date): boolean {
  const now = (at.getUTCHours() * 60 + at.getUTCMinutes() + IST_OFFSET_MINUTES) % 1440;
  return isOvernight(hours)
    ? now >= hours.opensAt || now < hours.closesAt
    : now >= hours.opensAt && now < hours.closesAt;
}

/** `is_open` is the hard gate. Opening hours only matter when `enforceSchedule` is on. */
export function acceptsOrders(
  restaurant: { isOpen: boolean; hours: OpeningHours },
  options: { at: Date; enforceSchedule: boolean },
): boolean {
  if (!restaurant.isOpen) return false;
  return !options.enforceSchedule || isOpenBySchedule(restaurant.hours, options.at);
}
