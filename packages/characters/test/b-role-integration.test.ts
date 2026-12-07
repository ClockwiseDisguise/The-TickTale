import { expect, it } from 'vitest';
import { createGameEngine, type GameId, type Team } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { createOfficialRegistry } from '../src/registry.js';
import { drunkDisguiseCandidates } from '../src/outsiders/drunk.js';

it('registers the three B-group roles and their Townsfolk simulation candidates', () => {
  const registry=createOfficialRegistry();
  expect(registry.all()).toHaveLength(96);
  for(const id of ['goblin','king','choirboy','alsaahir','princess','harpy']) expect(registry.get(id),id).toBeDefined();
  const candidates=drunkDisguiseCandidates({scriptRoles:['king','choirboy'],seats:[],self:{seat:1,role:'drunk'}} as Parameters<typeof drunkDisguiseCandidates>[0]);
  expect(candidates).toEqual(expect.arrayContaining(['king','choirboy']));
});

it.each([
  ['plague-doctor-goblin','plaguedoctor','goblin','outsider'],
  ['leviathan-king','leviathan','king','demon'],
  ['riot-king','riot','king','demon'],
])('keeps %s blocked even after a future counterpart is registered', async (id,counterpart,role,team) => {
  const registry=createOfficialRegistry();
  registry.register({id:counterpart!,team:team as Team,hooks:{}});
  const engine=createGameEngine({registry,gateway:createStubDecisionGateway([]),deferFirstNight:true,
    random:{next:()=>0,int:min=>min,pick:items=>items[0]!,shuffle:items=>items}});
  const base=['monk','chef','soldier','poisoner','imp'];
  await expect(engine.start({gameId:'b-pending' as GameId,script:{roles:[...base,counterpart!,role!],minPlayers:5,maxPlayers:5},
    seats:base.map((role,index)=>({seat:index+1,role})),options:{spectatorVisibility:'public'}})).rejects.toThrow('Unsupported interaction rules: '+id);
  expect(engine.initialized).toBe(false);
});
