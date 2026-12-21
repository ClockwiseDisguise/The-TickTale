import { expect, it } from 'vitest';
import { table } from './huadeng-host.js';

it('提刑官只读首次提名快照，换角后不改口', async () => {
  const h = table(['tixingguan','monk','slayer','imp','saint'],[]);
  const hooks = h.registry.get('tixingguan')!.hooks;
  for (const seat of [2,3]) {
    h.state.phase = 'day';
    await hooks.onNominationAccepted!(h.context(1),{nominator:h.at(1),nominee:h.at(seat)});
    if (seat === 2) await h.context(4).changeRole(h.at(2),'poisoner');
    h.state.phase = 'night';
    await h.act(1);
    h.state.dayNumber++;
  }
  expect(h.info(1)).toEqual([{type:'tixingguanRole',role:'monk'}]);
});

it('提刑官提名恶魔仅可发善良角色', async () => {
  for (const role of ['saint','poisoner']) {
    const message = {type:'tixingguanRole',role};
    const h = table(['tixingguan','monk','slayer','imp','saint'],[message]);
    await h.registry.get('tixingguan')!.hooks.onNominationAccepted!(h.context(1),{nominator:h.at(1),nominee:h.at(4)});
    if (role === 'poisoner') await expect(h.act(1)).rejects.toThrow();
    else { await h.act(1); expect(h.info(1)).toEqual([message]); }
  }
});

it('活着被提名的养蛊人处决后仍杀提名者，死后被提名不再登记', async () => {
  const h = table(['yangguren','monk','slayer','imp','saint'],[]);
  const hooks = h.registry.get('yangguren')!.hooks;
  h.state.phase = 'day';
  await hooks.onNominationAccepted!(h.context(1),{nominator:h.at(2),nominee:h.at(1)});
  await h.deathResolver.submit({source:'execution' as never,sourceSeat:null,target:h.at(1),tags:['execution']});
  await hooks.onNominationAccepted!(h.context(1),{nominator:h.at(3),nominee:h.at(1)});
  h.state.phase = 'night';
  await h.act(1);
  expect([h.at(2).alive,h.at(3).alive]).toEqual([false,true]);
});

it('煞星按结算时活邻座，可不杀，醉毒死亡不补触发', async () => {
  for (const choice of [[3],[],null]) {
    const h = table(['shaxing','slayer','monk','imp','poisoner'],choice ? [choice]:[[1]]);
    if (!choice) await h.act(5);
    h.state.phase = 'day';
    await h.context(4).kill(h.at(1));
    h.state.phase = 'night';
    await h.context(4).kill(h.at(2));
    await h.act(1);
    await h.act(1);
    expect(h.at(3).alive).toBe(!choice?.length);
  }
});

it('狐媚娘在场时不得换成异端分子，提名报复不向被杀者透露原因',async () => {
  const h = table(['humeiniang','yangguren','slayer','monk','imp'],[]);
  await expect(h.context(5).changeRole(h.at(4),'heretic')).rejects.toThrow();
  expect(h.at(4).role).toBe('monk');
  await h.registry.get('yangguren')!.hooks.onNominationAccepted!(h.context(2),{nominator:h.at(3),nominee:h.at(2)});
  await h.act(2);
  expect(h.at(3).alive).toBe(false);
  expect(h.info(3)).toEqual([]);
});

it('狐媚娘解毒补知一次，处决当晚转化，非处决不转', async () => {
  for (const executed of [true,false]) {
    const h = table(['humeiniang','monk','slayer','imp','poisoner'],[[1],[2]],1);
    await h.act(5);
    await h.act(1);
    expect(h.info(2)).toEqual([]);
    await h.registry.get('poisoner')!.hooks.onDusk!(h.context(5),{});
    expect(h.info(2)).toEqual([{type:'roleInPlay',role:'humeiniang'}]);
    h.state.dayNumber = 1;
    h.state.phase = 'day';
    if (executed) await h.deathResolver.submit({source:'execution' as never,sourceSeat:null,target:h.at(1),tags:['execution']});
    else await h.context(4).kill(h.at(1));
    h.state.phase = 'night';
    await h.act(1);
    expect(h.at(2).alignment).toBe(executed ? 'evil':'good');
  }
});
