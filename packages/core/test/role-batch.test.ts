import { describe, expect, it } from 'vitest';
import { RoleChangeError, createGameEngine, createInteractionRegistry, createDecisionGateway, randomSetupPresets, validateSetup } from '../src/index.js';
import type { CharacterPlugin, GameId, PluginContext } from '../src/index.js';
import { testPlayer, testState, makeRegistry } from './night-test-kit.js';
import { createTestHost } from './production-test-host.js';
import { createStubDecisionGateway } from '../src/testing/index.js';

const random = { next: () => 0, int: (min: number) => min, pick: <T>(items: readonly T[]) => items[0]!, shuffle: <T>(items: readonly T[]) => [...items] };
const role = (id: string, hooks: CharacterPlugin['hooks'] = {}, team: CharacterPlugin['team'] = 'townsfolk'): CharacterPlugin => ({ id, hooks, team });
const table = (ctx: PluginContext) => ctx.players.map(p => p.role).join(',');

describe('batch identity changes', () => {
  function host() {
    const calls: string[] = [];
    const hooks: CharacterPlugin['hooks'] = {
      onAbilityLost: async ctx => { calls.push('lost ' + table(ctx)); },
      onSetup: ctx => { calls.push('setup ' + table(ctx)); return { role: 'known-' + ctx.self.role, alignment: ctx.self.alignment }; },
      onRoleChanged: async ctx => { calls.push('changed ' + table(ctx)); },
    };
    const plugins = [role('alpha', hooks), role('beta', hooks), role('gamma')];
    const registry = { ...makeRegistry(plugins), interactions: createInteractionRegistry([{
      id:'exclusive', revision:'r1', participants:['alpha','gamma'], source:{url:'https://example.com',checkedAt:'2026-12-08'}, publicText:'Exclusive', support:'automatic',
      hooks:{ allowsRoleChange: (ctx, target, nextRole) => {
        const roles = ctx.players.map(p => p.seat === target.seat ? nextRole : p.role);
        return !(roles.includes('alpha') && roles.includes('gamma'));
      } },
    }], 'r1') };
    const state = testState('day', 1, [testPlayer(1, {role:'alpha',alignment:'evil'}), testPlayer(2, {role:'beta'})]);
    const { factory } = createTestHost(state, registry);
    const ctx = factory.buildContext(state.players[0]!);
    return { state, ctx, calls };
  }

  it('runs loss against old table then setup and observers against the complete swap', async () => {
    const {state, ctx, calls} = host();
    await ctx.update(draft => { draft.effects.create({target:2,kind:'poisoned'}); });
    await ctx.grantAbility!({ seat:2, role:'gamma',statePath:['borrowed'] });
    calls.length = 0;
    const identities = await ctx.changeRoles([{seat:1,nextRole:'beta'},{seat:2,nextRole:'alpha'}], {enforceRoleLimits:true});
    expect(calls).toEqual(['lost alpha,beta','lost alpha,beta','setup beta,alpha','setup beta,alpha',...Array(4).fill('changed beta,alpha')]);
    expect([...identities]).toEqual([[1,{role:'known-beta',alignment:'evil'}],[2,{role:'known-alpha',alignment:'good'}]]);
    expect(state.grantedAbilities).toEqual([]);
    expect(state.players[1]!.status.effects[0]!.state).toBe('ended');
  });

  it('initializes and notifies only surviving incarnations after a valid nested role change', async () => {
    const calls: string[]=[];
    const state=testState('day',1,[testPlayer(1,{role:'a'}),testPlayer(2,{role:'b'}),testPlayer(3,{role:'observer'})]);
    const registry=makeRegistry([
      role('x',{onSetup:async ctx=>{await ctx.changeRoles([{seat:2,nextRole:'z'}]);}}),
      role('y',{onSetup:ctx=>{calls.push('setup y '+ctx.self.role);}}),
      role('z',{onSetup:()=>{calls.push('setup z');return {role:'mask-z',alignment:'good'};}}),
      role('observer',{onRoleChanged:async (ctx,event)=>{calls.push(event.after+' '+ctx.players.find(p=>p.seat===event.player.seat)!.role);}}),
    ]);
    const {factory}=createTestHost(state,registry);
    const result=await factory.buildContext(state.players[0]!).changeRoles([{seat:1,nextRole:'x'},{seat:2,nextRole:'y'}]);
    expect(calls).toEqual(['setup z','z z','x x']);
    expect(result.get(2)).toEqual({role:'mask-z',alignment:'good'});
  });

  it('waits for a competing replacement to finish its hidden identity setup before returning the affected seat', async () => {
    function gate() {
      let open!: () => void;
      const wait = new Promise<void>(resolve => {open=resolve;});
      return {wait,open};
    }
    const opening=gate(), releaseOpening=gate(), replacing=gate(), releaseReplacing=gate();
    const state=testState('day',1,[testPlayer(1,{role:'a'}),testPlayer(2,{role:'b'})]);
    const registry=makeRegistry([
      role('x',{onSetup:async()=>{opening.open();await releaseOpening.wait;}}),role('y'),
      role('z',{onSetup:async()=>{replacing.open();await releaseReplacing.wait;return {role:'mask-z',alignment:'good'};}}),
    ]);
    const {factory}=createTestHost(state,registry);
    const actor=factory.buildContext(state.players[0]!);
    const first=actor.changeRoles([{seat:1,nextRole:'x'},{seat:2,nextRole:'y'}]);
    await opening.wait;
    const replacement=actor.changeRoles([{seat:2,nextRole:'z'}]);
    await replacing.wait;
    releaseOpening.open();
    const prematurelyResolved=await Promise.race([first.then(()=>true),new Promise<boolean>(r=>setTimeout(()=>r(false),0))]);
    releaseReplacing.open();
    await replacement;
    expect((await first).get(2)).toEqual({role:'mask-z',alignment:'good'});
    expect(prematurelyResolved).toBe(false);
  });

  it.each([false,true])('waits for pending perception on same-role requests from a separate context (alignment %s)',async alignment=>{
    let started!:()=>void,release!:()=>void;
    const open=new Promise<void>(r=>{started=r;}), hold=new Promise<void>(r=>{release=r;});
    const state=testState('day',1,[testPlayer(1,{role:'before'})]);
    const registry=makeRegistry([role('concealed',{onSetup:async ctx=>{
      const inner=await ctx.changeRoles([{seat:1,nextRole:'concealed'}]);
      started();
      await hold;
      expect(inner.has(1)).toBe(false);
      return {role:'mask',alignment:'good'};
    }})]);
    const {factory}=createTestHost(state,registry);
    const first=factory.buildContext(state.players[0]!).changeRoles([{seat:1,nextRole:'concealed'}]);
    await open;
    const independent=factory.buildContext(state.players[0]!);
    const result=independent.changeRoles([{seat:1,nextRole:'concealed',...(alignment ? {alignment:'evil' as const} : {})}]);
    const early=await Promise.race([result.then(()=>true),new Promise<boolean>(r=>setTimeout(()=>r(false),0))]);
    release();
    const [perception]=await Promise.all([result,first]);
    expect(early).toBe(false);
    expect(perception.get(1)).toEqual({role:'mask',alignment:alignment ? 'evil':'good'});
  });

  it('omits a pending peer in the setup call chain while its outer batch is waiting to initialize it',async()=>{
    const state=testState('day',1,[testPlayer(1,{role:'before'}),testPlayer(2,{role:'old'})]);
    let nested: ReadonlyMap<number,unknown> | undefined;
    const registry=makeRegistry([
      role('x',{onSetup:async ctx=>{nested=await ctx.changeRoles([{seat:2,nextRole:'y'}]);}}),
      role('y',{onSetup:()=>({role:'mask-y',alignment:'good'})}),
    ]);
    const {factory}=createTestHost(state,registry);
    const result=await factory.buildContext(state.players[0]!).changeRoles([{seat:1,nextRole:'x'},{seat:2,nextRole:'y'}]);
    expect(nested?.has(2)).toBe(false);
    expect(result.get(2)).toEqual({role:'mask-y',alignment:'good'});
  });

  it.each(['direct','nested','simulate'] as const)('releases external suspensions owned by a revoked grant and its %s binding',async mode=>{
    const state=testState('day',1,[testPlayer(1,{role:'changing'}),testPlayer(2,{role:'poison'}),testPlayer(3,{role:'target'})]);
    const registry={...makeRegistry([role('next'),role('suspender'),role('nested')]),interactions:createInteractionRegistry([{
      id:'status',revision:'r1',participants:['next','target'],source:{url:'https://example.com',checkedAt:'2026-12-08'},publicText:'status',support:'automatic',
      hooks:{allowsRoleChange:ctx=>ctx.players[2]!.status.poisoned},
    }],'r1')};
    const {factory}=createTestHost(state,registry);
    const former=factory.buildContext(state.players[0]!);
    const poison=factory.buildContext(state.players[1]!);
    await poison.update(d=>{d.effects.create({target:3,kind:'poisoned'});});
    const effect=state.players[2]!.status.effects[0]!.id;
    const grant=await former.grantAbility!({seat:2,role:'suspender'});
    const granted=factory.buildGrantedContext!(grant);
    const bound=mode==='direct' ? granted
      : mode==='nested' ? factory.buildGrantedContext!(await granted.grantAbility!({role:'nested',statePath:['nested']}))
      : granted.simulate('nested',['nested']);
    await bound.update(d=>{d.effects.suspend(effect,{reason:'pause'});});
    expect(former.players[2]!.status.poisoned).toBe(false);
    await former.changeRoles([{seat:1,nextRole:'next'}]);
    expect(former.players[2]!.status.poisoned).toBe(true);
    expect(state.players[2]!.status.effects[0]!.suspensions).toEqual([]);
  });

  it('preserves private storyteller grant memory for projected ability queries',async()=>{
    const state=testState('day',1,[testPlayer(1,{role:'owner'}),testPlayer(2,{role:'changing'})]);
    const registry={...makeRegistry([role('next'),{...role('gift',{onSetup:async ctx=>{await ctx.update(d=>{d.state.enabled=true;});}}),
      providedAbilities:ctx=>ctx.state.enabled ? ['derived']:[],
    }]),interactions:createInteractionRegistry([{
      id:'memory',revision:'r1',participants:['owner','next'],source:{url:'https://example.com',checkedAt:'2026-12-08'},publicText:'memory',support:'automatic',
      hooks:{allowsRoleChange:ctx=>ctx.abilityIsEffective({seat:0,alive:true},'derived')},
    }],'r1')};
    const {factory}=createTestHost(state,registry);
    const ctx=factory.buildContext(state.players[0]!);
    await ctx.grantAbility!({seat:0,role:'gift'});
    expect(ctx.abilityIsEffective({seat:0,alive:true},'derived')).toBe(true);
    await ctx.changeRoles([{seat:2,nextRole:'next'}]);
    expect(state.players[1]!.role).toBe('next');
    expect(ctx.abilityIsEffective({seat:0,alive:true},'derived')).toBe(true);
  });

  it.each(['status','registration','choice','death'] as const)('propagates setup dependencies through %s reactions',async path=>{
    const state=testState('night',1,[testPlayer(1,{role:'before'}),testPlayer(2,{role:'old'}),testPlayer(3,{role:'watch'})]);
    const reads: boolean[]=[];
    const read=async(ctx:PluginContext)=>{reads.push((await ctx.changeRoles([{seat:2,nextRole:'y'}])).has(2));};
    const registry=makeRegistry([
      role('x',{onSetup:async ctx=>{
        if(path==='status') await ctx.update(d=>{d.effects.create({target:3,kind:'poisoned'});});
        if(path==='registration') await ctx.registration.status(ctx.players[2]!);
        if(path==='choice') await ctx.choose.player({prompt:'choose',candidates:[ctx.players[2]!]});
        if(path==='death') await ctx.kill(ctx.players[2]!);
      }}),
      role('y',{onSetup:()=>({role:'mask-y',alignment:'good'})}),
      role('watch',{onStatusChanged:async ctx=>{if(path==='status')await read(ctx);},
        onStatusRegistration:async(ctx,event)=>{await read(ctx);return event.truth;},
        onChosen:async ctx=>{await read(ctx);}, onDeath:async ctx=>{await read(ctx);}}),
    ]);
    const {factory}=createTestHost(state,registry,createStubDecisionGateway([[3]]));
    const result=await factory.buildContext(state.players[0]!).changeRoles([{seat:1,nextRole:'x'},{seat:2,nextRole:'y'}]);
    expect(reads).toEqual([false]);
    expect(result.get(2)?.role).toBe('mask-y');
  },1000);

  it('breaks a cycle between independent setups while ordinary external readers receive final identities',async()=>{
    function gate(){let open!:()=>void;const wait=new Promise<void>(r=>{open=r;});return {open,wait};}
    const first=gate(),second=gate(),startFirst=gate(),startSecond=gate();
    const state=testState('day',1,[testPlayer(1,{role:'a'}),testPlayer(2,{role:'b'})]);
    const seen: Array<string|undefined>=[];
    const registry=makeRegistry([
      role('x',{onSetup:async ctx=>{first.open();await startFirst.wait;
        seen.push((await ctx.changeRoles([{seat:2,nextRole:'y'}])).get(2)?.role);return {role:'mask-x',alignment:'good'};}}),
      role('y',{onSetup:async ctx=>{second.open();await startSecond.wait;
        seen.push((await ctx.changeRoles([{seat:1,nextRole:'x'}])).get(1)?.role);return {role:'mask-y',alignment:'good'};}}),
    ]);
    const {factory}=createTestHost(state,registry);
    const root=factory.buildContext(state.players[0]!);
    const x=root.changeRoles([{seat:1,nextRole:'x'}]);await first.wait;
    const y=root.changeRoles([{seat:2,nextRole:'y'}]);await second.wait;
    const external=root.changeRoles([{seat:1,nextRole:'x'}]);
    startFirst.open();await new Promise(r=>setTimeout(r,0));startSecond.open();
    const [rx,ry,re]=await Promise.all([x,y,external]);
    expect(seen).toEqual([undefined,'mask-y']);
    expect([rx.get(1)?.role,ry.get(2)?.role,re.get(1)?.role]).toEqual(['mask-x','mask-y','mask-x']);
  },1000);

  it('checks restored protection before allowing a plan that releases a grant suspension',async()=>{
    const state=testState('day',1,['source','other','protector','ward'].map((role,i)=>testPlayer(i+1,{role})));
    const registry={...makeRegistry([role('next'),role('allowed'),role('granted'),role('protector',{passive:{effectImmunity:
      (ctx,intent)=>!ctx.ability.impaired && intent.target.seat===4}})]),
      interactions:createInteractionRegistry([{id:'ward-rule',revision:'r1',participants:['source','next'],source:{url:'https://example.com',checkedAt:'2026-12-08'},publicText:'rule',support:'automatic',
        hooks:{allowsRoleChange:(ctx,_target,next)=>next==='next' ? ctx.players[3]!.status.poisoned : !ctx.players[3]!.status.poisoned},
      }],'r1')};
    const {factory}=createTestHost(state,registry), owner=factory.buildContext(state.players[0]!);
    const grant=await owner.grantAbility!({seat:2,role:'granted'}), granted=factory.buildGrantedContext!(grant);
    await granted.update(d=>{d.effects.create({target:3,kind:'poisoned'});});
    await factory.buildContext(state.players[1]!).update(d=>{d.effects.create({target:4,kind:'poisoned'});});
    const id=state.players[3]!.status.effects[0]!.id;
    await granted.update(d=>{d.effects.suspend(id,{reason:'pause'});});
    const before=structuredClone(state);
    await expect(owner.changeRoles([{seat:1,nextRole:'next'}])).rejects.toBeInstanceOf(RoleChangeError);
    expect(state).toEqual(before);
    await owner.changeRoles([{seat:1,nextRole:'allowed'}]);
    expect(state.players[0]!.role).toBe('allowed');
    expect(owner.effects.get(id)?.state).toBe('ended');
  });

  it('stops delivering an alignment event when an earlier observer replaces its target', async () => {
    const delivered: string[]=[];
    const state=testState('day',1,[testPlayer(1,{role:'first'}),testPlayer(2,{role:'second'}),testPlayer(3,{role:'old'})]);
    const registry=makeRegistry([
      role('first',{onAlignmentChanged:async (ctx,event)=>{await ctx.changeRole(event.player,'final');}}),
      role('second',{onAlignmentChanged:async (ctx,event)=>{delivered.push(ctx.players.find(p=>p.seat===event.player.seat)!.role);}}),
      role('middle'),role('final'),
    ]);
    const {factory}=createTestHost(state,registry);
    const result=await factory.buildContext(state.players[0]!).changeRoles([{seat:3,nextRole:'middle',alignment:'evil'}]);
    expect(delivered).toEqual([]);
    expect(result.get(3)).toEqual({role:'final',alignment:'evil'});
  });

  it('evaluates actual, provided and granted rule queries and the actor seat against one final table', async () => {
    const state=testState('day',1,[testPlayer(1,{role:'alpha'}),testPlayer(2,{role:'beta'}),testPlayer(3,{role:'carrier'})]);
    const checks: unknown[]=[];
    const registry={...makeRegistry([role('alpha'),role('beta'),role('carrier'),role('gamma'),{...role('gift'),providedAbilities:ctx=>!('update' in ctx) && ctx.ability.active ? ['gift-derived'] : []},role('lostgift'),
      {...role('provider'),providedAbilities:ctx=>ctx.players.some(p=>p.role==='gamma') ? ['derived'] : []},
    ]),interactions:createInteractionRegistry([{
      id:'rule',revision:'r1',participants:['alpha','gamma'],source:{url:'https://example.com',checkedAt:'2026-12-08'},publicText:'rule',support:'automatic',
      hooks:{allowsRoleChange:(ctx,target)=>{
        if(target.seat!==2)return;
        const names=['alpha','gamma','derived','gift','gift-derived','lostgift'];
        checks.push({providers:names.map(id=>ctx.abilityProviders(id).map(p=>p.seat)),effective:names.map(id=>ctx.players.some(p=>ctx.abilityIsEffective(p,id))),
          self:ctx.self.role,actorActive:ctx.ability.active,abilityRole:ctx.ability.role,
          ownsOld:ctx.abilityInstanceIdFor(ctx.self)===ctx.ability.instanceId,canWrite:'changeRoles' in ctx});
        return ctx.abilityProviders('alpha').length===0 && ctx.abilityIsEffective(ctx.self,'derived');
      }},
    }],'rules')};
    const {factory}=createTestHost(state,registry);
    const actor=factory.buildContext(state.players[0]!);
    await actor.grantAbility!({seat:3,role:'gift',granter:null});
    await actor.grantAbility!({seat:3,role:'lostgift'});
    await actor.changeRoles([{seat:1,nextRole:'provider'},{seat:2,nextRole:'gamma'}]);
    expect(checks).toEqual([{providers:[[],[2],[1],[3],[3],[]],effective:[false,true,true,true,true,false],
      self:'provider',actorActive:false,abilityRole:'alpha',ownsOld:false,canWrite:false}]);
  });

  it('surfaces a failed nested setup as a lifecycle error after the outer assignment committed', async () => {
    const state = testState('day',1,[testPlayer(1,{role:'old'})]);
    const registry = makeRegistry([role('new',{onSetup:async ctx=>{await ctx.changeRole(ctx.self,'unknown');}})]);
    const {factory} = createTestHost(state,registry);
    const result = factory.buildContext(state.players[0]!).changeRoles([{seat:1,nextRole:'new'}]);
    await expect(result).rejects.not.toBeInstanceOf(RoleChangeError);
    await expect(result).rejects.toMatchObject({cause:expect.any(RoleChangeError)});
    expect(state.players[0]!.role).toBe('new');
  });

  it('returns batch perceptions to the caller and keeps automatic single-role override delivery', async () => {
    const {ctx,state}=host();
    await ctx.changeRoles([{seat:1,nextRole:'beta'},{seat:2,nextRole:'alpha'}]);
    expect(state.journal.entries.filter(e=>e.event.type==='information.received')).toHaveLength(0);
    await ctx.changeRole(ctx.players[1]!,'beta');
    expect(state.journal.entries.filter(e=>e.event.type==='information.received')).toHaveLength(1);
  });

  it('schedules acquired dynamic night actions when the change originated in a death trigger', async () => {
    const ran: number[]=[];
    const roles: CharacterPlugin[]=[
      {...role('actor',{onFirstNight:async ctx=>{await ctx.kill(ctx.players[1]!);}},'demon'),firstNightOrder:40},
      role('trigger',{onDeath:async ctx=>{await ctx.changeRoles([{seat:3,nextRole:'planned'}]);}}),
      role('original'),role('other'),role('minion',{},'minion'),
      role('planned',{onNightSchedule:()=>[{order:60,action:async ctx=>{ran.push(ctx.self.seat);}}]}),
    ];
    const engine=createGameEngine({registry:makeRegistry(roles),random,gateway:createDecisionGateway()});
    await engine.start({gameId:'test' as GameId,script:{roles:roles.map(p=>p.id),minPlayers:5,maxPlayers:5},
      seats:roles.slice(0,5).map((p,i)=>({seat:i+1,role:p.id})),options:{spectatorVisibility:'public'}});
    expect(ran).toEqual([3]);
  });

  it('keeps the last delivered identity for unchanged seats in a batch', async () => {
    const {ctx,state} = host();
    await ctx.informPlayer(ctx.players[1]!,{type:'identity',role:'mask',alignment:'evil'});
    const previous=state.journal.entries.length;
    const result=await ctx.changeRoles([{seat:2,nextRole:'beta'}]);
    expect(result.get(2)).toEqual({role:'mask',alignment:'evil'});
    expect(state.journal.entries).toHaveLength(previous);
    const aligned=await ctx.changeRoles([{seat:2,nextRole:'beta',alignment:'good'}]);
    expect(aligned.get(2)).toEqual({role:'mask',alignment:'good'});
  });

  it('rejects an unjournalable identity before clearing the old ability or writing an earlier seat', async () => {
    const {state, calls} = host();
    const invalid = 'x'.repeat(4097);
    const registry = makeRegistry([role(invalid),role('valid'),role('alpha',{onAbilityLost:async()=>{calls.push('lost');}})]);
    const {factory} = createTestHost(state,registry);
    const before = structuredClone(state);
    await expect(factory.buildContext(state.players[0]!).changeRoles([{seat:1,nextRole:'valid'},{seat:2,nextRole:invalid}])).rejects.toThrow();
    expect(state).toEqual(before);
    expect(calls).toEqual([]);
  });

  it('preserves declared duplicates and legacy succession but rejects assigning beyond capacity', async () => {
    const state = testState('day',1,[1,2,3].map(i => testPlayer(i,{role:'r'+i})));
    const registry = makeRegistry([{...role('repeat'),setup:{maxInstances:2}}]);
    const {factory}=createTestHost(state,registry);
    const ctx=factory.buildContext(state.players[0]!);
    await ctx.changeRoles([{seat:1,nextRole:'repeat'},{seat:2,nextRole:'repeat'}],{enforceRoleLimits:true});
    await expect(ctx.changeRoles([{seat:3,nextRole:'repeat'}],{enforceRoleLimits:true})).rejects.toThrow();
    await ctx.changeRole(ctx.players[2]!,'repeat');
    expect(ctx.players.map(p=>p.role)).toEqual(['repeat','repeat','repeat']);
  });

  it('rejects invalid final plans before any change including logs, loss hooks and grants', async () => {
    const {state, ctx, calls} = host();
    const before = structuredClone(state);
    for (const mutations of [
      [{seat:1,nextRole:'beta'}],
      [{seat:1,nextRole:'alpha'},{seat:2,nextRole:'gamma'}],
      [{seat:1,nextRole:'gamma'},{seat:2,nextRole:'unknown'}],
      [{seat:1,nextRole:'gamma'},{seat:1,nextRole:'beta'}],
    ]) {
      await expect(ctx.changeRoles(mutations, {enforceRoleLimits:true})).rejects.toThrow();
      expect(state).toEqual(before);
      expect(calls).toEqual([]);
    }
    await ctx.changeRoles([{seat:2,nextRole:'gamma'},{seat:1,nextRole:'beta'}], {enforceRoleLimits:true});
    expect(state.players.map(p=>p.role)).toEqual(['beta','gamma']);
  });
});

describe('deferred setup', () => {
  function fixture() {
    const calls: string[] = [];
    const ordinary = (id: string, team: CharacterPlugin['team'] = 'townsfolk') => role(id,{
      onSetup: ctx => { calls.push('setup '+ctx.self.role+' '+table(ctx)); },
    },team);
    const plugins: CharacterPlugin[] = [
      {...ordinary('source','demon'),setup:{deferredMinionSetup:true,outsiderDelta:'any'},hooks:{
        onPreSetup: async ctx => {
          expect(ctx.inPreSetup).toBe(true);
          calls.push('pre');
          await ctx.changeRoles([{seat:2,nextRole:'assigned',alignment:'evil'}],{enforceRoleLimits:true});
        },
        onFirstNight: async ctx => {calls.push('night '+table(ctx));},
      },firstNightOrder:0},
      {...ordinary('removed'), setup:{extraRoles:['outside'],rules:['one-evil-townsfolk']}},
      ordinary('other'), ordinary('last'), ordinary('fourth'), ordinary('assigned','minion'),ordinary('outside','outsider'),
    ];
    const registry=makeRegistry(plugins);
    const script = {roles:plugins.map(p=>p.id),minPlayers:5,maxPlayers:5};
    const seats=['source','removed','other','last','fourth'].map((role,i)=>({seat:i+1,role}));
    return {registry, script, seats, calls};
  }
  it('deals before pre-setup, initializes only final roles once, then builds the regular night', async () => {
    const {registry,script,seats,calls} = fixture();
    const engine = createGameEngine({registry,random,gateway:createDecisionGateway(),deferFirstNight:true,onDealt:ids=>{
      calls.push('deal '+[...ids.values()].map(i=>i.role).join(','));
    }});
    await engine.start({gameId:'test' as GameId,seats,script,options:{spectatorVisibility:'public'}});
    expect(calls).toEqual(['deal source,removed,other,last,fourth']);
    await engine.dispatch({type:'enterNight',actor:{kind:'storyteller'}});
    const final = 'source,assigned,other,last,fourth';
    expect(calls).toEqual(['deal source,removed,other,last,fourth','pre',...['assigned','other','last','fourth'].map(r=>'setup '+r+' '+final),'night '+final]);
    expect(engine.state.players[1]!.alignment).toBe('evil');
  });
  it('publishes only perceived identities after final setup, drops discarded deal memory, and uses final alignments', async () => {
    const {script,seats,registry:base}=fixture();
    const roles = base.all().map(p => {
      if (p.id === 'removed') return {...p,hooks:{onDealIdentity:async (ctx: PluginContext) => {
        await ctx.update(d => {d.state.dealMemory='secret';});
        return {role:'first-mask',alignment:'good' as const};
      }}};
      if (p.id === 'assigned') return {...p,hooks:{onSetup:(ctx: PluginContext) => {
        expect(ctx.inPreSetup).toBe(false);
        expect(ctx.state.dealMemory).toBeUndefined();
        return {role:'final-mask',alignment:'good' as const};
      }}};
      if (p.id === 'fourth') return {...p,hooks:{onSetup:async (ctx: PluginContext) => {
        await ctx.changeAlignment(ctx.players[2]!,'evil');
      }}};
      return p;
    });
    const known: string[] = [];
    const engine = createGameEngine({registry:makeRegistry(roles),random,gateway:createDecisionGateway(),deferFirstNight:true,
      onDealt:ids=>known.push(ids.get(2)!.role),
      onIdentityChanged:(seat,id)=>known.push(seat+' '+id.role+' '+id.alignment),
    });
    await engine.start({gameId:'test' as GameId,seats,script,options:{spectatorVisibility:'public'}});
    expect(known).toEqual(['first-mask']);
    await engine.dispatch({type:'enterNight',actor:{kind:'storyteller'}});
    expect(known).toEqual(['first-mask','2 final-mask good','3 other evil']);
    const receipts=engine.state.journal.entries.filter(e=>e.audience.kind==='seat' && e.audience.seat===2)
      .map(e=>e.event).filter(e=>e.type==='information.received' && e.actualMessage.type==='identity');
    expect(receipts).toHaveLength(2);
  });
  it('generates a minion-free initial deal and rejects scripts without enough assignable minions', () => {
    const {registry,script,seats} = fixture();
    const presets = randomSetupPresets(script,5,registry,random);
    expect(presets).toHaveLength(5);
    expect(presets?.map(p=>p.role)).not.toContain('assigned');
    expect(validateSetup({script:{...script,roles:script.roles.filter(id=>id!=='assigned')},seats},{registry}).ok).toBe(false);
  });
});
