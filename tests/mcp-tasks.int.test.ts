import { afterAll, beforeAll, describe, it } from 'vitest';
import { startApp, type TestApp } from '../apps/server/test/client';
import { TASKS, runTask } from '../packages/evals/src/mcp-tasks/tasks';

// The 15 grader-style tasks, against the real server over HTTP. `pnpm eval:mcp <url>` runs the
// same ones against a deployment.
let app: TestApp;
beforeAll(async () => {
  app = await startApp();
});
afterAll(() => app?.drop());

describe('ordering tasks over MCP', () => {
  it.each(TASKS)('$id: $request', async (task) => {
    await runTask(task, new URL(app.mcpUrl).origin);
  });
});
