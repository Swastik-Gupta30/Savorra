import type { OrderOut } from '@twiggy/schemas';

export type Status = OrderOut['status'];

export const STAGES = [
  { status: 'PLACED', name: 'Order placed', headline: 'Waiting for the kitchen' },
  { status: 'ACCEPTED', name: 'Accepted', headline: 'The kitchen said yes' },
  { status: 'PREPARING', name: 'Cooking', headline: 'On the stove' },
  { status: 'OUT_FOR_DELIVERY', name: 'On the way', headline: 'On the way to you' },
  { status: 'DELIVERED', name: 'Delivered', headline: 'Delivered' },
] as const satisfies { status: Status; name: string; headline: string }[];

export const headline = (status: Status): string =>
  STAGES.find((s) => s.status === status)?.headline ?? 'Cancelled';

export const stageIndex = (status: Status): number =>
  STAGES.findIndex((stage) => stage.status === status);

/** The colour an order's page turns: green, then the stove, the road at dusk, and the door. */
export function toneOf(status: Status): string {
  if (status === 'PREPARING') return 'tone-mirch';
  if (status === 'OUT_FOR_DELIVERY') return 'tone-neel';
  if (status === 'DELIVERED') return 'tone-haldi';
  return status === 'CANCELLED' ? 'tone-kraft' : 'tone-leaf';
}

/** How far the current stage has got, from 0 to 1. */
export function stageProgress(order: OrderOut, now: number): number {
  const since = Date.parse(order.timeline.at(-1)?.at ?? order.placed_at);
  const until = Date.parse(order.next_status_at ?? '');
  if (Number.isNaN(until)) return 1;
  return Math.min(Math.max((now - since) / (until - since), 0), 1);
}

/** Where the rider is on the road, from the kitchen (0) to the door (1). */
export function rideProgress(order: OrderOut, now: number): number {
  if (order.status === 'DELIVERED') return 1;
  return order.status === 'OUT_FOR_DELIVERY' ? stageProgress(order, now) : 0;
}

/** Seconds in which the order can still be cancelled. */
export function cancelSeconds(order: OrderOut, now: number): number {
  if (!order.cancellable || !order.next_status_at) return 0;
  return Math.max(0, (Date.parse(order.next_status_at) - now) / 1000);
}
