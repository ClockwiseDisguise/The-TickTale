import {expect,it} from 'vitest';
import * as core from '../src/index.js';
import {makeRegistry,testPlayer,testState} from './night-test-kit.js';
import {createTestHost} from './production-test-host.js';

const description={id:'one-two',participants:['one','two'],revision:'r1',source:{url:'https://example.com/r1',checkedAt:'2026-12-06'},publicText:'公开组合规则',support:'automatic' as const};
it('extends declared character candidates with unique script roles through registered policies', () => {
  const interactions = core.createInteractionRegistry([{...description, hooks:{characterCandidates:()=>['two','two','missing']}}], 'rules-1');
  const registry = {...makeRegistry([{id:'one',team:'townsfolk',hooks:{}},{id:'two',team:'minion',hooks:{}}]), interactions};
  const state = testState('night',1,[testPlayer(1,{role:'one'})]);
  const ctx = createTestHost(state,registry).factory.buildContext(state.players[0]!);
  expect(ctx.interactions.characterCandidates({purpose:'test-choice',candidates:['one']})).toEqual(['one','two']);
  expect(state.journal.entries).toContainEqual(expect.objectContaining({audience:{kind:'truth'},event:expect.objectContaining({type:'interaction.applied',stage:'characterCandidates'})}));
});
it('validates a closed registry and exposes only script-based public descriptions',()=>{
  const registry=core.createInteractionRegistry([{...description,hooks:{}}],'rules-1');
  expect(registry.forScript(['one'])).toEqual([]);
  const entries=registry.forScript(['one','two']);
  expect(entries).toEqual([description]);
  expect(entries[0]).not.toHaveProperty('hooks');
  expect(Object.isFrozen(entries[0])).toBe(true);
  expect(()=>core.createInteractionRegistry([{...description,hooks:{}},{...description,hooks:{}}],'rules-1')).toThrow(/duplicate/i);
});
it('combines forecast evidence and denies a transition when any matching policy denies it',()=>{
  const interactions=core.createInteractionRegistry([{...description,hooks:{forecastWakes:()=>[2,2],allowsAlignmentChange:()=>false}}],'rules-1');
  const registry={...makeRegistry([{id:'one',team:'townsfolk',hooks:{}}]),interactions};
  const state=testState('night',1,[testPlayer(1,{role:'one'})]);
  const ctx=createTestHost(state,registry).factory.buildContext(state.players[0]!);
  expect(ctx.interactions.forecastWakes()).toEqual([2]);
  expect(ctx.interactions.allowsAlignmentChange({seat:1,alive:true},'evil')).toBe(false);
  expect(state.journal.entries.some(entry=>entry.audience.kind==='public')).toBe(false);
});
it('records simulated attack intent independently of death and preserves historical identity',async()=>{
  const registry=makeRegistry([{id:'one',team:'outsider',hooks:{}},{id:'two',team:'demon',hooks:{}}]);
  const state=testState('night',1,[testPlayer(1,{role:'one'}),testPlayer(2,{role:'two'})]);
  const host=createTestHost(state,registry);
  const simulated=host.factory.buildContext(state.players[0]!).simulate('two',['fake']);
  await simulated.action.run('kill',async()=>{simulated.attack.record({kind:'attack',targets:[2]});});
  state.players[0]!.role='two';
  const attack=host.factory.buildContext(state.players[1]!).history.attacks[0]!;
  expect(attack).toMatchObject({actor:1,role:'two',sourceRole:'one',mode:'simulated',targets:[2],kind:'attack',night:2});
  expect(attack.abilityInstanceId).toContain('simulated');
  expect(state.players.every(player=>player.alive)).toBe(true);
  expect(state.journal.entries.filter(e=>e.event.type==='attack.declared').every(e=>e.audience.kind==='truth')).toBe(true);
});

it.each(['attack', 'charge', 'pass'] as const)('preserves nested borrowed/simulated lineage and the living Demon snapshot for %s declarations', async kind => {
  const registry = makeRegistry([{id: 'owner', team: 'townsfolk', hooks: {}}, {id: 'borrowed', team: 'outsider', hooks: {}}, {id: 'fake', team: 'demon', hooks: {}}]);
  const state = testState('night', 1, [testPlayer(1, {role: 'owner'}), testPlayer(2, {role: 'fake'}), testPlayer(3, {role: 'fake', registeredDead: true})]);
  const host = createTestHost(state, registry);
  const grant = await host.factory.buildContext(state.players[0]!).grantAbility!({ role: 'borrowed', statePath: ['borrowed'] });
  const simulated = host.factory.buildGrantedContext!(grant).simulate('fake', ['simulated']);
  await simulated.action.run('declare', async () => {
    simulated.attack.record({kind, targets: kind === 'attack' ? [2] : []});
    simulated.action.resolve({outcome: 'ineffective'});
  });
  state.players[2]!.alive = false;
  const history = host.factory.buildContext(state.players[0]!).history;
  const lineage = [{role: 'owner', mode: 'actual'}, {role: 'borrowed', mode: 'actual'}, {role: 'fake', mode: 'simulated'}];
  expect(history.attacks[0]).toMatchObject({sourceRole: 'owner', abilityLineage: lineage, livingDemonSeats: [2, 3]});
  expect(history.resolutions[0]).toMatchObject({sourceRole: 'owner', abilityLineage: lineage});
  const started = state.journal.entries.find(entry => entry.event.type === 'action.started');
  expect(started).toMatchObject({event: {abilityLineage: lineage}});
});

it('audits only role-change policies that actually update their constraints', async () => {
  const interactions = core.createInteractionRegistry([
    {...description, hooks: {onRoleChanged: async () => true}},
    {...description, id: 'idle-policy', hooks: {onRoleChanged: async () => false}},
  ], 'rules-1');
  const registry = {...makeRegistry([{id: 'one', team: 'townsfolk', hooks: {}}, {id: 'two', team: 'townsfolk', hooks: {}}]), interactions};
  const state = testState('night', 1, [testPlayer(1, {role: 'one'})]);
  await createTestHost(state, registry).factory.buildContext(state.players[0]!).changeRole(state.players[0]!, 'two');
  const applied = state.journal.entries.filter(entry => entry.event.type === 'interaction.applied');
  expect(applied).toHaveLength(1);
  expect(applied[0]).toMatchObject({audience: {kind: 'truth'}, event: {ruleId: 'one-two', stage: 'roleChange'}});
});

it('rejects a restored game whose frozen interaction version differs from the host', () => {
  const registry = {...makeRegistry([{id: 'one', team: 'townsfolk', hooks: {}}]), interactions: core.createInteractionRegistry([], 'new')};
  const state = testState('night', 1, [testPlayer(1, {role: 'one'})]);
  Object.assign(state.setup, {interactionRules: {version: 'old', rules: []}});
  expect(() => createTestHost(state, registry)).toThrow(/interaction.*version/i);
});

it('rejects changed rule revisions even if the host reuses the release version', () => {
  const interactions = core.createInteractionRegistry([{...description, revision: 'r2', hooks: {}}], 'rules-1');
  const registry = {...makeRegistry([{id: 'one', team: 'townsfolk', hooks: {}}]), interactions};
  const state = testState('night', 1, [testPlayer(1, {role: 'one'})]);
  Object.assign(state.setup, {interactionRules: {version: 'rules-1', rules: [description]}});
  expect(() => createTestHost(state, registry)).toThrow(/interaction.*revision/i);
});
