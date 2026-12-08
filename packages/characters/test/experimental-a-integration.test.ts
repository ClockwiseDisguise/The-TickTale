import { expect, it } from 'vitest';
import { createOfficialRegistry } from '../src/registry.js';
import { drunkDisguiseCandidates } from '../src/outsiders/drunk.js';
import { lunaticDisguiseCandidates } from '../src/outsiders/lunatic.js';
import { gameInformationSchema, type SetupCandidateView } from '@ticktale/core';
import { renderInformation } from '../src/reference.js';
const ids=['noble','steward','knight','shugenja','general','highpriestess','nightwatchman','fisherman','acrobat','farmer','snitch','fearmonger','xaan','ojo'];
it('registers the fourteen A-group roles and exposes new valid disguises',()=>{
  const registry=createOfficialRegistry();
  for(const id of ids)expect(registry.get(id),id).toBeDefined();
  expect(registry.all()).toHaveLength(125);
  const view={registry,scriptRoles:ids,seats:[],self:{seat:1,role:'drunk'}} as unknown as SetupCandidateView;
  for(const id of ids.filter(id=>registry.get(id)?.team==='townsfolk'))expect(drunkDisguiseCandidates(view),id).toContain(id);
  expect(lunaticDisguiseCandidates(view)).toContain('ojo');
});
it.each([
  {type:'noblePlayers',players:[{seat:1},{seat:2},{seat:3}]},
  {type:'stewardPlayer',player:{seat:2}},
  {type:'knightPlayers',players:[{seat:1},{seat:2}]},
  {type:'shugenjaDirection',direction:'clockwise'},
  {type:'generalAdvantage',advantage:'neither'},
  {type:'highPriestessPlayer',player:{seat:2}},
  {type:'nightwatchmanKnown',player:{seat:1}},
  {type:'fishermanAdvice',advice:'先听完发言'},
])('validates and renders $type for backend logs and AI',message=>{
  expect(renderInformation(gameInformationSchema.parse(message))).toBeTruthy();
});
