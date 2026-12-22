import { TASKS, runTask } from './tasks';

// Runs the 15 tasks against any Twiggy server: `pnpm eval:mcp https://savorra-sand.vercel.app`.
const baseUrl = process.argv[2] ?? 'http://localhost:3000';
console.log(`Running ${TASKS.length} ordering tasks against ${baseUrl}`);

let failed = 0;
for (const task of TASKS) {
  const started = performance.now();
  try {
    const calls = await runTask(task, baseUrl);
    const seconds = ((performance.now() - started) / 1000).toFixed(1);
    console.log(`PASS ${task.id} ${task.request} (${calls} calls, ${seconds} s)`);
  } catch (error) {
    failed += 1;
    console.log(`FAIL ${task.id} ${task.request}\n     ${(error as Error).message}`);
  }
}
console.log(`${TASKS.length - failed} of ${TASKS.length} passed`);
process.exitCode = failed === 0 ? 0 : 1;
