import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp } from './client';

// One day in Bengaluru, without a language model. The clock only ever moves forward.
let app: Awaited<ReturnType<typeof startApp>>;
const at = (time: string) => Date.parse(`2026-12-23T${time}:00+05:30`);
let clock = at('08:00');
const until = (time: string) => {
  app.wait((at(time) - clock) / 1000);
  clock = at(time);
};
beforeAll(async () => {
  app = await startApp({ startAt: clock });
});
afterAll(() => app?.drop());

describe('suggestions fit the time of day', () => {
  it.each([
    ['08:00', 'Breakfast', 'Good morning', ['breakfast']],
    ['13:00', 'Lunch', 'Good afternoon', ['main']],
    ['17:00', 'A snack', 'Good evening', ['snack']],
    ['20:00', 'Dinner', 'Good evening', ['main']],
    ['23:30', 'Late-night snack', 'Hi', ['snack', 'dessert']],
  ])('at %s', async (time, meal, hello, courses) => {
    until(time);
    const user = () => app.genie({ diet: 'veg', allergens: ['peanut'] });
    const courseOf = async (name: string | undefined) => {
      const { body } = await (
        await user()
      ).browser.get(`/api/restaurants?query=${encodeURIComponent(name ?? '')}`);
      return body.results[0].matching_dishes[0].course;
    };
    expect((await (await user()).say('hello')).text).toContain(`${hello}, I'm Genie`);

    const question = await (await user()).say('something nice');
    expect(question.policy.decision).toBe('clarify');
    expect(question.options[0]?.label).toBe(meal);

    // Whatever the hour, the profile still decides what is safe, and nothing is ordered.
    const { say, orders } = await user();
    const { preview } = await say('surprise me');
    expect(courses).toContain(await courseOf(preview?.items[0]?.name.replace(/ \(.*/, '')));
    expect(preview?.items[0]?.allergens).not.toContain('peanut');
    expect(await orders()).toEqual([]);
  });

  it('never gets in the way of what was asked', async () => {
    const { say } = await app.genie({ diet: 'veg' });
    const dosa = await say('masala dosa'); // breakfast food, just before midnight
    expect(dosa.preview?.items[0]?.name).toContain('Masala Dosa');
    const cheap = await (await app.genie({ diet: 'veg' })).say('something quick');
    expect(cheap.text).not.toContain("It's late");
  });
});
