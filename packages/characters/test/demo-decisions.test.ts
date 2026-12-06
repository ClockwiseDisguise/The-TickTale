import { describe, expect, it } from 'vitest';
import { createDecisionGateway, createGameEngine, projectGameView, type GameId, type StartGameRequest } from '@ticktale/core';
import { createOfficialRegistry } from '../src/index.js';
const request: StartGameRequest = {
  gameId: 'demo-decisions' as GameId,
  script: {
    roles: ['washerwoman', 'librarian', 'investigator', 'chef', 'empath', 'fortuneteller', 'poisoner', 'imp'], minPlayers: 5, maxPlayers: 5
  },
  seats: [
    {
      seat: 1, role: 'washerwoman'
    },
    {
      seat: 2, role: 'librarian'
    },
    {
      seat: 3, role: 'investigator'
    },
    {
      seat: 4, role: 'poisoner'
    },
    {
      seat: 5, role: 'imp'
    },
  ],
  options: {
    spectatorVisibility: 'public'
  },
};
describe('demo declarative decisions', () => {
  it('validates bluff choice, delivers recognition privately, and uses one poisoned pair form', async () => {
    const gateway = createDecisionGateway();
    const engine = createGameEngine({
      registry: createOfficialRegistry(), gateway,
      random: {
        next: () => 0, int: (min) => min, pick: (items) => items[0]!, shuffle: (items) => items
      },
    });
    const starting = engine.start(request);
    const wait = async () => {
      for (let i = 0; i < 100; i++) {
        if (gateway.pending().length)
          return gateway.pending()[0]!;
        await Promise.resolve();
      }
      throw new Error('no decision opened');
    };
    const minionRecognition = await wait();
    expect(minionRecognition.question).toMatchObject({
      type: 'freeform', form: {
        type: 'recognition', audience: 'minions'
      }
    });
    expect(() => gateway.answer(minionRecognition.id, false)).toThrow();
    gateway.answer(minionRecognition.id, true);
    const demonRecognition = await wait();
    expect(demonRecognition.question).toMatchObject({
      type: 'freeform', form: {
        type: 'recognition', audience: 'demon'
      }
    });
    gateway.answer(demonRecognition.id, true);
    const bluffs = await wait();
    expect(bluffs.question).toMatchObject({
      type: 'freeform', form: {
        type: 'bluffs', count: 3
      }
    });
    expect(() => gateway.answer(bluffs.id, ['washerwoman', 'chef', 'empath'])).toThrow();
    expect(() => gateway.answer(bluffs.id, ['butler', 'chef', 'empath'])).toThrow();
    expect(() => gateway.answer(bluffs.id, ['chef', 'chef', 'empath'])).toThrow();
    gateway.answer(bluffs.id, ['chef', 'empath', 'fortuneteller']);
    const poison = await wait();
    gateway.answer(poison.id, [1]);
    const confirmation = await wait();
    expect(confirmation.question).toMatchObject({ form: { type: 'confirmation' }, confirmationPolicy: 'routine' });
    gateway.answer(confirmation.id, { confirmed: true });
    const fake = await wait();
    expect(fake.question).toMatchObject({
      type: 'freeform', form: {
        type: 'pairInformation', allowNone: true
      }, reference: {
        reason: 'malady'
      }
    });
    const pairQuestion = fake.question as {
      form: {
        pairs: readonly {
          first: number;
          second: number;
          roles: readonly string[];
        }[];
      };
    };
    expect(pairQuestion.form.pairs.find(pair => pair.first === 4 && pair.second === 5)?.roles).toEqual(['washerwoman', 'librarian', 'investigator', 'chef', 'empath', 'fortuneteller']);
    expect(() => gateway.answer(fake.id, {
      type: 'twoPlayersOneRole', players: [{
          seat: 1
        }, {
          seat: 2
        }], role: 'librarian'
    })).toThrow();
    gateway.answer(fake.id, {
      type: 'twoPlayersOneRole', players: [{
          seat: 4
        }, {
          seat: 5
        }], role: 'librarian'
    });
    const absence = await wait();
    gateway.answer(absence.id, {
      type: 'noOutsiders'
    });
    const minion = await wait();
    gateway.answer(minion.id, {
      type: 'twoPlayersOneRole', players: [{
          seat: 1
        }, {
          seat: 4
        }], role: 'poisoner'
    });
    await starting;
    const view = (seat: number) => projectGameView(engine.state, {
      kind: 'player', seat
    }).journal.filter(entry => entry.event.type === 'information.received' && entry.event.actualMessage.type !== 'identity');
    expect(view(1)).toHaveLength(1);
    expect((view(1)[0]!.event as Extract<import('@ticktale/core').JournalEvent, {
      type: 'information.received';
    }>).actualMessage).toMatchObject({
      role: 'librarian'
    });
    expect(view(4)).toHaveLength(1);
    expect((view(4)[0]!.event as Extract<import('@ticktale/core').JournalEvent, {
      type: 'information.received';
    }>).actualMessage).toEqual({
      type: 'evilRecognition', demon: {
        seat: 5
      }, minions: [{
          seat: 4
        }]
    });
    expect((view(5).at(-1)!.event as Extract<import('@ticktale/core').JournalEvent, {
      type: 'information.received';
    }>).actualMessage).toMatchObject({
      bluffs: ['chef', 'empath', 'fortuneteller']
    });
    expect(JSON.stringify(view(1))).not.toContain('malady');
    expect(JSON.stringify(view(4))).not.toContain('fortuneteller');
  });
});
