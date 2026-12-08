import { expect, it } from 'vitest';
import type { AccountId, RoomId } from '@ticktale/core';
import { createInMemoryJoinThrottle, createInMemoryRoomRepository, createRoomManager } from '../src/index.js';
import { randomRolePresets, roomConfigurationView, startSeats } from '../src/preparation.js';
import { createHumanRoom, createTestGameIds, createTestRandom, createTestRegistry, createTestRoomKeyHasher } from './test-kit.js';

it('prepares a virtual Demon bag through the existing room readiness and start path', async () => {
  const registry=createTestRegistry();
  registry.register({id:'other-minion',team:'minion',hooks:{}});
  registry.register({id:'token-demon',team:'demon',setup:{virtual:true,noStartingDemon:true,minionDelta:1},hooks:{}});
  const repository=createInMemoryRoomRepository();
  const manager=createRoomManager({registry,repository,random:createTestRandom(),roomId:()=> '700001' as RoomId,gameId:createTestGameIds(),now:()=>1000,keys:createTestRoomKeyHasher(),joinThrottle:createInMemoryJoinThrottle()});
  const host='host' as AccountId;
  try {
    const created=await createHumanRoom(manager,{accountId:host,displayName:'主持'},{title:'特殊恶魔底座',roomKey:'Night-26',seatCount:5});
    for(let seat=1;seat<=5;seat++) { const accountId=`p${seat}` as AccountId; await manager.join(created.id,{accountId,displayName:accountId},'Night-26'); await manager.sit(created.id,accountId,seat); }
    await manager.setScript(created.id,host,{id:'virtual',name:'虚拟恶魔',roles:['washerwoman','librarian','investigator','poisoner','other-minion','token-demon'],minPlayers:5,maxPlayers:5});
    const room=(await repository.find(created.id))!;
    const prepared={...room,rolePresets:randomRolePresets(room,registry,createTestRandom())};
    const view=roomConfigurationView(prepared,registry);
    expect(view.readiness.canStart).toBe(true);
    expect(view.distribution.target).toEqual({townsfolk:3,outsider:0,minion:2,demon:0});
    expect(view.presetCandidates.every(seat=>!seat.roles.includes('token-demon'))).toBe(true);
    expect(startSeats(prepared,registry).seats).toHaveLength(5);
    expect(prepared.rolePresets.some(preset=>preset.role==='token-demon')).toBe(false);
  } finally { manager.dispose(); }
});
