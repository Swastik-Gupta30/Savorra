// The tiffin's measurements. Apart from the scene, so pages can use them without loading it.
export const TIERS = 4;
export const TIER_HEIGHT = 0.8;
export const STACKED = TIER_HEIGHT - 0.012;
export const LID_CLOSED = TIERS * STACKED + 0.02;
/** Where a tier sits when the tiffin is shut. Tier 0 is the top one. */
export const tierClosed = (index: number): number => (TIERS - 1 - index) * STACKED;
