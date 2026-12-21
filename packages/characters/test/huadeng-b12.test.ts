import { describe, expect, it } from 'vitest';
import { table } from './huadeng-host.js';

describe('华灯 B12 · 狸猫', () => {
  it('邪恶角色杀死太子才交换，已用教授不重置且死者未复活',async () => {
    const h = table(['limao','professor','imp','monk'],[[2]]);
    await h.context(2).update(d => {d.state.usesRemaining={professor:0};});
    await h.act(1);
    await h.context(3).kill(h.at(2));
    expect(h.at(1).role).toBe('professor');
    expect(h.at(2)).toMatchObject({role:'limao',alive:false});
    expect(h.context(1).state.usesRemaining?.professor).toBe(0);
    expect(h.info(1)).toEqual([{type:'identity',role:'professor',alignment:'good'}]);
  });
  it('邪恶玩家以善良角色杀人不触发，太子转邪恶角色后再转回也不补挂',async () => {
    const h = table(['limao','chef','soldier','imp'],[[2]]);
    h.at(3).alignment='evil';
    await h.act(1);
    await h.context(3).kill(h.at(2));
    expect(h.at(1).role).toBe('limao');
    const next = table(['limao','chef','soldier','imp'],[[2]]);
    await next.act(1);
    await next.context(3).changeRole(next.at(2),'poisoner');
    await next.context(3).changeRole(next.at(2),'chef');
    await next.context(4).kill(next.at(2));
    expect(next.at(1).role).toBe('limao');
  });
  it('报丧女妖被狸猫交换时不公开发动',async () => {
    const h = table(['limao','banshee','imp','monk'],[[2]]);
    await h.act(1);
    await h.context(3).kill(h.at(2));
    expect(h.at(1).role).toBe('banshee');
    expect(JSON.stringify(h.state.journal.entries.filter(e => e.audience.kind==='public'))).not.toContain('banshee');
  });
});

describe('华灯 B12 · 孟婆', () => {
  it('选择失能者换角后仍失能，孟婆死亡不恢复且不获知答案',async () => {
    const h = table(['mengpo','chef','imp','monk'],[[2],'forget']);
    await h.act(1);
    await h.context(3).kill(h.at(1));
    await h.context(3).changeRole(h.at(2),'empath');
    expect(h.context(2).ability.active).toBe(false);
    expect(h.info(1)).toEqual([]);
    expect(h.context(2).self.status.drunk).toBe(false);
  });
  it('选择死亡时真实死亡才保留至黄昏，受保护未死不追加效果',async () => {
    const h = table(['mengpo','empath','imp','monk'],[[2],'die']);
    await h.act(1);
    expect(h.at(2).alive).toBe(false);
    expect(h.context(2).ability.active).toBe(true);
    await h.act(2);
    expect(h.info(2).at(-1)).toMatchObject({type:'evilNeighborCount'});
    await h.factory.expireRetentions!();
    expect(h.context(2).ability.active).toBe(false);
    const safe = table(['mengpo','fool','imp','monk'],[[2],'die']);
    await safe.act(1);
    expect(safe.at(2).alive).toBe(true);
    expect(safe.state.retainedAbilities ?? []).toHaveLength(0);
  });
  it.each(['death','role'])('孟婆离场提前结束限时保留（%s）',async kind => {
    const h=table(['mengpo','empath','imp','monk'],[[2],'die']);
    await h.act(1);
    if (kind === 'death') await h.context(3).kill(h.at(1));
    else await h.context(3).changeRole(h.at(1),'witch');
    expect(h.context(2).ability.active).toBe(false);
    expect(h.context(2).self.alive).toBe(false);
  });
  it('红唇女郎先接替角色，再由原恶魔玩家死亡',async () => {
    const h = table(['mengpo','imp','scarlet-woman','chef','monk'],[[2],'die']);
    await h.act(1);
    expect(h.at(2)).toMatchObject({role:'scarlet-woman',alive:false});
    expect(h.at(3)).toMatchObject({role:'imp',alive:true});
  });
});

describe('华灯 B12 · 姑获鸟',() => {
  it('只从死于处决的可授爪牙成功取得一次独立且隐蔽的能力',async () => {
    const h = table(['guhuoniao','goblin','poisoner','witch','monk'],[true]);
    h.state.phase='day';
    for (const seat of [2,3,4]) await h.context(5).kill(h.at(seat),{tags:['execution']});
    expect(h.state.grantedAbilities).toMatchObject([{seat:1,role:'poisoner',hiddenFromOwner:true}]);
    expect(h.info(1)).toEqual([]);
  });
});

it('守鸦人收到死讯查验后才与狸猫交换',async () => {
  const h=table(['limao','ravenkeeper','imp','soldier'],[[2],[4]]);
  await h.act(1);
  await h.context(3).kill(h.at(2));
  expect(h.info(2)).toEqual([{type:'playerRole',player:{seat:4},role:'soldier'},{type:'identity',role:'limao',alignment:'good'}]);
});

it.each(['riot','leviathan'])('%s 每夜选择不重复，点中太子不杀人', async role=>{
  const h=table(['limao','soldier',role,'virgin','witch'],[[2],[2]]);
  await h.act(1);
  const clause = h.registry.interactions!.get(role+'-limao')!;
  await clause.hooks.onEvent!(h.context(3),{type:'night'});
  expect(h.at(2)).toMatchObject({role:'limao',alive:true});
  expect(h.at(1).role).toBe('soldier');
  expect(h.context(3).state[role+'Interactions']).toMatchObject({limao:{seen:[2]}});
});

it('科学怪人授予狸猫时只替换恶魔获得的能力',async () => {
  const h=table(['boffin','chef','imp','virgin','monk'],['limao',[2]]);
  await h.registry.get('boffin')!.hooks.onSetup!(h.context(1));
  const grant=h.state.grantedAbilities![0]!;
  const ctx=h.factory.buildNightContext({owner:h.at(3),role:grant.role,granted:grant,night:h.context(3).night,nightNumber:2});
  await h.registry.get('limao')!.hooks.onNight!(ctx);
  await h.context(3).kill(h.at(2));
  expect(h.at(2)).toMatchObject({role:'limao',alive:false});
  expect(h.at(3).role).toBe('imp');
  expect(h.state.grantedAbilities).toMatchObject([{role:'chef',seat:3}]);
});

it('孟婆选中罂粟种植者无需决定，直接告知并死亡',async () => {
  const h=table(['mengpo','poppygrower','imp','monk'],[[2]]);
  await h.act(1);
  expect(h.at(2).alive).toBe(false);
  expect(h.info(2)).toContainEqual({type:'roleInPlay',role:'mengpo',selected:true});
  expect(h.state.journal.entries.some(e=>e.event.type==='group-choice.resolved')).toBe(false);
});

it('镜像双子对立者仅知姑获鸟在场，亡魂改为自己保留且不消耗授予次数',async () => {
  const h=table(['guhuoniao','wraith','eviltwin','virgin','monk'],[true,true,[4],true]);
  h.state.phase='day';
  for (const seat of [2,3]) await h.context(5).kill(h.at(seat),{tags:['execution']});
  expect(h.context(2).ability.active).toBe(true);
  expect(h.state.grantedAbilities).toMatchObject([{role:'eviltwin',hiddenFromOwner:true}]);
  h.state.phase='night';
  const grant=h.state.grantedAbilities![0]!;
  const ctx=h.factory.buildNightContext({owner:h.at(1),role:grant.role,granted:grant,night:h.context(1).night,nightNumber:2});
  await h.registry.get('eviltwin')!.hooks.onFirstNight!(ctx);
  expect(h.info(4)).toEqual([{type:'roleInPlay',role:'guhuoniao'}]);
});

it('第三夜成功召来姑获鸟后召唤师成为未在场的爪牙',async () => {
  const h=table(['summoner','monk','soldier','chef','virgin'],[[2],'guhuoniao','witch'],3);
  await h.act(1);
  expect(h.at(2)).toMatchObject({role:'guhuoniao',alignment:'evil'});
  expect(h.at(1)).toMatchObject({role:'witch',alignment:'evil'});
});
