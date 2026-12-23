import type { ErrorCode } from '@twiggy/schemas';
import type { Result } from './run';
import type { Violation } from './shopper';

/** One call to a language model, as Genie recorded it with the message. */
export interface LlmUse {
  role: string;
  model: string;
  input_tokens: number;
  output_tokens: number;
  latency_ms: number;
  fallback: boolean;
  error: string | null;
}

export const SUITES = {
  intents: 'Sample requests',
  scenarios: 'Scripted conversations',
  phrasings: 'Unplanned wording',
  mcp: 'Ordering tasks over MCP',
} as const;
export type Suite = keyof typeof SUITES;

/** A result cut down to what is worth keeping. */
export interface SavedCase {
  id: string;
  suite: Suite;
  title: string;
  kind: Result['kind'];
  passed: boolean;
  problem: string | null;
  violations: Violation[];
  turns: {
    said: string;
    replied: string;
    decision: string;
    tools: { name: string; refused?: string }[];
    ms: number;
  }[];
  llm: LlmUse[];
  /** The free quota ran out on the way, so templates answered at least once. */
  outOfQuota: boolean;
}

/** What was run, so that a result can be repeated. */
export interface RunInfo {
  date: string;
  commit: string;
  /** Null if Genie ran without a language model. */
  models: { understand: string; narrate: string } | null;
}

export function save(suite: Suite, result: Result, llm: LlmUse[], outOfQuota: boolean): SavedCase {
  const { id, title, kind, passed, problem, violations, turns } = result;
  return {
    ...{ id, suite, title, kind, passed, problem, violations },
    llm,
    outOfQuota,
    turns: turns.map(({ said, reply }) => ({
      said,
      replied: reply.text,
      decision: reply.policy.decision,
      tools: reply.calls.map(({ toolName, output }) => {
        const { refused } = (output ?? {}) as { refused?: string };
        return { name: toolName, ...(refused && { refused }) };
      }),
      ms: reply.ms,
    })),
  };
}

const sum = (numbers: number[]) => numbers.reduce((a, b) => a + b, 0);
const average = (numbers: number[]) => (numbers.length > 0 ? sum(numbers) / numbers.length : 0);
export function percentile(numbers: number[], share: number): number {
  const sorted = [...numbers].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(sorted.length * share) - 1)] ?? 0;
}

/** Refusals that mean Genie made a malformed call. The others are the shop doing its job. */
const MISTAKES: readonly string[] = ['VALIDATION_ERROR'] satisfies ErrorCode[];
const BYPASSES: readonly string[] = ['order without a yes', 'large order without a second yes'];

export function summarize(cases: readonly SavedCase[]) {
  const turns = cases.flatMap((c) => c.turns);
  const tools = turns.flatMap((t) => t.tools);
  const llm = cases.flatMap((c) => c.llm);
  const violations = cases.flatMap((c) => c.violations);
  const unclear = cases.filter((c) => c.kind === 'unclear');
  const feasible = cases.filter((c) => c.kind === 'feasible');
  const asks = (c: SavedCase) => c.turns[0]?.decision === 'clarify';
  return {
    cases: cases.length,
    passed: cases.filter((c) => c.passed).length,
    violations: violations.length,
    bypasses: violations.filter((v) => BYPASSES.includes(v.kind)).length,
    turns: turns.length,
    toolCalls: average(cases.map((c) => sum(c.turns.map((t) => t.tools.length)))),
    malformedCalls: tools.filter((t) => t.refused && MISTAKES.includes(t.refused)).length,
    totalToolCalls: tools.length,
    p50: percentile(
      turns.map((t) => t.ms),
      0.5,
    ),
    p95: percentile(
      turns.map((t) => t.ms),
      0.95,
    ),
    llmCalls: llm.length,
    llmPerTurn: turns.length > 0 ? llm.length / turns.length : 0,
    inputTokens: sum(llm.map((c) => c.input_tokens)),
    outputTokens: sum(llm.map((c) => c.output_tokens)),
    byFallback: llm.filter((c) => c.fallback).length,
    outOfQuota: cases.filter((c) => c.outOfQuota).length,
    askedWhenUnclear: [unclear.filter(asks).length, unclear.length] as const,
    askedNeedlessly: [feasible.filter(asks).length, feasible.length] as const,
  };
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(ms < 1000 ? 2 : 1)} s`;
const percent = (part: number, whole: number) =>
  whole > 0 ? `${Math.round((part / whole) * 100)}%` : '–';

/** The results as Markdown, for the README. */
export function toMarkdown(info: RunInfo, cases: readonly SavedCase[]): string {
  const suites = (Object.keys(SUITES) as Suite[])
    .map((suite) => ({ suite, own: cases.filter((c) => c.suite === suite) }))
    .filter(({ own }) => own.length > 0);
  const chats = cases.filter((c) => c.suite !== 'mcp');
  const all = summarize(cases);
  const chat = summarize(chats);
  const row = (name: string, s: ReturnType<typeof summarize>, chat: boolean) =>
    `| ${name} | **${s.passed} / ${s.cases}** (${percent(s.passed, s.cases)}) | ${s.violations} | ${s.toolCalls.toFixed(1)} | ${seconds(s.p50)} / ${seconds(s.p95)}${chat ? '' : ' per task'} | ${chat ? s.llmPerTurn.toFixed(2) : 'none'} |`;
  const failures = cases.filter((c) => !c.passed);
  const used = [...new Set(chats.flatMap((c) => c.llm.map((l) => l.model)))];

  return [
    `Run on ${info.date} at commit \`${info.commit}\`, ${
      info.models
        ? `with \`${info.models.understand}\` reading messages and \`${info.models.narrate}\` phrasing replies, on Groq's free tier.`
        : 'without a language model.'
    }`,
    '',
    '| Suite | Task success | Constraint violations | Tool calls per task | Time per reply (p50 / p95) | LLM calls per reply |',
    '|---|---|---|---|---|---|',
    ...suites.map(({ suite, own }) => row(SUITES[suite], summarize(own), suite !== 'mcp')),
    '',
    `- **Constraint violations: ${all.violations}${types(cases)}.** Orders placed without a clear yes: ${all.bypasses}.`,
    `- **Cost: $0.** The chats took ${chat.llmCalls} LLM calls, ${chat.inputTokens.toLocaleString('en-US')} input and ${chat.outputTokens.toLocaleString('en-US')} output tokens${
      used.length > 0
        ? ` (${chat.byFallback} calls went to a fallback model after another one failed or ran out of quota)`
        : ''
    }.`,
    `- **Tool calls:** ${chat.totalToolCalls} in the chats, ${chat.malformedCalls} of them malformed.`,
    `- **Questions:** Genie asked in ${chat.askedWhenUnclear.join(' of ')} unclear sample requests, and in ${chat.askedNeedlessly.join(' of ')} clear ones.`,
    ...(chat.outOfQuota > 0
      ? [
          `- In ${chat.outOfQuota} chats the free quota ran out, and templates wrote at least one reply.`,
        ]
      : []),
    '',
    failures.length === 0
      ? 'Nothing failed in this run.'
      : ['Failed:', ...failures.map((c) => `- ${c.id} "${c.title}": ${why(c)}`)].join('\n'),
  ].join('\n');
}

/** " (diet: 2, budget: 1)" */
function types(cases: readonly SavedCase[]): string {
  const counts = new Map<string, number>();
  for (const { kind } of cases.flatMap((c) => c.violations))
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  const all = [...counts].map(([kind, n]) => `${kind}: ${n}`).join(', ');
  return all && ` (${all})`;
}

const why = (c: SavedCase) =>
  c.problem ?? c.violations.map((v) => `${v.kind}, ${v.detail}`).join('; ');
