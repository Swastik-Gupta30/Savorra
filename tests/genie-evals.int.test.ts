import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { INTENTS, SCENARIOS, runCase, type Case } from '../packages/evals/src/index';
import { startWorld, type Host } from './evals/host';

// The 40 sample requests and 36 scripted conversations of `pnpm eval`, without a language model.
// The independent oracle decides what is right, so the results here never depend on Groq.
let host: Host;
beforeAll(async () => {
  host = await startWorld(null, []);
});
afterAll(() => host?.drop());

const cases = [...INTENTS, ...SCENARIOS];
const passes = async (test: Case) =>
  expect(await runCase(test, host.world)).toMatchObject({ problem: null, violations: [] });

describe('Genie without a language model', () => {
  it.concurrent.each(cases.filter((c) => !c.alone))('$id: $title', passes);
});

// These change prices or close restaurants, so nothing else may run next to them.
describe('Genie when things change under its feet', () => {
  it.each(cases.filter((c) => c.alone))('$id: $title', passes);
});
