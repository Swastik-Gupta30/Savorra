import { connect, runMigrations } from './client';
import { readDataset, seedCatalog } from './seed';

const command = process.argv[2];
if (command !== 'migrate' && command !== 'seed') {
  console.error('Usage: cli.ts migrate|seed');
  process.exit(1);
}

const { db, close } = connect();
try {
  await runMigrations(db);
  console.log('Migrations are up to date.');
  if (command === 'seed') {
    const { changed, report } = await seedCatalog(db, await readDataset());
    console.log(changed ? 'Dataset loaded.' : 'Dataset already up to date.');
    console.log(
      `${report.restaurants} restaurants (${report.closed} closed, ${report.overnight} overnight), ` +
        `${report.dishes} dishes, injections removed from ${report.flagged.join(', ')}.`,
    );
  }
} finally {
  await close();
}
