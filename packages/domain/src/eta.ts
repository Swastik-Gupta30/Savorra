export const HANDOVER_MINUTES = 3;

export interface EtaBreakdown {
  prepMinutes: number;
  handoverMinutes: number;
  rideMinutes: number;
  distanceKm: number;
}

/** 2.5 minutes per road km (24 km/h), rounded up. Integer math avoids 13.000000000000002 → 14. */
export function rideMinutes(distanceKm: number): number {
  return Math.ceil((Math.round(distanceKm * 100) * 25) / 1000);
}

/** Dishes cook in parallel, so an order takes as long as its slowest dish. */
export function computeEta(
  prepMinutes: readonly number[],
  distanceKm: number,
): { etaMinutes: number; breakdown: EtaBreakdown } {
  if (prepMinutes.length === 0) throw new RangeError('An ETA needs at least one dish');
  const breakdown = {
    prepMinutes: Math.max(...prepMinutes),
    handoverMinutes: HANDOVER_MINUTES,
    rideMinutes: rideMinutes(distanceKm),
    distanceKm,
  };
  return {
    etaMinutes: breakdown.prepMinutes + breakdown.handoverMinutes + breakdown.rideMinutes,
    breakdown,
  };
}
