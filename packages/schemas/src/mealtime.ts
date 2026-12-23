import type { Course } from '@twiggy/domain';

export type Meal = 'breakfast' | 'lunch' | 'snack' | 'dinner' | 'late';

const IST_OFFSET_MS = 330 * 60_000;

/** Which meal it is in India right now. */
export function mealAt(at: Date): Meal {
  const hour = new Date(at.getTime() + IST_OFFSET_MS).getUTCHours();
  if (hour < 5 || hour >= 23) return 'late';
  if (hour < 11) return 'breakfast';
  if (hour < 16) return 'lunch';
  return hour < 19 ? 'snack' : 'dinner';
}

/**
 * What people usually eat then. It only decides what is suggested first, when nobody said what they
 * want. It never hides a dish, and has no say in what can be ordered.
 */
export const MEAL_COURSES: Readonly<Record<Meal, readonly Course[]>> = {
  breakfast: ['breakfast'],
  lunch: ['main'],
  snack: ['snack'],
  dinner: ['main'],
  late: ['snack', 'dessert'],
};
