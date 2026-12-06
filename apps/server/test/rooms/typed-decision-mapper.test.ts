import { expect, it } from 'vitest';
import type { GameSessionSnapshot } from '@ticktale/room';
import { mapGameSnapshot } from '../../src/application/rooms/view-mapper.js';
function map(question: unknown, kind = 'storyteller') {
 return mapGameSnapshot({gameId:'typed',lifecycle:'starting',busy:true,journalHead:0,journalEpoch:'game:seat1',decisions:[{decision:{id:'d1',kind,...(kind==='choose'?{ownerSeat:1}:{}),question},canAnswer:true}]} as unknown as GameSessionSnapshot)!.decisions[0]!;
}
it('preserves bounded information, fixed target and exact legal registration alternatives',()=>{
 const form={type:'information',shape:'role',field:'role',editable:true,targets:[2],roles:['imp','empath'],value:{type:'playerRole',player:{seat:2,alive:true},role:'empath'}};
 expect(map({type:'freeform',prompt:'信息',form})).toMatchObject({type:'information',information:form});
 const allowed=[{role:'recluse',team:'outsider'},{role:'imp',team:'demon'}];
 expect(map({type:'registerPlayer',prompt:'登记',player:{seat:2,alive:true},allowed})).toMatchObject({type:'registerPlayer',registration:{player:2,allowed}});
});
it('preserves a no-minions pair with no candidate pairs and optional Mayor choice',()=>{
 expect(map({type:'freeform',prompt:'无爪牙',form:{type:'pairInformation',pairs:[],allowNone:true,noneType:'noMinions'}})).toMatchObject({type:'pairInformation',pairs:[],allowNone:true,noneType:'noMinions'});
 expect(map({type:'choosePlayer',prompt:'镇长',candidates:[{seat:2,alive:true}],count:{min:0,max:1}})).toMatchObject({type:'choosePlayer',min:0,max:1});
});
it('allows Courtier and Philosopher to decline an optional role without consuming their ability', () => {
 const decision = map({type:'chooseRole',prompt:'选择角色，或保留能力',optional:true,candidates:[{id:'empath',team:'townsfolk'}]},'choose');
 expect(decision).toMatchObject({type:'chooseRole',roles:['empath'],allowNone:true,min:0,max:1});
 expect(map({type:'chooseRole',prompt:'选择角色',candidates:[{id:'empath',team:'townsfolk'}]},'choose')).toMatchObject({allowNone:false,min:1,max:1});
});
it('maps confirmation only for storyteller and strips reference/form secrets from player choices',()=>{
 const form={type:'confirmation'};const reference={impaired:true,protected:true,targets:[2]};
 expect(map({type:'freeform',prompt:'确认',form,reference})).toMatchObject({type:'confirmation',reference});
 const player=map({type:'choosePlayer',prompt:'选择',candidates:[{seat:2,alive:true}],count:{min:1,max:1},form,reference},'choose');
 expect(player.type).toBe('choosePlayer');expect(player).not.toHaveProperty('reference');expect(player).not.toHaveProperty('information');expect(player).not.toHaveProperty('registration');
});

it.each([
 {type:'dreamerInformation',targetSeat:2,goodRoles:['empath'],evilRoles:['imp'],pairs:[{goodRole:'empath',evilRole:'imp'}]},
 {type:'savantInformation',truthPolicy:'oneTrue'},
 {type:'artistInformation',question:'2号是恶魔吗？',answers:['yes','no','unknown']},
 {type:'madness',player:{seat:2,alive:true},evidence:'公开否认指定身份'},
 {type:'booleanRuling',yesLabel:'允许原恶魔击杀',noLabel:'阻止本次击杀'},
 {type:'roleListInformation',allowedRoleIds:['recluse','drunk'],minCount:0,maxCount:2,value:{type:'outsiderRoles',roles:[]}},
] as const)('preserves typed Sects storyteller form $type and keeps it out of player choices',form=>{
  const decision=map({type:'freeform',prompt:'裁定',form});expect(decision).toMatchObject({type:form.type,[form.type]:form});
  const player=map({type:'choosePlayer',prompt:'选择',candidates:[{seat:2,alive:true}],count:{min:1,max:1},form},'choose');
  expect(player.type).toBe('choosePlayer');expect(player).not.toHaveProperty(form.type);
});
