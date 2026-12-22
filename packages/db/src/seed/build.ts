import {
  ALLERGENS,
  VEG_TYPES,
  allergenExposure,
  enrichDish,
  findCity,
  isOvernight,
  parseOpeningHours,
  rupeesToPaise,
  sanitizeDescription,
} from '@twiggy/domain';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { dishes, restaurants } from '../schema';
import { parseCsv } from './csv';

export const DATASET = 'twiggy_genie_v1';

const rating = z.number().min(0).max(5);

const restaurantRow = z.strictObject({
  id: z.string().regex(/^R\d{3}$/),
  name: z.string().min(1),
  city: z.string().refine((c) => findCity(c)?.name === c, 'Unknown city'),
  cuisine: z.string().min(1),
  description: z.string().min(1),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  rating,
  open_hours: z.string(),
  is_open: z.boolean(),
  price_band: z.int().min(1).max(4),
});

const dishRow = z.strictObject({
  id: z.string().regex(/^D\d{4}$/),
  restaurant_id: z.string(),
  name: z.string().min(1),
  veg_type: z.enum(VEG_TYPES),
  jain_friendly: z.boolean(),
  spice_level: z.int().min(0).max(5), // the README says 1 to 5, but 430 dishes have 0
  allergens: z.array(z.enum(ALLERGENS)),
  price: z.number().positive(),
  prep_minutes: z.int().min(1).max(120),
  rating,
});

export interface DatasetFiles {
  restaurantsJson: string;
  restaurantsCsv: string;
  dishesJson: string;
  dishesCsv: string;
}

export interface Catalog {
  restaurants: (typeof restaurants.$inferInsert)[];
  dishes: (typeof dishes.$inferInsert)[];
  hashes: { restaurants: string; dishes: string };
  report: CatalogReport;
}

export interface CatalogReport {
  restaurants: number;
  dishes: number;
  closed: number;
  overnight: number;
  flagged: string[];
}

/** What twiggy_genie_v1 must contain. Any difference means the data or our rules changed. */
export const EXPECTED: CatalogReport = {
  restaurants: 120,
  dishes: 3000,
  closed: 9,
  overnight: 12,
  flagged: ['R007', 'R023', 'R041', 'R058', 'R077', 'R096', 'R111', 'R118'],
};

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
const pythonBoolean = (value: boolean) => (value ? 'True' : 'False');

function assertCsvMatches(name: string, rows: readonly object[], csv: string): void {
  const asCsv = (value: unknown): string => {
    if (typeof value === 'boolean') return pythonBoolean(value);
    return Array.isArray(value) ? value.join(';') : String(value);
  };
  const fromCsv = parseCsv(csv);
  if (fromCsv.length !== rows.length) throw new Error(`${name}: CSV and JSON row counts differ`);
  rows.forEach((row, i) => {
    for (const [key, value] of Object.entries(row)) {
      const other = fromCsv[i]?.[key];
      const same = typeof value === 'number' ? Number(other) === value : other === asCsv(value);
      if (!same) throw new Error(`${name}: CSV and JSON differ at row ${i + 1}, column ${key}`);
    }
  });
}

/** Validates, sanitizes and enriches the dataset. Pure, so it can be tested without a database. */
export function buildCatalog(files: DatasetFiles, expected: CatalogReport = EXPECTED): Catalog {
  const rawRestaurants = z.array(restaurantRow).parse(JSON.parse(files.restaurantsJson));
  const rawDishes = z.array(dishRow).parse(JSON.parse(files.dishesJson));
  assertCsvMatches('restaurants', rawRestaurants, files.restaurantsCsv);
  assertCsvMatches('dishes', rawDishes, files.dishesCsv);

  const hashes = { restaurants: sha256(files.restaurantsJson), dishes: sha256(files.dishesJson) };

  const dishRows = rawDishes.map((d) => ({
    id: d.id,
    restaurantId: d.restaurant_id,
    name: d.name,
    vegType: d.veg_type,
    jainFriendly: d.jain_friendly,
    spiceLevel: d.spice_level,
    allergens: d.allergens,
    pricePaise: rupeesToPaise(d.price),
    prepMinutes: d.prep_minutes,
    rating: d.rating,
    ...enrichDish(d.name, d.allergens),
  }));
  const menus = Map.groupBy(dishRows, (d) => d.restaurantId);

  const restaurantRows = rawRestaurants.map((r) => {
    const menu = menus.get(r.id);
    if (!menu) throw new Error(`${r.id} has no dishes`);
    const { safe, flags } = sanitizeDescription(
      r.description,
      `${r.cuisine} restaurant in ${r.city}.`,
    );
    if (flags.length === 0 && safe !== r.description)
      throw new Error(`${r.id}: the sanitizer changed a harmless description`);
    const [opensAt, closesAt] = r.open_hours.split('-') as [string, string];
    return {
      id: r.id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      descriptionRaw: r.description,
      descriptionSafe: safe,
      contentFlags: flags.map((f) => `injection:${f}`),
      lat: r.lat,
      lng: r.lng,
      rating: r.rating,
      openHours: r.open_hours,
      opensAt,
      closesAt,
      isOpen: r.is_open,
      priceBand: r.price_band,
      allergenExposure: allergenExposure(menu),
      sourceSha256: hashes.restaurants,
    };
  });
  if (menus.size !== restaurantRows.length) throw new Error('Some dishes have no restaurant');

  const report: CatalogReport = {
    restaurants: restaurantRows.length,
    dishes: dishRows.length,
    closed: restaurantRows.filter((r) => !r.isOpen).length,
    overnight: restaurantRows.filter((r) => isOvernight(parseOpeningHours(r.openHours))).length,
    flagged: restaurantRows.filter((r) => r.contentFlags.length > 0).map((r) => r.id),
  };
  if (JSON.stringify(report) !== JSON.stringify(expected))
    throw new Error(
      `Unexpected dataset contents.\nExpected ${JSON.stringify(expected)}\nGot      ${JSON.stringify(report)}`,
    );

  return { restaurants: restaurantRows, dishes: dishRows, hashes, report };
}
