import { fixtureJournal } from './effect-fixture.js';
import { fixtureAbility, fixturePlayer } from './effect-fixture.js';
import { memorySnapshot, memoryUpdate } from './effect-fixture.js';
import { describe, expect, it } from 'vitest';
import type { NightContext, PlayerRef, PluginContext, VoteDraft } from '@ticktale/core';
import { butler } from '../src/index.js';
interface NightHarness {
  readonly ctx: NightContext;
  readonly state: Record<string, unknown>;
  readonly chosen: readonly {
    prompt: string;
    candidates: readonly PlayerRef[];
  }[];
}
function makeNightHarness(answerSeat: number): NightHarness {
  const state: Record<string, unknown> = {};
  const chosen: {
    prompt: string;
    candidates: readonly PlayerRef[];
  }[] = [];
  const players: readonly PlayerRef[] = [
    {
      seat: 1, alive: true
    },
    {
      seat: 2, alive: true
    },
    {
      seat: 3, alive: false
    },
  ];
  const ctx = {
    ...fixtureJournal({ seat: 1, role: 'butler', mode: 'actual' }),
    ability: fixtureAbility('butler'),
    self: fixturePlayer({
      status: {
        alive: true, drunk: false, poisoned: false
      },
      seat: 1,
      alive: true,
      role: 'butler',
      team: 'outsider',
      alignment: 'good',
    }),
    players: players.map(player => fixturePlayer(player)),
    get state() {
      return memorySnapshot(state);
    },
    update: memoryUpdate(state),
    choose: {
      player: async (request: {
        readonly prompt: string;
        readonly candidates: readonly PlayerRef[];
      }) => {
        chosen.push({
          prompt: request.prompt, candidates: request.candidates
        });
        const target = request.candidates.find((player) => player.seat === answerSeat);
        if (!target)
          throw new Error(`seat ${answerSeat} is not a candidate`);
        return target;
      },
    },
  } as unknown as NightContext;
  return {
    ctx, state, chosen
  };
}
function makeSettlementContext(state: Record<string, unknown>, alignment: 'good' | 'evil' = 'good'): PluginContext {
  return {
    ...fixtureJournal({ seat: 1, role: 'butler', mode: 'actual', alignment }),
    ability: fixtureAbility('butler'),
    self: fixturePlayer({
      status: {
        alive: true, drunk: false, poisoned: false
      },
      seat: 1,
      alive: true,
      role: 'butler',
      team: 'outsider',
      alignment,
    }),
    get state() {
      return memorySnapshot(state);
    },
    update: memoryUpdate(state),
  } as unknown as PluginContext;
}
function draftOf(...voters: readonly {
  seat: number;
  votes?: number;
}[]): VoteDraft {
  return {
    nominator: {
      seat: 2, alive: true
    },
    nominee: {
      seat: 3, alive: true
    },
    ballots: voters.map((voter) => ({
      voter: {
        seat: voter.seat, alive: true
      },
      votes: voter.votes ?? 1,
    })),
  };
}
function ownVotes(draft: VoteDraft): number | undefined {
  return draft.ballots.find((ballot) => ballot.voter.seat === 1)?.votes;
}
describe('管家', () => {
  it('首夜与后续夜晚都选主人，候选排除自己（死人也算）', async () => {
    expect(butler.team).toBe('outsider');
    expect(butler.firstNightOrder).toBe(252);
    expect(butler.order).toBe(252);
    expect(butler.hooks.onFirstNight).toBe(butler.hooks.onNight);
    const harness = makeNightHarness(3);
    await butler.hooks.onFirstNight!(harness.ctx);
    expect(harness.chosen).toHaveLength(1);
    expect(harness.chosen[0]?.prompt).toContain('管家');
    expect(harness.chosen[0]?.candidates).toEqual([
      {
        seat: 2, alive: true
      },
      {
        seat: 3, alive: false
      },
    ]);
    expect(harness.state.butler).toEqual({
      master: {
        seat: 3, alive: false
      }
    });
  });
  it('每夜覆盖上一次选定的主人', async () => {
    const first = makeNightHarness(2);
    await butler.hooks.onFirstNight!(first.ctx);
    const second = makeNightHarness(3);
    await second.ctx.update(draft => {
      draft.state.butler = first.state.butler;
    });
    await butler.hooks.onNight!(second.ctx);
    expect(second.state.butler).toEqual({
      master: {
        seat: 3, alive: false
      }
    });
  });
  it('主人没投票时，管家自己的票在结算中记 0', async () => {
    const draft = draftOf({
      seat: 1
    }, {
      seat: 4
    });
    const invalidated = await butler.hooks.passive!.voteSettlement!(makeSettlementContext({
      butler: {
        master: {
          seat: 2, alive: true
        }
      }
    }), draft);
    expect(invalidated).toBe(false);
    expect(draft.ballots).toEqual([
      {
        voter: {
          seat: 1, alive: true
        }, votes: 0
      },
      {
        voter: {
          seat: 4, alive: true
        }, votes: 1
      },
    ]);
  });
  it('主人投票时保留管家自己那一票', async () => {
    const draft = draftOf({
      seat: 1
    }, {
      seat: 2, votes: 0
    });
    await butler.hooks.passive!.voteSettlement!(makeSettlementContext({
      butler: {
        master: {
          seat: 2, alive: true
        }
      }
    }), draft);
    // 主人投了字面意义上的票；他这张票被别人改成 0 不影响管家。
    expect(ownVotes(draft)).toBe(1);
  });
  it('管家自己没投票时什么都不改', async () => {
    const draft = draftOf({
      seat: 2
    }, {
      seat: 4
    });
    await butler.hooks.passive!.voteSettlement!(makeSettlementContext({
      butler: {
        master: {
          seat: 3, alive: true
        }
      }
    }), draft);
    expect(draft.ballots.map((ballot) => ballot.votes)).toEqual([1, 1]);
  });
  it('还没有选过主人时不做限制', async () => {
    const draft = draftOf({
      seat: 1
    }, {
      seat: 4
    });
    await butler.hooks.passive!.voteSettlement!(makeSettlementContext({}), draft);
    expect(ownVotes(draft)).toBe(1);
  });
  it('死亡保留主人记录，换角色才清掉', async () => {
    const dead = {
      butler: {
        master: {
          seat: 2, alive: true
        }
      }
    };
    await butler.hooks.onAbilityLost!(makeSettlementContext(dead), {
      reason: 'death'
    });
    expect(dead.butler).toBeDefined();
    const changed = {
      butler: {
        master: {
          seat: 2, alive: true
        }
      }
    };
    await butler.hooks.onAbilityLost!(makeSettlementContext(changed), {
      reason: 'roleChange',
    });
    expect(changed.butler).toBeUndefined();
  });
});
