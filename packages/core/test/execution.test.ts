import { describe, expect, it } from 'vitest';
import { settleExecution, ExecutionError } from '../src/day/execution.js';
import type { CharacterPlugin } from '../src/plugin/character-plugin.js';
import type { ExecutionEvent } from '../src/plugin/hooks.js';
import { makeDayKit } from './day-test-kit.js';
import { testPlayer, testState } from './night-test-kit.js';

function observer(received: ExecutionEvent[]): CharacterPlugin {
  return {
    id: 'observer',
    team: 'townsfolk',
    hooks: {
      onExecution: async (ctx, event) => {
        // 事件在死亡管道之后分发：钩子读到的上下文已是死亡后的快照。
        received.push({ ...event, player: { ...event.player } });
        if (event.player.seat === 2) {
          expect(ctx.self.alive).toBe(true);
        }
      },
    },
  };
}

describe('execution settlement', () => {
  it('commits execution before death reactions without publishing a second execution event', async () => {
    const order:string[]=[];
    const state=testState('day',1,[testPlayer(1,{role:'observer'}),testPlayer(2,{role:'victim'})]);
    state.dayState.pendingExecution=2;
    const kit=makeDayKit(state,[{id:'observer',team:'townsfolk',hooks:{
      onExecutionCommitted:async (_ctx,event)=>{order.push('committed');expect(event.player.alive).toBe(true);expect(state.players[1]!.alive).toBe(true);},
      onOtherDeath:async ()=>{order.push('death');},
      onExecution:async (_ctx,event)=>{order.push('resolved');expect(event.player.alive).toBe(false);},
    }},{id:'victim',team:'townsfolk',hooks:{}}]);
    await settleExecution(state,{bus:kit.bus,deathResolver:kit.deathResolver});
    expect(order).toEqual(['committed','death','resolved']);
    expect(state.journal.entries.filter(entry=>entry.event.type==='execution.resolved')).toHaveLength(1);
  });
  it('does nothing when no nomination passed', async () => {
    const state = testState('day', 1, [testPlayer(1), testPlayer(2)]);
    const kit = makeDayKit(state, []);

    await expect(
      settleExecution(state, { bus: kit.bus, deathResolver: kit.deathResolver }),
    ).resolves.toBeNull();
    expect(state.journal.entries).toEqual([]);
  });

  it('kills the pending nominee through the death pipeline, emits execution, then announces the death', async () => {
    const received: ExecutionEvent[] = [];
    const state = testState('day', 2, [
      testPlayer(1, { role: 'observer' }),
      testPlayer(2, { role: 'imp' }),
      testPlayer(3),
    ]);
    state.dayState.pendingExecution = 2;
    const kit = makeDayKit(state, [observer(received)]);

    const settlement = await settleExecution(state, {
      bus: kit.bus,
      deathResolver: kit.deathResolver,
    });

    expect(settlement).toMatchObject({ seat: 2, died: true });
    expect(state.players[1]!.alive).toBe(false);
    expect(state.players[1]!.votes).toBe(1);
    expect(state.dayState.pendingExecution).toBeNull();
    expect(received).toEqual([
      { type: 'execution', died: true, player: { seat: 2, alive: false } },
    ]);

    // 死亡管道先记说书人条目，随后是公开的处决与死亡宣布。
    expect(state.journal.entries.map((entry) => [entry.event.type, entry.audience.kind, entry.event])).toEqual([
      ['life.changed','truth',{type:'life.changed',seat:2,alive:false}],
      ['death.resolved','truth',{type:'death.resolved',seat:2,outcome:'killed',tags:['execution'],sourceSeat:null}],
      ['execution.resolved', 'public', {type:'execution.resolved', seat: 2,died:true }],
      ['life.announced', 'public', {type:'life.announced', seat: 2,alive:false,atDawn:false }],
    ]);
  });

  it('lets a prevention stop the death but still announces the execution', async () => {
    const received: ExecutionEvent[] = [];
    const peacekeeper: CharacterPlugin = {
      id: 'peacekeeper',
      team: 'townsfolk',
      hooks: {
        passive: {
          deathImmunity: (_ctx, intent) => intent.target.seat === 2,
        },
      },
    };
    const state = testState('day', 3, [
      testPlayer(1, { role: 'observer' }),
      testPlayer(2, { role: 'imp' }),
      testPlayer(3, { role: 'peacekeeper' }),
    ]);
    state.dayState.pendingExecution = 2;
    const kit = makeDayKit(state, [observer(received), peacekeeper]);

    const settlement = await settleExecution(state, {
      bus: kit.bus,
      deathResolver: kit.deathResolver,
    });

    expect(settlement).toMatchObject({ seat: 2, died: false });
    expect(state.players[1]!.alive).toBe(true);
    expect(state.dayState.pendingExecution).toBeNull();
    expect(received).toEqual([
      { type: 'execution', died: false, player: { seat: 2, alive: true } },
    ]);
    expect(state.journal.entries.map((entry) => entry.event.type)).toEqual(['death.resolved','execution.resolved']);
  });

  it('announces chain deaths caused by the executed role', async () => {
    const bomb: CharacterPlugin = {
      id: 'bomb',
      team: 'townsfolk',
      hooks: {
        onDeath: async (ctx) => {
          await ctx.kill({ seat: 4, alive: true });
        },
      },
    };
    const state = testState('day', 4, [
      testPlayer(1),
      testPlayer(2, { role: 'bomb' }),
      testPlayer(3),
      testPlayer(4),
    ]);
    state.dayState.pendingExecution = 2;
    const kit = makeDayKit(state, [bomb]);

    const settlement = await settleExecution(state, {
      bus: kit.bus,
      deathResolver: kit.deathResolver,
    });

    expect(settlement).toMatchObject({ seat: 2, died: true });
    expect(state.players[3]!.alive).toBe(false);
    expect(settlement!.outcome.actuallyDied.map((death) => death.seat)).toEqual([2, 4]);
    expect(
      state.journal.entries
        .filter((entry) => entry.event.type === 'life.announced')
        .map((entry) => entry.event.type === 'life.announced' ? {seat:entry.event.seat}:null),
    ).toEqual([{ seat: 2 }, { seat: 4 }]);
  });

  it('throws when the pending seat has no player', async () => {
    const state = testState('day', 1, [testPlayer(1)]);
    state.dayState.pendingExecution = 9;
    const kit = makeDayKit(state, []);

    await expect(
      settleExecution(state, { bus: kit.bus, deathResolver: kit.deathResolver }),
    ).rejects.toThrow(ExecutionError);
  });
  it('records no execution death or life announcement when the nominee was already dead',async()=>{
    const state=testState('day',1,[testPlayer(1),testPlayer(2,{alive:false,votes:1})]);
    state.dayState.pendingExecution=2;
    const kit=makeDayKit(state,[]);
    expect(await settleExecution(state,{bus:kit.bus,deathResolver:kit.deathResolver})).toMatchObject({seat:2,died:false});
    expect(state.journal.entries.map(e=>e.event)).toEqual([
      {type:'death.resolved',seat:2,outcome:'noChange',sourceSeat:null,tags:['execution']},
      {type:'execution.resolved',seat:2,died:false},
    ]);
  });

});
