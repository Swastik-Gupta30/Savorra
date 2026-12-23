import { readFileSync, writeFileSync } from 'node:fs';
import { format } from 'prettier';
import { TASKS, runTask, toMarkdown, type SavedCase } from '../../packages/evals/src/index';

// Puts the results of the last full run into the README and docs/EVAL_RESULTS.md:
//   pnpm eval:report                                 with the ordering tasks run on the local server
//   pnpm eval:report https://savorra-sand.vercel.app   or on the live site
// A second argument is a remark to print below the results.
const [baseUrl = 'http://localhost:3000', remark] = process.argv.slice(2);
const saved = JSON.parse(readFileSync('reports/eval.json', 'utf8')) as {
  info: Parameters<typeof toMarkdown>[0];
  cases: SavedCase[];
};

const START = '<!-- EVAL:START -->';
const END = '<!-- EVAL:END -->';
const readme = readFileSync('README.md', 'utf8');
if (!readme.includes(START) || !readme.includes(END))
  throw new Error(`The README has no ${START} and ${END}`);

const tasks: SavedCase[] = [];
for (const task of TASKS) {
  const started = performance.now();
  let problem: string | null = null;
  let calls = 0;
  try {
    calls = await runTask(task, baseUrl);
  } catch (error) {
    problem = (error as Error).message.split('\n')[0] ?? 'failed';
  }
  const ms = Math.round(performance.now() - started);
  tasks.push({
    id: task.id,
    suite: 'mcp',
    title: task.request,
    kind: undefined,
    passed: problem === null,
    problem,
    violations: [],
    // The whole task counts as one turn: an assistant without a chat has no replies to time.
    turns: [
      {
        said: task.request,
        replied: '',
        decision: 'act',
        tools: Array.from({ length: calls }, () => ({ name: 'tool' })),
        ms,
      },
    ],
    llm: [],
    outOfQuota: false,
  });
}

const cases = [...saved.cases, ...tasks];
const alone = JSON.parse(readFileSync('reports/eval-no-model.json', 'utf8')).cases as SavedCase[];
const summary = [
  toMarkdown(saved.info, cases),
  '',
  withoutModel(alone),
  ...(remark ? ['', remark] : []),
].join('\n');
const block = `${START}\n\n${summary}\n\nEvery conversation is in [EVAL_RESULTS.md](docs/EVAL_RESULTS.md), and what failures led to is in the [eval log](docs/EVAL_LOG.md).\n\n${END}`;
const next = readme.replace(new RegExp(`${START}[^]*${END}`), () => block);
writeFileSync('README.md', await format(next, { parser: 'markdown' }));

/** What the parser and templates manage when Groq's free quota is used up. */
function withoutModel(all: SavedCase[]): string {
  const passed = (suite: string) => {
    const own = all.filter((c) => c.suite === suite);
    return `${own.filter((c) => c.passed).length} of ${own.length}`;
  };
  const broken = all.flatMap((c) => c.violations).length;
  return `**Without any language model**, which is what users get when the free quota runs out, the same conversations give ${passed('intents')} sample requests, ${passed('scenarios')} scripted conversations and ${passed('phrasings')} with unplanned wording, with ${broken} constraint violations.`;
}

const cell = (text: string) => text.replaceAll('|', '\\|').replaceAll('\n', ' ');
const rows = saved.cases.map((c) => {
  const tools = c.turns.reduce((n, t) => n + t.tools.length, 0);
  const slowest = Math.max(...c.turns.map((t) => t.ms));
  const result = c.passed
    ? 'pass'
    : `**fail**: ${c.problem ?? c.violations.map((v) => v.kind).join(', ')}`;
  return `| ${c.id} | ${cell(c.title)} | ${cell(result)} | ${c.turns.length} | ${tools} | ${c.llm.length} | ${(slowest / 1000).toFixed(1)} s |`;
});
const talks = saved.cases.map((c) =>
  [
    `### ${c.id}: ${c.title}`,
    '',
    ...c.turns.flatMap((t) => [
      `**User:** ${t.said}`,
      '',
      `**Genie** (${t.decision}, ${(t.ms / 1000).toFixed(1)} s):`,
      '',
      ...t.replied.split('\n').map((line) => `> ${line}`),
      '',
    ]),
  ].join('\n'),
);
writeFileSync(
  'docs/EVAL_RESULTS.md',
  `# Eval results in full

Written by \`pnpm eval:report\` from the run of ${saved.info.date} at commit \`${saved.info.commit}\`. How it works: [EVALUATION_PLAN.md](EVALUATION_PLAN.md).

| Case | Request | Result | Messages | Tool calls | LLM calls | Slowest reply |
|---|---|---|---|---|---|---|
${rows.join('\n')}

## Conversations

${talks.join('\n')}`,
);
console.log(summary);
if (tasks.some((t) => !t.passed)) process.exitCode = 1;
