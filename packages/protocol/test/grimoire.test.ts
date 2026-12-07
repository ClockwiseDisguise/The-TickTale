import { expect, it } from 'vitest';
import { grimoireFormSchema, grimoireSchema } from '../src/index.js';

const row = { seat: 2, role: 'drunk', perceivedRole: 'monk', alignment: 'good', alive: false, drunk: true, poisoned: false, deadVoteAvailable: false };
it('requires the same complete seat shape for any authorized display and preserves false vote availability', () => {
  const view = { state: 'viewing', id: 'grant', actorSeat: 1, players: [row] };
  expect(grimoireSchema.parse(view).players![0]).toEqual(row);
  for (const patch of [{ deadVoteAvailable: undefined }, { perceivedRole: undefined }, { deadVoteAvailable: 0 }, { perceivedRole: false }]) {
    expect(grimoireSchema.safeParse({ ...view, players: [{ ...row, ...patch }] }).success).toBe(false);
  }
  expect(grimoireSchema.safeParse({ ...view, state: 'ready' }).success).toBe(false);
});
it('bounds prepared Drunk disguise choices and forbids disguise data on another role', () => {
  const form = { type: 'grimoire', editable: true, roles: ['drunk', 'monk', 'imp'], perceivedRoles: ['monk'], perceptionRoles: {drunk:['monk']}, players: [row] };
  expect(grimoireFormSchema.parse(form).players[0]).toEqual(row);
  for (const patch of [{ perceivedRole: 'imp' }, { perceivedRole: null }, { role: 'monk' }]) {
    expect(grimoireFormSchema.safeParse({ ...form, players: [{ ...row, ...patch }] }).success).toBe(false);
  }
});
