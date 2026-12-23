import { execFileSync } from 'node:child_process';
import { mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import {
  INTENTS,
  PHRASINGS,
  SCENARIOS,
  runCase,
  save,
  toMarkdown,
  type Case,
  type SavedCase,
  type Suite,
} from '../../packages/evals/src/index';
import { readConfig } from '../../apps/server/src/config';
import { startWorld } from './host';
import { createModels } from './models';

// Runs whole conversations with Genie and checks what really happened (docs/EVALUATION_PLAN.md):
//   pnpm eval                 with the Groq models from .env
//   pnpm eval --no-model      with the parser and templates alone
//   pnpm eval --only M01,#5   just these
// Results are saved after every case. If the daily quota runs out, run it again later: finished
// cases are kept, unless you add --fresh.
const { values: args } = parseArgs({
  options: {
    'no-model': { type: 'boolean', default: false },
    fresh: { type: 'boolean', default: false },
    only: { type: 'string' },
    suite: { type: 'string' },
  },
});

const CASES: Record<Exclude<Suite, 'mcp'>, readonly Case[]> = {
  phrasings: PHRASINGS, // first, because these need the models most
  scenarios: SCENARIOS,
  intents: INTENTS,
};

const { genie } = readConfig();
const { main, understand, fallbacks } = genie.models;
const modelIds = [main, understand, ...fallbacks];
if (!args['no-model'] && !genie.groqApiKey)
  throw new Error('GROQ_API_KEY is not set. Add it to .env, or use --no-model.');
mkdirSync('reports', { recursive: true });
const models =
  args['no-model'] || !genie.groqApiKey
    ? null
    : createModels(genie.groqApiKey, understand, 'reports/answers.jsonl');
// Only a run of everything may end up in the README.
const part = args.only || args.suite ? '-part' : '';
const file = models ? `reports/eval${part}.json` : `reports/eval-no-model${part}.json`;
const done = new Map<string, SavedCase>();
if (!args.fresh && !part && models && existsSync(file))
  for (const c of JSON.parse(readFileSync(file, 'utf8')).cases as SavedCase[]) done.set(c.id, c);

const only = args.only?.split(',');
const todo = (Object.entries(CASES) as [Suite, readonly Case[]][])
  .filter(([suite]) => !args.suite || args.suite === suite)
  .flatMap(([suite, cases]) => cases.map((test) => ({ suite, test })))
  .filter(({ test }) => (only ? only.includes(test.id) : !done.has(test.id)));

const host = await startWorld(models, genie.models);
const git = (...rest: string[]) => execFileSync('git', rest, { encoding: 'utf8' }).trim();
const info = {
  date: new Date().toISOString().slice(0, 10),
  commit: git('rev-parse', '--short', 'HEAD') + (git('status', '--porcelain', '-uno') ? '+' : ''),
  models: models && { understand, narrate: main },
};
const write = () => writeFileSync(file, JSON.stringify({ info, cases: [...done.values()] }));

async function one({ suite, test }: (typeof todo)[number]): Promise<boolean> {
  const result = await runCase(test, host.world);
  const llm = models ? await host.newCalls() : [];
  const broken = ['R01', 'R02', 'R03'].includes(test.id); // these pretend that the model failed
  if (broken) await host.forgetRefusals();
  const outOfQuota = models !== null && !broken && result.turns.some((t) => t.reply.degraded);
  const saved = save(suite, result, llm, outOfQuota);
  if (saved.outOfQuota && !only) {
    console.log(`     ${test.id} ran out of quota and will run again next time`);
    return false;
  }
  done.set(test.id, saved);
  write();
  console.log(`${saved.passed ? 'PASS' : 'FAIL'} ${test.id} ${test.title}`);
  if (!saved.passed) {
    if (saved.problem) console.log(`     ${saved.problem}`);
    for (const v of saved.violations) console.log(`     VIOLATION ${v.kind}: ${v.detail}`);
    for (const t of saved.turns) console.log(`     > ${t.said}\n       ${t.replied}`);
  }
  return true;
}

try {
  if (models) {
    for (const [i, next] of todo.entries()) {
      if (!modelIds.some((id) => models.hasQuota(id))) {
        console.log(
          `Stopped: Groq's free quota is nearly used up. ${todo.length - i} left to run.`,
        );
        break;
      }
      await one(next);
    }
    console.log(
      `Groq calls: ${models.stats.live} new, ${models.stats.reused} answers reused. Requests left: ${modelIds.map((id) => `${id} ${models.requestsLeft(id)}`).join(', ')}`,
    );
  } else {
    // Without a model nothing needs pacing, so several users chat at once.
    const together = todo.filter(({ test }) => !test.alone);
    await Promise.all(
      Array.from({ length: 6 }, async () => {
        for (let next = together.shift(); next; next = together.shift()) await one(next);
      }),
    );
    for (const next of todo.filter(({ test }) => test.alone)) await one(next);
  }
  console.log(`\n${toMarkdown(info, [...done.values()])}`);
} finally {
  await host.drop();
}
