// Evals: the independent oracle, the ordering tasks for the MCP server, and conversations with Genie.
export { INTENTS } from './genie/intents';
export { PHRASINGS } from './genie/phrasings';
export { SCENARIOS } from './genie/scenarios';
export { runCase, type Case, type Result } from './genie/run';
export {
  save,
  summarize,
  toMarkdown,
  type LlmUse,
  type RunInfo,
  type SavedCase,
  type Suite,
} from './genie/report';
export type { Fault, Reply, Session, World } from './genie/world';
export { TASKS, runTask } from './mcp-tasks/tasks';
