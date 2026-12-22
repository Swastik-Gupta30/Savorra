// Vercel runs this on every deployment. It writes Vercel's Build Output format
// (https://vercel.com/docs/build-output-api/v3): the web app as static files, and the server as
// one function in Singapore, next to the database.
import { execSync } from 'node:child_process';
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';

const run = (command, env = {}) =>
  execSync(command, { stdio: 'inherit', env: { ...process.env, ...env } });

run('pnpm build');

const output = '.vercel/output';
const server = `${output}/functions/server.func`;
rmSync(output, { recursive: true, force: true });
mkdirSync(server, { recursive: true });
cpSync('apps/web/dist', `${output}/static`, { recursive: true });
cpSync('apps/server/dist/vercel.js', `${server}/index.js`);
cpSync('apps/server/dist/vercel.js.map', `${server}/vercel.js.map`);

const writeJson = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2));
writeJson(`${server}/package.json`, { type: 'module' });
writeJson(`${server}/.vc-config.json`, {
  runtime: 'nodejs22.x',
  handler: 'index.js',
  launcherType: 'Nodejs',
  shouldAddHelpers: false,
  shouldAddSourcemapSupport: true,
  supportsResponseStreaming: true,
  maxDuration: 300,
  regions: ['sin1'],
});
writeJson(`${output}/config.json`, {
  version: 3,
  routes: [
    { src: '^/(?:api|mcp|healthz|readyz)(?:/.*)?$', dest: '/server' },
    {
      // Pages only: the API sets its own headers.
      src: '^/(?!(?:api|mcp|healthz|readyz)(?:/|$)).*$',
      headers: {
        'Content-Security-Policy':
          "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; " +
          "object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'no-referrer',
      },
      continue: true,
    },
    { handle: 'filesystem' },
    { src: '^/assets/.*$', status: 404 },
    // MCP clients look for sign-in settings here. A web page would confuse them.
    { src: '^/\\.well-known/.*$', status: 404 },
    { src: '^/.*$', dest: '/index.html' }, // the web app does its own routing
    // Only for files that exist, so a missing one is never remembered. Names in /assets change with
    // their content; names in /food don't.
    { handle: 'hit' },
    {
      src: '^/assets/.*$',
      headers: { 'Cache-Control': 'public, max-age=31536000, immutable' },
      continue: true,
    },
    {
      src: '^/food/.*$',
      headers: { 'Cache-Control': 'public, max-age=604800' },
      continue: true,
    },
  ],
});

// Only production changes the production database. Both steps are safe to repeat.
const database = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL;
if (process.env.VERCEL_ENV !== 'production') {
  console.log('Not a production build: the database was left alone.');
} else if (database) {
  run('pnpm db:seed', { DATABASE_URL: database });
} else {
  console.warn('No DATABASE_URL yet. Connect the Neon database to this project, then redeploy.');
}
