const TILES = ['tone-haldi', 'tone-mirch', 'tone-neel', 'tone-leaf', 'tone-kraft'] as const;

/** The colours of a row of dishes, so neighbours never match. */
export const toneAt = (index: number): string => TILES[index % TILES.length] ?? TILES[0];
