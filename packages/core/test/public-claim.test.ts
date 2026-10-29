import { describe, expect, it } from 'vitest';
import { PublicClaimError, submitPublicClaim } from '../src/day/public-claim.js';
import type { CharacterPlugin } from '../src/plugin/character-plugin.js';
import type { PublicClaim, PublicClaimEvent } from '../src/plugin/hooks.js';
import { makeDayKit } from './day-test-kit.js';
import { testPlayer, testState } from './night-test-kit.js';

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
    expect(state.log.entries).toEqual([
      {
        seq: 1,
        day: 2,
        phase: 'day',
        visibility: { scope: 'public' },
        source: { actor: 'engine' },
        type: 'publicClaim',
        data: { seat: 1, claim },
      },
    ]);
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
    expect(state.log.entries[0]).toMatchObject({
      type: 'publicClaim',
      data: { seat: 1, claim },
    });
  });

  it('rejects claims from dead players and unknown seats', async () => {
    const state = testState('day', 1, [
      testPlayer(1, { alive: false }),
      testPlayer(2),
    ]);
    const kit = makeDayKit(state, []);
    const claim: PublicClaim = { type: 'statement', text: '我是好人' };

    await expect(
      submitPublicClaim(state, { player: 1, claim }, { bus: kit.bus }),
    ).rejects.toThrow(PublicClaimError);
    await expect(
      submitPublicClaim(state, { player: 9, claim }, { bus: kit.bus }),
    ).rejects.toThrow('no player occupies seat 9');
    expect(state.log.entries).toEqual([]);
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
    expect(state.log.entries).toEqual([]);
  });
});
