import { describe, expect, it } from 'vitest';
import { createGameEngine, statusOf, type GameId } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { createOfficialRegistry } from '../src/registry.js';
import { table } from './huadeng-host.js';

const storyteller = { kind: 'storyteller' } as const;
async function execute(h: ReturnType<typeof table>, seat: number, nominator: number) {
  h.state.phase = 'day';
  await h.deathResolver.submit({ source: 'execution' as never, sourceSeat: null, tags: ['execution'],
    target: { seat, alive: true }, executionNominator: { seat: nominator, alive: true } });
}

describe('入殓师接任', () => {
  it.each([1, 2])('五人，%i 号入殓师优先于红唇女郎，次夜按顺序通知并行动', async seat => {
    const roles = [seat === 1 ? 'rulianshi' : 'scarlet-woman', seat === 2 ? 'rulianshi' : 'scarlet-woman', 'slayer', 'mayor', 'fanggu'];
    const engine = createGameEngine({ registry: createOfficialRegistry(),
      random: { next: () => 0, int: min => min, pick: items => items[0]!, shuffle: items => items },
      gateway: createStubDecisionGateway([...roles.map(() => 'inFavor'), [3]], { autoConfirm: true }) });
    await engine.start({ gameId: 'mortician' as GameId, script: { roles, minPlayers: 5, maxPlayers: 5 },
      seats: roles.map((role, i) => ({ seat: i + 1, role })), options: { spectatorVisibility: 'public' } });
    await engine.dispatch({ type: 'enterDay', actor: storyteller });
    await engine.dispatch({ type: 'nominate', actor: { kind: 'player', seat }, nominee: 5 });
    await engine.dispatch({ type: 'endDay', actor: storyteller });
    expect(engine.state.verdict).toBeNull();
    expect(engine.state.players.filter(p => p.role === 'fanggu' && p.alive).map(p => p.seat)).toEqual([seat]);
    const from = engine.state.journal.entries.length;
    await engine.dispatch({ type: 'enterNight', actor: storyteller });
    const received = engine.state.journal.entries.slice(from).flatMap(({event}) =>
      event.type === 'information.received' && event.recipientSeat === seat ? [event.actualMessage] : []);
    expect(received).toEqual([{type:'alignment',alignment:'evil'},{type:'identity',alignment:'evil',role:'fanggu'}]);
    expect(engine.state.players.find(p => p.seat === 3)?.alive).toBe(false);
  });

  it('四人时处决恶魔自然终局，同一次提名以外的处决不会触发', async () => {
    for (const four of [true, false]) {
      const h = table(['imp', 'rulianshi', 'monk', 'soldier', 'slayer'], []);
      if (four) h.at(5).alive = false;
      await execute(h, 1, four ? 2 : 3);
      expect(h.at(2).role).toBe('rulianshi');
      expect(await h.context(2).checkWin()).toBe(true);
    }
  });

  it('画皮造成的秘密死亡计入入殓师五人门槛，真实胜负仍按实际生死判断', async () => {
    const h = table(['huapi', 'rulianshi', 'slayer', 'monk', 'imp'], [[3]], 1);
    await h.act(1);
    expect(h.at(3).alive).toBe(false);
    expect(h.context(2).players.find(p => p.seat === 3)?.alive).toBe(true);
    h.state.dayNumber++;
    await execute(h, 5, 2);
    expect(h.at(2)).toMatchObject({role:'imp',alignment:'evil'});
    expect(await h.context(2).checkWin()).toBe(false);
    await h.deathResolver.submit({target:{seat:4,alive:true},source:'attack' as never,sourceSeat:2,tags:['demon-ability']});
    expect(await h.context(2).checkWin()).toBe(true);
  });

  it('哈迪寂亚复活后原入殓师恢复角色，保留邪恶阵营', async () => {
    const h = table(['alhadikhia','rulianshi','monk','soldier','slayer'], []);
    await execute(h, 1, 2);
    expect(h.at(2).role).toBe('alhadikhia');
    await h.context(2).revive(h.at(1));
    expect(h.at(2)).toMatchObject({role:'rulianshi',alignment:'evil'});
  });

  it('接替照看者时复制其角色并锁定小怪宝', async () => {
    const h = table(['rulianshi', 'scarlet-woman', 'monk', 'soldier', 'slayer'], []);
    h.context(1).setDemonHolder(3);
    await execute(h, 3, 1);
    expect(h.at(1)).toMatchObject({role:'monk',alignment:'evil'});
    expect(h.state.demonHolderSeat).toBe(1);
    expect(h.context(1).gameFlags.get('lil-monsta.permanentHolder')).toBe(1);
    h.state.phase = 'night';
    const system = h.registry.systemAbilities!.find(s => s.id === 'system-succession')!;
    expect(system.plan(h.factory.systemView())[0]!.order).toBeLessThan(h.registry.get('monk')!.order!);
  });

  it.each([1, 2])('痢蛭与入殓师座次 %i，原痢蛭延至入夜死亡，新痢蛭只选宿主', async seat => {
    const h = table([seat === 1 ? 'lleech' : 'rulianshi',seat === 2 ? 'lleech' : 'rulianshi','monk','mayor','slayer'], [[3],[4]], 1);
    await h.act(seat);
    h.state.dayNumber++;
    await execute(h, 3, 3 - seat);
    expect(h.at(seat).alive).toBe(true);
    expect(h.at(3-seat)).toMatchObject({role:'lleech',alignment:'evil'});
    h.state.phase = 'night';
    const ctx = h.context(seat);
    const plans = h.registry.get('lleech')!.hooks.onNightSchedule!({ ...ctx, nightNumber: 2 });
    await plans![0]!.action(ctx);
    expect(h.at(seat).alive).toBe(false);
    await h.act(3-seat);
    expect(statusOf(h.at(4)).poisoned).toBe(true);
    expect(h.at(4).alive).toBe(true);
  });
});

it('变脸师拒绝后仍可再次证明，当夜获能且下个黄昏到期，保留本人身份', async () => {
  const h = table(['bianlianshi','imp','monk','soldier','slayer'], [false,true,'monk']);
  const hooks = h.registry.get('bianlianshi')!.hooks;
  const ctx = h.context(1);
  h.state.phase = 'day';
  const judge = () => hooks.onMadness!(ctx,{player:ctx.self,evidence:'今天一直证明自己是僧侣'});
  await judge();
  expect(ctx.state.pendingFace).toBeUndefined();
  h.state.dayNumber++;
  await judge();
  expect(ctx.state.pendingFace).toBe('monk');
  h.state.phase = 'night';
  const night = h.context(1);
  const plans = hooks.onNightSchedule!(night);
  await plans![0]!.action(night);
  expect(h.at(1).role).toBe('bianlianshi');
  expect(ctx.abilityIsEffective(ctx.self,'monk')).toBe(true);
  expect(h.info(1)).toContainEqual({type:'abilityGrant',role:'monk',direction:'received'});
  h.state.dayNumber++;
  h.state.phase = 'day';
  await hooks.onDusk!(ctx,{type:'dusk'});
  expect(ctx.abilityIsEffective(ctx.self,'monk')).toBe(false);
  expect(ctx.state.faces).toEqual(['monk']);
});
