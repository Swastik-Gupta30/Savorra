import { CITIES, ENRICHMENT_VERSION } from '@twiggy/domain';
import { eq, getTableColumns, sql, type SQL } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import { readFile } from 'node:fs/promises';
import type { Database } from '../client';
import { cities, datasetMeta, dishes, restaurants } from '../schema';
import { DATASET, buildCatalog, type CatalogReport, type DatasetFiles } from './build';

const DATA_DIR = new URL(`../../../../data/${DATASET}/`, import.meta.url);
const BATCH = 500;

export async function readDataset(dir: URL = DATA_DIR): Promise<DatasetFiles> {
  const read = (file: string) => readFile(new URL(file, dir), 'utf8');
  const [restaurantsJson, restaurantsCsv, dishesJson, dishesCsv] = await Promise.all(
    ['restaurants.json', 'restaurants.csv', 'dishes.json', 'dishes.csv'].map(read),
  );
  return { restaurantsJson, restaurantsCsv, dishesJson, dishesCsv } as DatasetFiles;
}

/** On conflict, overwrite every column that comes from the dataset. */
function overwrite(table: PgTable, except: readonly string[]): Record<string, SQL> {
  return Object.fromEntries(
    Object.entries(getTableColumns(table))
      .filter(([key]) => !except.includes(key))
      .map(([key, column]) => [key, sql.raw(`excluded."${column.name}"`)]),
  );
}

/** Loads the catalog in one transaction. Does nothing if this exact version is already loaded. */
export async function seedCatalog(
  db: Database,
  files: DatasetFiles,
): Promise<{ changed: boolean; report: CatalogReport }> {
  const catalog = buildCatalog(files);
  const meta = {
    dataset: DATASET,
    restaurantsSha256: catalog.hashes.restaurants,
    dishesSha256: catalog.hashes.dishes,
    enrichmentVersion: ENRICHMENT_VERSION,
  };

  const changed = await db.transaction(async (tx) => {
    // Two servers starting together must not seed at the same time.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`seed:${DATASET}`}))`);
    const [current] = await tx.select().from(datasetMeta).where(eq(datasetMeta.dataset, DATASET));
    if (
      current?.restaurantsSha256 === meta.restaurantsSha256 &&
      current.dishesSha256 === meta.dishesSha256 &&
      current.enrichmentVersion === meta.enrichmentVersion
    )
      return false;

    await tx
      .insert(cities)
      .values(
        CITIES.map((c) => ({
          name: c.name,
          aliases: [...c.aliases],
          centerLat: c.center.lat,
          centerLng: c.center.lng,
        })),
      )
      .onConflictDoUpdate({ target: cities.name, set: overwrite(cities, ['name', 'timezone']) });
    await tx
      .insert(restaurants)
      .values(catalog.restaurants)
      .onConflictDoUpdate({ target: restaurants.id, set: overwrite(restaurants, ['id']) });
    for (let i = 0; i < catalog.dishes.length; i += BATCH)
      await tx
        .insert(dishes)
        .values(catalog.dishes.slice(i, i + BATCH))
        .onConflictDoUpdate({ target: dishes.id, set: overwrite(dishes, ['id', 'isAvailable']) });
    await tx
      .insert(datasetMeta)
      .values(meta)
      .onConflictDoUpdate({
        target: datasetMeta.dataset,
        set: overwrite(datasetMeta, ['dataset']),
      });
    return true;
  });
  return { changed, report: catalog.report };
}
