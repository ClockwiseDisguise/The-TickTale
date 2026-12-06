import {expect,it} from 'vitest';
import {createGameSession} from '../src/game-session.js';
import {createTestRandom,createTestRegistry} from './test-kit.js';
import {officialInteractions} from '../../characters/src/interactions/index.js';
import type {GameId,RoomId} from '@ticktale/core';

it('publishes the frozen script rule list to everyone even when neither character is in play',async()=>{
  const registry={...createTestRegistry(),interactions:officialInteractions};
  const session=createGameSession({roomId:'rules-room' as RoomId,gameId:'rules-game' as GameId,registry,random:createTestRandom(),manualProgression:true});
  const roles=['washerwoman','librarian','investigator','poisoner','imp'];
  // Metadata selection is based on the entire script; stub registration needs no hidden ability.
  registry.register({id:'sage',team:'townsfolk',hooks:{}});registry.register({id:'recluse',team:'outsider',hooks:{}});
  try{
    await session.start({gameId:'rules-game' as GameId,script:{roles:[...roles,'sage','recluse'],minPlayers:5,maxPlayers:5},seats:roles.map((role,i)=>({seat:i+1,role})),options:{spectatorVisibility:'public'}});
    const player=session.snapshot({kind:'player',seat:1}).interactionRules;
    const spectator=session.snapshot({kind:'spectator'}).interactionRules;
    const storyteller=session.snapshot({kind:'storyteller'}).interactionRules;
    expect(player).toEqual(spectator);expect(player).toEqual(storyteller);
    expect(player).toMatchObject({version:officialInteractions.version,rules:[{id:'recluse-sage'}]});
    expect(JSON.stringify(player)).not.toContain('active');
    expect(JSON.stringify(player)).not.toContain('seat');
  }finally{session.close();}
});
