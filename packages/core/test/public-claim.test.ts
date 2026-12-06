import { describe, expect, it } from 'vitest';
import { PublicClaimError, submitPublicClaim } from '../src/day/public-claim.js';
import type { CharacterPlugin } from '../src/plugin/character-plugin.js';
import type { PublicClaim, PublicClaimEvent } from '../src/plugin/hooks.js';
import { makeDayKit } from './day-test-kit.js';
import { testPlayer, testState } from './night-test-kit.js';
import { recordGameEvent } from '../src/journal/index.js';

function hearer(received: PublicClaimEvent[]): CharacterPlugin {
  return {
    id: 'hearer',
    team: 'townsfolk',
    hooks: {
      onPublicClaim: async (_ctx, event) => {
        received.push(event);
      },
    },
  };
}

describe('public claim', () => {
  it('broadcasts a claim to living hooks and writes its public entry', async () => {
    const received: PublicClaimEvent[] = [];
    const state = testState('day', 2, [
      testPlayer(1, { role: 'hearer' }),
      testPlayer(2),
      testPlayer(3, { alive: false, role: 'hearer' }),
    ]);
    const kit = makeDayKit(state, [hearer(received)]);

    const claim: PublicClaim = {
      type: 'roleGuess',
      guesses: [{ target: { seat: 2, alive: true }, role: 'imp' }],
    };
    await submitPublicClaim(state, { player: 1, claim }, { bus: kit.bus });

    expect(received).toEqual([
      { type: 'publicClaim', player: { seat: 1, alive: true }, claim },
    ]);
    expect(state.journal.entries).toMatchObject([{seq:1,day:2,phase:'day',audience:{kind:'public'},event:{type:'public.claim',seat:1,claim:{type:'roleGuess',guesses:[{target:{seat:2},role:'imp'}]}}}]);
  });

  it('does not check whether the claim matches the real role: the public record is deliberately uniform', async () => {
    const received: PublicClaimEvent[] = [];
    const state = testState('day', 1, [
      testPlayer(1, { role: 'hearer' }),
      testPlayer(2),
    ]);
    const kit = makeDayKit(state, [hearer(received)]);

    // 座位 1 的真实角色是 hearer，却声称自己是猎手。
    const claim: PublicClaim = {
      type: 'custom',
      tag: 'slayerShot',
      text: '我是猎手',
    };
    await submitPublicClaim(state, { player: 1, claim }, { bus: kit.bus });

    expect(received).toEqual([
      { type: 'publicClaim', player: { seat: 1, alive: true }, claim },
    ]);
    expect(state.journal.entries[0]).toMatchObject({
      event:{type: 'public.claim',seat: 1, claim},
    });
  });

  it('rejects claims from dead players and unknown seats', async () => {
    const state = testState('day', 1, [
      testPlayer(1, { alive: false }),
      testPlayer(2),
    ]);
    const kit = makeDayKit(state, []);
    recordGameEvent(state, { audience: { kind: 'public' }, event: { type: 'life.announced', seat: 1, alive: false } });
    const claim: PublicClaim = { type: 'statement', text: '我是好人' };

    await expect(
      submitPublicClaim(state, { player: 1, claim }, { bus: kit.bus }),
    ).rejects.toThrow(PublicClaimError);
    await expect(
      submitPublicClaim(state, { player: 9, claim }, { bus: kit.bus }),
    ).rejects.toThrow('no player occupies seat 9');
    expect(state.journal.entries.filter(entry => entry.event.type === 'public.claim')).toEqual([]);
  });

  it('allows the dead to perform an explicit Moonchild choice, but not an arbitrary statement', async () => {
    const state = testState('day', 2, [
      testPlayer(1, { alive: false }),
      testPlayer(2),
    ]);
    const kit = makeDayKit(state, [{ id: 'moonchild-policy', team: 'outsider', hooks: {}, dayAbilities: {
      declarations: [{ id: 'moonchild-choice', matches: claim => claim.type === 'moonchild', allowDead: true }],
    } }]);
    recordGameEvent(state, { audience: { kind: 'public' }, event: { type: 'life.announced', seat: 1, alive: false } });

    await submitPublicClaim(state, { player: 1, claim: { type: 'moonchild', target: 2, intentId: 'dead-choice' } }, { bus: kit.bus, registry: kit.registry });
    expect(state.journal.entries.find(entry => entry.event.type === 'public.claim')).toMatchObject({
      audience: { kind: 'public' },
      event: { type: 'public.claim', seat: 1, claim: { type: 'moonchild', target: 2, intentId: 'dead-choice' } },
    });
    await expect(submitPublicClaim(state, { player: 1, claim: { type: 'moonchild', target: 9, intentId: 'bad-target' } }, { bus: kit.bus, registry: kit.registry })).rejects.toThrow(PublicClaimError);
    await expect(submitPublicClaim(state, { player: 1, claim: { type: 'moonchild', target: 2, intentId: 'bad intent' } }, { bus: kit.bus, registry: kit.registry })).rejects.toThrow(PublicClaimError);
    await expect(submitPublicClaim(state, { player: 1, claim: { type: 'statement', text: '死后留言' } }, { bus: kit.bus, registry: kit.registry })).rejects.toThrow(PublicClaimError);
  });

  it('rejects a role guess aimed at a seat that does not exist', async () => {
    const state = testState('day', 1, [testPlayer(1)]);
    const kit = makeDayKit(state, []);

    await expect(
      submitPublicClaim(
        state,
        {
          player: 1,
          claim: {
            type: 'roleGuess',
            guesses: [{ target: { seat: 9, alive: true }, role: 'imp' }],
          },
        },
        { bus: kit.bus },
      ),
    ).rejects.toThrow('no player occupies seat 9');
    expect(state.journal.entries).toEqual([]);
  });
});
