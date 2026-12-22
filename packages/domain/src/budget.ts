export const HIGH_VALUE_PAISE = 200_000;

export const ACKNOWLEDGEMENTS = ['HIGH_VALUE_ORDER', 'OVER_DEFAULT_BUDGET'] as const;
export type Acknowledgement = (typeof ACKNOWLEDGEMENTS)[number];

export interface BudgetCheck {
  /** The user stated a budget and the final total is above it: no preview may be issued. */
  exceedsStatedBudget: boolean;
  /** What the user must explicitly accept before the order can be placed. */
  requiredAcknowledgements: Acknowledgement[];
}

/** Budgets compare against the final total, fees and GST included. A stated budget beats the default. */
export function checkBudget(input: {
  totalPaise: number;
  statedBudgetPaise?: number | null;
  defaultBudgetPaise?: number | null;
}): BudgetCheck {
  const { totalPaise, statedBudgetPaise = null, defaultBudgetPaise = null } = input;
  const requiredAcknowledgements: Acknowledgement[] = [];
  if (totalPaise > HIGH_VALUE_PAISE) requiredAcknowledgements.push('HIGH_VALUE_ORDER');
  if (statedBudgetPaise === null && defaultBudgetPaise !== null && totalPaise > defaultBudgetPaise)
    requiredAcknowledgements.push('OVER_DEFAULT_BUDGET');
  return {
    exceedsStatedBudget: statedBudgetPaise !== null && totalPaise > statedBudgetPaise,
    requiredAcknowledgements,
  };
}
