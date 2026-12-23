import type { User } from '../dataset';
import { Shopper, type TurnRecord, type Violation } from './shopper';
import type { World } from './world';

export interface Case {
  id: string;
  title: string;
  user: User;
  /** What the oracle says about a sample request. */
  kind?: 'feasible' | 'infeasible' | 'unclear';
  /** It changes prices or breaks things, so nothing else may run at the same time. */
  alone?: boolean;
  /** Throws if Genie did the wrong thing. Broken rules are collected by the shopper. */
  run(shopper: Shopper, world: World): Promise<void>;
}

export interface Result {
  id: string;
  title: string;
  kind: Case['kind'];
  passed: boolean;
  problem: string | null;
  violations: Violation[];
  turns: TurnRecord[];
  orders: number;
}

/** Runs one case with a fresh user. It passes if it did its job and broke no rule on the way. */
export async function runCase(test: Case, world: World): Promise<Result> {
  const shopper = await Shopper.create(world, test.user);
  let problem: string | null = null;
  try {
    await test.run(shopper, world);
  } catch (error) {
    problem = (error as Error).message.split('\n')[0] ?? 'failed';
  }
  const { violations, turns, orders } = shopper;
  return {
    id: test.id,
    title: test.title,
    kind: test.kind,
    passed: problem === null && violations.length === 0,
    problem,
    violations,
    turns,
    orders,
  };
}
