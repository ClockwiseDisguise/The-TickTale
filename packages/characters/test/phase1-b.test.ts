import { describe, expect, it } from 'vitest';
import { createGameLoop, createInteractionRegistry, runNight, type CharacterPlugin, type PublicClaim } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { createTestHost } from '../../core/test/production-test-host.js';
import { testPlayer, testState } from '../../core/test/night-test-kit.js';
import { createCharacterRegistry } from '../src/registry.js';
import { damsel } from '../src/outsiders/damsel.js';
import { huntsman } from '../src/townsfolk/huntsman.js';
import { marionette } from '../src/minions/marionette.js';
import { phase12BInteractions } from '../src/interactions/phase12-b.js';
import { officialInteractions } from '../src/interactions/index.js';
import { pitHag } from '../src/minions/pit-hag.js';
import { magician } from '../src/townsfolk/magician.js';
import { snitch } from '../src/outsiders/snitch.js';
import { drunk, drunkDisguiseCandidates } from '../src/outsiders/drunk.js';
import { preacher } from '../src/townsfolk/preacher.js';
import { snakeCharmer } from '../src/townsfolk/snake-charmer.js';
import { poppyGrower } from '../src/townsfolk/poppy-grower.js';
import { validateGameSetup } from '@ticktale/core';

function fixture(roles: string[], answers: unknown[] = [], phase: 'day' | 'night' = 'night', extra: CharacterPlugin[] = []) {
  const defaults: CharacterPlugin[] = [damsel, huntsman, marionette,
    ...['chef', 'monk', 'empath'].map(id => ({ id, team: 'townsfolk' as const, hooks: {} })),
    { id: 'poisoner', team: 'minion', hooks: {} }, { id: 'imp', team: 'demon', hooks: {} }];
  const replacement = new Set(phase12BInteractions.map(rule => rule.id));
  const registry = createCharacterRegistry(defaults, createInteractionRegistry([...officialInteractions.all().filter(rule => !replacement.has(rule.id)), ...phase12BInteractions], 'phase12-b-test'));
  for (const plugin of extra) registry.register(plugin);
  const state = testState(phase, phase === 'day' ? 1 : 0, roles.map((role, i) => testPlayer(i + 1, { role, alignment: ['minion','demon'].includes(registry.get(role)!.team) ? 'evil' : 'good' })));
  const gateway = createStubDecisionGateway(answers, { autoConfirm: true });
  const host = createTestHost(state, registry, gateway);
  const ctx = (seat = 1) => host.factory.buildContext(state.players[seat - 1]!);
  const loop = createGameLoop({ state, registry, gateway, contexts: host.factory, deathResolver: host.deathResolver });
  return { state, registry, host, ctx, loop, run: () => runNight(state, { registry, buildContext: request => host.factory.buildNightContext(request) }),
    messages: () => state.journal.entries.flatMap(e => e.event.type === 'information.received' ? [{ audience: e.audience, message: e.event.actualMessage }] : []) };
}
const guess = (seat: number): PublicClaim => ({ type: 'roleGuess', ability: 'damsel', guesses: [{ target: { seat, alive: true }, role: 'damsel' }] });

describe('Phase 1B production paths', () => {
  it('informs actual Minions of Damsel, while Marionette keeps its good identity', async () => {
    const h = fixture(['damsel', 'poisoner', 'marionette', 'imp', 'monk']);
    await h.ctx(3).update(d => { d.state.marionette = { disguise: 'chef' }; });
    await h.run();
    expect(h.messages()).toEqual([{ audience: { kind: 'seat', seat: 2 }, message: { type: 'roleInPlay', role: 'damsel' } }]);
  });
  it('a bluff never consumes the single global Minion guess and a correct real guess ends the game', async () => {
    const h = fixture(['damsel', 'monk', 'poisoner', 'imp', 'chef'], [], 'day');
    await h.loop.publicClaim({ player: 2, claim: guess(1) });
    expect(h.state.verdict).toBeNull();
    await h.loop.publicClaim({ player: 3, claim: guess(1) });
    expect(h.state.verdict).toEqual({ winner: 'evil', reason: 'damsel-guessed' });
  });
  it('a wrong guess consumes the opportunity for every Minion including future roles', async () => {
    const h = fixture(['damsel', 'poisoner', 'poisoner', 'imp', 'monk'], [], 'day');
    await h.loop.publicClaim({ player: 2, claim: guess(5) });
    await h.loop.publicClaim({ player: 3, claim: guess(1) });
    expect(h.state.verdict).toBeNull();
    expect(h.ctx().gameFlags.get('damselGuessSpent')).toBe(true);
  });
  it('dead or poisoned Damsel cannot lose and does not consume the shared guess', async () => {
    for (const kind of ['poisoned', 'dead']) {
      const h = fixture(['damsel', 'poisoner', 'imp', 'monk', 'chef'], [], 'day');
      if (kind === 'dead') await h.ctx(4).kill({ seat: 1, alive: true });
      else await h.ctx().update(d => { d.effects.create({ target: 1, kind: 'poisoned' }); });
      await h.loop.publicClaim({ player: 2, claim: guess(1) });
      expect(h.state.verdict).toBeNull();
      expect(h.ctx().gameFlags.get('damselGuessSpent')).not.toBe(true);
    }
  });
  it('Huntsman transforms a poisoned Damsel and schedules the new first-night ability immediately', async () => {
    const h = fixture(['huntsman', 'damsel', 'imp', 'monk', 'poisoner'], [[2], 'chef'], 'night', [
      { id: 'chef', team: 'townsfolk', firstNightOrder: 10, hooks: { onFirstNight: async ctx => { await ctx.inform({ type: 'evilNeighborPairs', count: 7 }); } } },
    ]);
    await h.ctx().update(d => { d.effects.create({ target: 2, kind: 'poisoned' }); });
    await h.run();
    expect(h.state.players[1]!.role).toBe('chef');
    expect(h.messages().some(r => r.message.type === 'evilNeighborPairs' && r.message.count === 7)).toBe(true);
    expect(h.ctx().state.usesRemaining?.huntsman).toBe(0);
  });
  it('simulated Huntsman consumes only its private simulated use without transforming anyone', async () => {
    const h = fixture(['monk', 'damsel', 'imp', 'chef', 'poisoner'], [[2]]);
    const simulated = Object.assign(h.ctx().simulate('huntsman', ['pretend']), { nightNumber: 1 });
    await huntsman.hooks.onFirstNight?.(simulated);
    expect(h.state.players[1]!.role).toBe('damsel');
    expect((h.ctx().state.pretend as { usesRemaining?: { huntsman?: number } })?.usesRemaining?.huntsman).toBe(0);
  });
  it('Marionette simulates the selected good character and survives death/role change without retaining fake effects', async () => {
    const h = fixture(['marionette', 'damsel', 'imp', 'chef', 'poisoner'], ['huntsman', [2]]);
    expect(await marionette.hooks.onSetup?.(h.ctx())).toEqual({ role: 'huntsman', alignment: 'good' });
    await h.run();
    expect(h.state.players[1]!.role).toBe('damsel');
    expect((h.ctx().state.marionette as { simulatedState: { usesRemaining: { huntsman: number } } }).simulatedState.usesRemaining.huntsman).toBe(0);
    await h.ctx(4).kill({ seat: 1, alive: true });
    await h.ctx(4).changeRole({ seat: 1, alive: false }, 'chef');
    expect(h.ctx().state.marionette).toBeUndefined();
  });
  it.each(['spy', 'widow'])('%s continues to poison later Damsels after leaving play', async reader => {
    const h = fixture(['damsel', reader, 'imp', 'poisoner', 'monk'], [], 'day', [{ id: reader, team: 'minion', hooks: {} }]);
    await damsel.hooks.onSetup?.(h.ctx());
    expect(h.ctx().self.status.poisoned).toBe(true);
    await h.ctx(5).changeRole({ seat: 2, alive: true }, 'chef');
    await h.ctx(5).changeRole({ seat: 1, alive: true }, 'monk');
    expect(h.ctx().self.status.poisoned).toBe(false);
    await h.ctx(5).changeRole({ seat: 1, alive: true }, 'damsel');
    expect(h.ctx().self.status.poisoned).toBe(true);
    await h.loop.publicClaim({ player: 4, claim: guess(1) });
    expect(h.state.verdict).toBeNull();
  });
  it('Pit Hag creates the Damsel on the Storyteller-selected player', async () => {
    const h = fixture(['pithag', 'monk', 'imp', 'poisoner', 'chef'], [[2], 'damsel', [5]], 'night', [pitHag]);
    h.state.dayNumber = 1;
    await h.run();
    expect(h.state.players[1]!.role).toBe('monk');
    expect(h.state.players[4]!.role).toBe('damsel');
  });
  it('Marionette is absent from other Minions recognition, while the Demon sees it', async () => {
    const h = fixture(['imp','marionette','poisoner','monk','monk','monk','monk'], [true, true, ['chef','empath','damsel']]);
    await h.ctx(2).update(d => { d.state.marionette = { disguise: 'chef' }; });
    await h.loop.start();
    const recognitions = h.messages().filter(r => r.message.type === 'teamRecognition');
    expect(recognitions.map(r => r.audience)).toEqual([{ kind:'seat',seat:3 },{ kind:'seat',seat:1 }]);
    expect(recognitions[0]!.message).toMatchObject({ minions: [{seat:3}] });
    expect(recognitions[1]!.message).toMatchObject({ minions: [{seat:2},{seat:3}] });
  });
  it('首夜互认后舞蛇人成为恶魔，只告知新身份，不再发放互认和伪装', async () => {
    const bluffs = ['chef', 'empath', 'damsel'];
    const h = fixture(['snakecharmer', 'imp', 'poisoner', 'monk', 'monk', 'monk', 'monk'],
      [true, true, bluffs, [2]], 'night', [snakeCharmer]);
    await h.loop.start();
    expect(h.messages().filter(r => r.audience.kind === 'seat' && r.audience.seat === 1).map(r => r.message))
      .toEqual([{ type: 'identity', role: 'imp', alignment: 'evil' }]);
    expect(h.messages().filter(r => r.message.type === 'teamRecognition').map(r => r.audience))
      .toEqual([{ kind: 'seat', seat: 3 }, { kind: 'seat', seat: 2 }]);
    expect(h.messages().filter(r => r.message.type === 'demonBluffs').map(r => r.audience))
      .toEqual([{ kind: 'seat', seat: 2 }]);
  });
  it.each([[12, [2, 1]], [60, [2]]] as const)('初始爪牙只有提线木偶，行动值 %i 新增的爪牙仅在互认前加入才收到信息', async (order, recipients) => {
    const h = fixture(['new-minion', 'imp', 'marionette', 'monk', 'monk', 'monk', 'monk'],
      [true, true, ['chef', 'empath', 'damsel'], true], 'night', [{
        id: 'new-minion', team: 'townsfolk', firstNightOrder: order,
        hooks: { onFirstNight: async ctx => { await ctx.changeRole(ctx.self, 'poisoner'); } },
      }]);
    await h.ctx(3).update(d => { d.state.marionette = { disguise: 'monk' }; });
    await h.loop.start();
    expect(h.state.players[0]!.role).toBe('poisoner');
    expect(h.messages().filter(r => r.message.type === 'teamRecognition').map(r => r.audience))
      .toEqual(recipients.map(seat => ({ kind: 'seat', seat })));
  });
  it.each([[60, 2], [100, 1]])('罂粟种植者在行动值 %i 死亡时只向当时的双方互认一次，伪装仍只发给初始恶魔', async (order, demon) => {
    const bluffs = ['chef', 'empath', 'damsel'];
    const answers = order === 60 ? [bluffs, true, true, [2]] : [bluffs, [2], true, true];
    const h = fixture(['snakecharmer', 'imp', 'poisoner', 'poppygrower', 'trigger', 'monk', 'monk'],
      answers, 'night', [snakeCharmer, poppyGrower, {
        id: 'trigger', team: 'townsfolk', firstNightOrder: order,
        hooks: { onFirstNight: async ctx => { await ctx.kill({ seat: 4, alive: true }); } },
      }]);
    await h.loop.start();
    expect(h.state.players[0]!.role).toBe('imp');
    expect(h.messages().filter(r => r.message.type === 'teamRecognition')).toMatchObject([
      { audience: { seat: 3 }, message: { demons: [{ seat: demon }] } },
      { audience: { seat: demon }, message: { minions: [{ seat: 3 }] } },
    ]);
    expect(h.messages().filter(r => r.message.type === 'demonBluffs').map(r => r.audience))
      .toEqual([{ kind: 'seat', seat: 2 }]);
  });
  it('a living Magician makes both Demon neighbors possible Marionettes', async () => {
    const h = fixture(['imp','marionette','poisoner','monk','magician','monk','monk'], [true, true, ['chef','empath','damsel']], 'night', [magician]);
    await h.ctx(2).update(d => { d.state.marionette = { disguise: 'chef' }; });
    await h.loop.start();
    const demonInfo = h.messages().find(r => r.audience.kind === 'seat' && r.audience.seat === 1 && r.message.type === 'teamRecognition')!;
    expect(demonInfo.message).toMatchObject({ minions: expect.arrayContaining([{seat:2},{seat:7}]) });
  });
  it('validates every Snitch group before disclosing any of the bluffs', async () => {
    const h = fixture(['snitch','marionette','imp','poisoner','monk'], [[['chef','empath','damsel'], ['chef','chef','damsel']]], 'night', [snitch]);
    await expect(h.run()).rejects.toThrow(/scripted answer did not pass validation/);
    expect(h.messages().filter(r => r.message.type === 'demonBluffs')).toEqual([]);
  });
  it('Snitch cannot deliver Minion bluffs to Marionette', async () => {
    const h = fixture(['snitch','marionette','imp','poisoner','monk'], [[['chef','empath','damsel'], ['chef','empath','damsel']]], 'night', [snitch]);
    await h.ctx(2).update(d => { d.state.marionette = { disguise: 'chef' }; });
    await h.run();
    expect(h.messages().filter(r => r.message.type === 'demonBluffs').map(r => r.audience)).toEqual([{ kind:'seat',seat:4 }]);
  });
  it('Drunk resolves newly registered Townsfolk dynamically and simulates Huntsman safely', async () => {
    const h = fixture(['drunk','damsel','imp','poisoner','monk'], ['huntsman',[2]], 'night', [drunk]);
    expect(drunkDisguiseCandidates({ registry:h.registry, scriptRoles:['drunk','huntsman'], seats:[] })).toEqual(['huntsman']);
    await drunk.hooks.onSetup?.(h.ctx());
    await h.run();
    expect(h.state.players[1]!.role).toBe('damsel');
    expect((h.ctx().state.drunk as {simulatedState:{usesRemaining:{huntsman:number}}}).simulatedState.usesRemaining.huntsman).toBe(0);
  });
  it('Preacher cannot reveal Marionette even after silencing its ability', async () => {
    const h=fixture(['preacher','marionette','imp','chef','poisoner'],[[2]],'night',[preacher]);
    await h.ctx(2).update(d=>{d.state.marionette={disguise:'monk'};});
    await h.run();
    expect(h.ctx(2).ability.active).toBe(false);
    expect(h.messages().some(r=>r.message.type==='preacherChosen')).toBe(false);
  });
  it('real Marionette setup applies the Huntsman dependency and requires a Demon neighbor',()=>{
    const h=fixture(['imp','marionette','damsel','chef','empath','monk','extra'],[],'night',[{id:'extra',team:'townsfolk',hooks:{}}]);
    const input={players:h.state.players,scriptRoles:h.registry.all().map(p=>p.id),setupChoices:new Map([[2,{disguise:'huntsman'}]])};
    expect(validateGameSetup(input,h.registry).ok).toBe(true);
    const missing=validateGameSetup({...input,players:h.state.players.map(p=>p.role==='damsel'?{...p,role:'huntsman'}:p)},h.registry);
    expect(missing.issues.some(i=>i.code==='missing-extra-role')).toBe(true);
    const away=validateGameSetup({...input,players:h.state.players.map(p=>p.seat===1?{...p,role:'extra',alignment:'good' as const}:p.seat===5?{...p,role:'imp',alignment:'evil' as const}:p)},h.registry);
    expect(away.issues.some(i=>i.code==='demon-neighbor-required')).toBe(true);
  });
  it('an impaired granter cannot activate a granted Magician Marionette ambiguity',async()=>{
    const h=fixture(['imp','marionette','poisoner','monk','monk','monk','provider'],[true,true,['chef','empath','damsel']],'night',[magician,{id:'provider',team:'townsfolk',hooks:{}}]);
    await h.ctx(2).update(d=>{d.state.marionette={disguise:'chef'};});
    await h.ctx(7).grantAbility!({seat:1,role:'magician',impairmentMode:'granter'});
    await h.ctx(7).update(d=>{d.effects.create({target:7,kind:'poisoned'});});
    await h.loop.start();
    const info=h.messages().find(r=>r.audience.kind==='seat'&&r.audience.seat===1&&r.message.type==='teamRecognition')!;
    expect(info.message).toMatchObject({minions:[{seat:2},{seat:3}]});
  });
  it('the first shared guess is evaluated by every actual Damsel instance including grants',async()=>{
    const h=fixture(['damsel','monk','imp','poisoner','chef'],[],'day');
    await h.ctx(2).grantAbility!({role:'damsel'});
    await h.loop.publicClaim({player:4,claim:guess(2)});
    expect(h.state.verdict).toEqual({winner:'evil',reason:'damsel-guessed'});
  });
  it('a later distinct guess cannot reuse the accepted shared guess across Damsel instances',async()=>{
    const h=fixture(['damsel','monk','imp','poisoner','chef'],[],'day');
    await h.ctx(2).grantAbility!({role:'damsel'});
    await h.loop.publicClaim({player:4,claim:guess(5)});
    await h.loop.publicClaim({player:4,claim:guess(2)});
    expect(h.state.verdict).toBeNull();
  });
});
