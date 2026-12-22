import { connect } from '@twiggy/db';
import { createApp } from './app';
import { readConfig } from './config';

const config = readConfig();
const { db, close } = connect();

const server = createApp({ db, config }).listen(config.port, (error) => {
  if (error) throw error;
  console.log(`Twiggy server listening on port ${config.port}`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => server.close(() => void close()));
}
