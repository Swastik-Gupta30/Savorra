import { build } from 'esbuild';

// Workspace packages export TypeScript source, so the server ships as one bundled file:
// server.js to run anywhere, vercel.js as the Vercel function.
await build({
  entryPoints: { server: 'src/main.ts', vercel: 'src/vercel.ts' },
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  sourcemap: true,
  logLevel: 'info',
  // Bundled CommonJS dependencies (such as Express) still call require().
  banner: {
    js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
  },
});
