import { HANDOVER_MINUTES, rideMinutes } from './eta';

export const ORDER_STATUSES = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'CANCELLED',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

const NEXT = {
  PLACED: 'ACCEPTED',
  ACCEPTED: 'PREPARING',
  PREPARING: 'OUT_FOR_DELIVERY',
  OUT_FOR_DELIVERY: 'DELIVERED',
} as const satisfies Partial<Record<OrderStatus, OrderStatus>>;
type ActiveStatus = keyof typeof NEXT;

const isActive = (status: OrderStatus): status is ActiveStatus => status in NEXT;

export const nextStatus = (status: OrderStatus): OrderStatus | null =>
  isActive(status) ? NEXT[status] : null;

/** Until the kitchen starts. */
export const CANCELLABLE_STATUSES: readonly OrderStatus[] = ['PLACED', 'ACCEPTED'];
export const isCancellable = (status: OrderStatus): boolean =>
  CANCELLABLE_STATUSES.includes(status);

/** Real time never drops below these, so a user always has 75 seconds to cancel. */
const FLOOR_MS: Partial<Record<OrderStatus, number>> = { PLACED: 30_000, ACCEPTED: 45_000 };

export interface OrderTiming {
  etaMinutes: number;
  distanceKm: number;
}

function phaseMinutes(status: ActiveStatus, { etaMinutes, distanceKm }: OrderTiming): number {
  const travel = HANDOVER_MINUTES + rideMinutes(distanceKm);
  switch (status) {
    case 'PLACED':
    case 'ACCEPTED':
      return 1;
    case 'PREPARING':
      return Math.max(etaMinutes - travel - 2, 3);
    case 'OUT_FOR_DELIVERY':
      return travel;
  }
}

function phaseMs(status: ActiveStatus, timing: OrderTiming, timeScale: number): number {
  const scaled = Math.round((phaseMinutes(status, timing) * 60_000) / timeScale);
  return Math.max(scaled, FLOOR_MS[status] ?? 0);
}

/** When an order that entered `status` at `since` moves on. Null once it is finished. */
export function nextTransitionAt(
  status: OrderStatus,
  since: Date,
  timing: OrderTiming,
  timeScale: number,
): Date | null {
  return isActive(status) ? new Date(since.getTime() + phaseMs(status, timing, timeScale)) : null;
}

export interface Transition {
  from: OrderStatus;
  to: OrderStatus;
  at: Date;
}

/**
 * Every step that is due by `now`. Each is timed from the previous step's scheduled time, not
 * from when somebody looked, so an order nobody watched still has a truthful timeline.
 */
export function dueTransitions(
  order: OrderTiming & { status: OrderStatus; nextTransitionAt: Date | null },
  now: Date,
  timeScale: number,
): { transitions: Transition[]; status: OrderStatus; nextTransitionAt: Date | null } {
  const transitions: Transition[] = [];
  let { status, nextTransitionAt: due } = order;
  while (isActive(status) && due !== null && due <= now) {
    const to: OrderStatus = NEXT[status];
    transitions.push({ from: status, to, at: due });
    status = to;
    due = nextTransitionAt(status, due, order, timeScale);
  }
  return { transitions, status, nextTransitionAt: due };
}

/** Delivery minutes left, as the user experiences them (simulated, not wall-clock, minutes). */
export function etaMinutesRemaining(
  order: OrderTiming & { status: OrderStatus; nextTransitionAt: Date | null },
  now: Date,
  timeScale: number,
): number {
  if (!isActive(order.status) || order.nextTransitionAt === null) return 0;
  const left =
    (order.nextTransitionAt.getTime() - now.getTime()) / phaseMs(order.status, order, timeScale);
  let minutes = phaseMinutes(order.status, order) * Math.min(Math.max(left, 0), 1);
  for (let status = NEXT[order.status]; isActive(status); status = NEXT[status])
    minutes += phaseMinutes(status, order);
  return Math.min(Math.ceil(minutes), order.etaMinutes);
}
