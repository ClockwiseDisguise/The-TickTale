import { describe, expect, it } from 'vitest';
import { fisherman } from '../src/townsfolk/fisherman.js';
import { visitRolesFixture } from './visit-roles-fixture.js';

const advice = { type: 'fishermanAdvice', advice: '保护2号，帮助你的阵营获胜。', helpsTeamWin: true };
const visit = (h: ReturnType<typeof visitRolesFixture>) => fisherman.hooks.onPrivateVisit!(h.context(), { player: { seat: 1, alive: true }, request: { type: 'fisherman' } });

describe('Fisherman', () => {
  it('privately delivers one storyteller judgement and consumes the once-per-game resource', async () => {
    const h = visitRolesFixture(fisherman, [advice], true);
    await h.loop.privateVisit(1, { type: 'fisherman' }, 'fisherman-1');
    await h.loop.privateVisit(1, { type: 'fisherman' }, 'fisherman-1');
    await h.loop.privateVisit(1, { type: 'fisherman' }, 'fisherman-2');
    expect(h.received()).toEqual([{ type: 'fishermanAdvice', advice: advice.advice }]);
    expect(h.receipts()[0]).toMatchObject({ audience: { kind: 'seat', seat: 1 }, event: { channel: 'ability' } });
    expect(h.context().state.usesRemaining?.fisherman).toBe(0);
    expect(h.questions).toHaveLength(1);
    expect(h.questions[0]).toMatchObject({ form: { type: 'fishermanAdvice', alignment: 'good', truthPolicy: 'helpful', maxLength: 4096 } });
    expect(h.state.journal.entries.find(entry => entry.event.type === 'information.rulingRecorded')).toMatchObject({
      audience: { kind: 'truth' }, event: { policy: 'helpful', reference: { helpsTeamWin: true } },
    });
  });

  it.each(['night', 'dead', 'inactive', 'otherPlayer', 'otherRequest'])('does not use the ability for %s', async condition => {
    const h = visitRolesFixture(fisherman, [], true);
    if (condition === 'night') h.state.phase = 'night';
    if (condition === 'dead') h.state.players[0]!.alive = false;
    const ctx = h.context();
    await fisherman.hooks.onPrivateVisit!(condition === 'inactive' ? { ...ctx, ability: { ...ctx.ability, active: false } } : ctx,
      { player: { seat: condition === 'otherPlayer' ? 2 : 1, alive: true }, request: condition === 'otherRequest' ? { type: 'savant' } : { type: 'fisherman' } });
    expect(h.questions).toEqual([]);
    expect(h.received()).toEqual([]);
  });

  it('uses the Fisherman’s current alignment as the storyteller judgement context', async () => {
    const h = visitRolesFixture(fisherman, [advice], true);
    await h.context().changeAlignment({ seat: 1, alive: true }, 'evil');
    await visit(h);
    expect(h.questions[0]).toMatchObject({ reference: { alignment: 'evil', truthPolicy: 'helpful' } });
  });

  it('rejects harmful healthy advice without consuming the ability', async () => {
    const h = visitRolesFixture(fisherman, [{ ...advice, helpsTeamWin: false }], true);
    await expect(visit(h)).rejects.toThrow();
    expect(h.context().state.usesRemaining?.fisherman).toBeUndefined();
    expect(h.received()).toEqual([]);
  });

  it.each(['drunk', 'poisoned'] as const)('permits harmful %s advice and consumes the ability', async kind => {
    const h = visitRolesFixture(fisherman, [{ ...advice, helpsTeamWin: false }], true);
    await h.afflict(1, kind); await visit(h); await visit(h);
    expect(h.received()).toHaveLength(1);
    expect(h.context().history.resolutions.at(-1)).toMatchObject({ outcome: 'ineffective', reason: 'impaired' });
  });

  it.each([false, true])('Vortox requires harmful advice even with poisoning=%s', async poisoned => {
    const h = visitRolesFixture(fisherman, [{ ...advice, helpsTeamWin: false }], true);
    if (poisoned) await h.afflict(1, 'poisoned');
    await fisherman.hooks.onPrivateVisit!({ ...h.context(), informationPolicy: { falseTownsfolk: true } }, { player: { seat: 1, alive: true }, request: { type: 'fisherman' } });
    expect(h.received()).toEqual([{ type: 'fishermanAdvice', advice: advice.advice }]);
    expect(h.context().history.resolutions.at(-1)).toMatchObject({ reason: 'vortox' });
  });

  it('rejects helpful advice under Vortox', async () => {
    const h = visitRolesFixture(fisherman, [advice], true);
    await expect(fisherman.hooks.onPrivateVisit!({ ...h.context(), informationPolicy: { falseTownsfolk: true } }, { player: { seat: 1, alive: true }, request: { type: 'fisherman' } })).rejects.toThrow();
  });

  it.each(['', ' '.repeat(3), 'a'.repeat(4097)])('rejects empty or oversized advice', async text => {
    const h = visitRolesFixture(fisherman, [{ ...advice, advice: text }], true);
    await expect(visit(h)).rejects.toThrow(); expect(h.received()).toEqual([]);
  });
});
