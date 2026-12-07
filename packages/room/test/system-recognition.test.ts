import { expect, it } from 'vitest';
import type { AccountId, GameId, RoomId } from '@ticktale/core';
import { createOfficialRegistry } from '../../characters/src/registry.js';
import { createGameSession } from '../src/game-session.js';
import { createTestRandom, createTestRegistry } from './test-kit.js';

async function start(count: number, systems = createOfficialRegistry().systemAbilities, clock?:{now:number}) {
  const registry = Object.assign(createTestRegistry(), {
    systemAbilities: systems,
  });
  registry.register({ id: 'test-demon', team: 'demon', hooks: {} });
  registry.register({ id: 'test-minion', team: 'minion', hooks: {} });
  const townsfolk = ['washerwoman', 'librarian', 'investigator', 'monk', 'slayer', 'artist', 'gossip'];
  for (const id of townsfolk) registry.register({id, team:'townsfolk', hooks:{}});
  const roles = ['test-demon', 'test-minion', ...(count >= 10 ? ['poisoner'] : []), ...(count===6?['saint']:[]), ...townsfolk].slice(0, count);
  const game = createGameSession({
    ...(clock?{now:()=>clock.now,deliveryDelay:{minSeconds:10,maxSeconds:10}}:{}),
    roomId: '123456' as RoomId, gameId: 'system-test' as GameId, registry, random: createTestRandom(),
    members: roles.map((_, index) => ({ accountId: `p${index + 1}` as AccountId, seat: index + 1 })),
    decideStoryteller: async decision => (decision.question as {form?:{type:string}}).form?.type === 'bluffs' ? ['savant', 'fisherman', 'juggler'] : true,
  });
  await game.start({ gameId: 'system-test' as GameId,
    script: { roles: [...new Set([...roles, 'savant', 'fisherman', 'juggler'])], minPlayers: count, maxPlayers: count },
    seats: roles.map((role, index) => ({ seat: index + 1, role })), options: { spectatorVisibility: 'public' } });
  game.setStorytellerMode('automated');
  return game;
}

it.each([7,10])('gives %i-player evil teams seat-only information without a demon scheduling hook', async count => {
  const game = await start(count);
  try {
    await game.dispatch({ type: 'enterNight' }, { kind: 'storyteller' });
    const receipts = game.state.journal.entries.filter(entry => entry.event.type === 'information.received');
    const recognition = receipts.filter(entry => entry.event.type === 'information.received' && entry.event.actualMessage.type === 'teamRecognition');
    expect(recognition.map(entry => entry.event.type === 'information.received' && entry.event.recipientSeat)).toEqual(count===10?[2,3,1]:[2,1]);
    for (const entry of recognition) {
      expect(entry.event).toMatchObject({ channel: 'setup', actualMessage: { demons: [{ seat: 1 }], minions: expect.arrayContaining(count===10?[{seat:2},{seat:3}]:[{seat:2}]) } });
      expect(JSON.stringify(entry.event)).not.toContain('test-demon');
      expect(JSON.stringify(entry.event)).not.toContain('test-minion');
    }
    expect(receipts.some(entry => entry.event.type === 'information.received' && entry.event.actualMessage.type === 'demonBluffs')).toBe(true);
    expect(game.state.nightAwakened).toEqual([]);
  } finally { game.close(); }
});

it.each([5, 6])('skips default recognition and bluffs in a %i-player game', async count => {
  const game = await start(count);
  try {
    await game.dispatch({ type: 'enterNight' }, { kind: 'storyteller' });
    expect(game.state.journal.entries.some(entry => entry.event.type === 'information.received' && ['evilRecognition','demonBluffs'].includes(entry.event.actualMessage.type))).toBe(false);
  } finally { game.close(); }
});

it('routes an explicit delayed batch only to its recipients despite different displayed seats',async()=>{
 const clock={now:0};
 const game=await start(5,[{id:'test-system',plan:()=>[{key:'recognition',actorSeat:1,order:14,
 run:async ctx=>ctx.inform([4],{type:'evilRecognition',demon:{seat:1},minions:[{seat:2},{seat:3}]})}]}],clock);
 const night=game.dispatch({type:'enterNight'},{kind:'storyteller'});void night.catch(()=>{});
 try{
 await expect.poll(()=>game.getStorytellerContext().pendingInformation?.map(info=>info.recipientSeat)).toEqual([4]);
 clock.now=20000;game.tick();await night;
 expect(game.snapshot({kind:'storyteller'}).actionCards?.every(card=>card.displayRoleId!=='test-system')).toBe(true);
 for(const seat of [1,2,3,4,5]){
 const records=game.journalPage({kind:'player',seat},{afterOffset:0,epoch:'initial',limit:100}).entries;
 expect(records.some(entry=>entry.event.type==='information.received'&&entry.event.actualMessage.type==='evilRecognition')).toBe(seat===4);
 }
 }finally{game.close();await night.catch(()=>{});}
});
