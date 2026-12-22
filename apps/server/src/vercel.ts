import { connect } from '@twiggy/db';
import { attachDatabasePool } from '@vercel/functions';
import { createApp } from './app';
import { readConfig } from './config';

// Vercel suspends idle instances, so connections are closed soon after their last use.
const { db, pool } = connect(undefined, { max: 5, idleTimeoutMillis: 5000 });
attachDatabasePool(pool);

/** Vercel calls this with every request to /api, /mcp and the health checks. */
export default createApp({ db, config: readConfig() });
