import { TwiggyError, createServices } from '@twiggy/core';
import type { Database } from '@twiggy/db';
import express, { type Express } from 'express';
import { createApi } from './api';
import type { ServerConfig } from './config';
import { errorHandler, securityHeaders } from './http';
import { createMcp } from './mcp';

export interface AppDeps {
  db: Database;
  config: ServerConfig;
  /** Tests pass their own clock. */
  now?: () => Date;
}

export function createApp({ db, config, now = () => new Date() }: AppDeps): Express {
  const services = createServices({ db, now, config: config.core });
  const app = express();
  app.disable('x-powered-by');
  app.use(securityHeaders);

  app.get('/healthz', (_req, res) => {
    res.json({ status: 'ok' });
  });
  app.get('/readyz', async (_req, res) => {
    const { ready, ...status } = await services.catalog
      .status()
      .catch(() => ({ ready: false, db: 'unreachable' }));
    res.status(ready ? 200 : 503).json({ status: ready ? 'ok' : 'not ready', ...status });
  });

  // Any content type is read as JSON. Ignoring a body sent without the header would silently
  // drop what was in it, such as an allergy.
  app.use('/api', express.json({ limit: '32kb', type: () => true }), createApi(services, config));

  app.use('/mcp', createMcp(services, config));

  app.use((req) => {
    throw new TwiggyError('NOT_FOUND', `There is nothing at ${req.method} ${req.path}.`);
  });
  app.use(errorHandler);
  return app;
}
