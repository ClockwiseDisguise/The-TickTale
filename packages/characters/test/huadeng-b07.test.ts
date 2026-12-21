import { expect, it } from 'vitest';
import { table } from './huadeng-host.js';

it('钦天监等距、隔座、邻座和涡流均按完整座次计算，强制错误不叠加反转', async () => {
  for (const [roles,direction,lie] of [
    [['monk','imp','poisoner','slayer'],'equal',false],
    [['monk','imp','soldier','slayer'],'clockwise',false],
    [['imp','monk','soldier','slayer'],'counterclockwise',true],
    [['vortox','monk','soldier','slayer'],'equal',true],
  ] as const) {
    const message = {type:'qintianjianDirection', direction};
    const h = table(['qintianjian',...roles],lie ? [message] : [],1);
    if (roles[0] !== 'vortox') h.at(2).alive = false;
    await h.act(1);
    expect(h.info(1)).toEqual([message]);
    await h.act(1);
    expect(h.info(1)).toHaveLength(1);
  }
});

it('阴阳师允许在场的两名均为善良或均为邪恶，最后一个选项仍须凑足二真', async () => {
  for (const roles of [['monk','slayer','baron','vortox'],['soldier','sage','poisoner','imp']]) {
    const h = table(['yinyangshi','monk','slayer','poisoner','imp'],roles,1);
    await h.act(1);
    expect(h.info(1)).toEqual([{type:'yinyangshiRoles',roles:expect.arrayContaining(roles)}]);
  }
  const bad = table(['yinyangshi','monk','slayer','poisoner','imp'],['monk','slayer','baron','imp'],1);
  await expect(bad.act(1)).rejects.toThrow();
});

it('逆臣任一方先死于处决，只在当晚转化另一方', async () => {
  for (const seat of [1,2]) {
    const h = table(['nichen','monk','slayer','imp','soldier'],[[2]],1);
    await h.act(1);
    h.state.dayNumber = 1;
    h.state.phase = 'day';
    await h.deathResolver.submit({source:'execution' as never,sourceSeat:null,target:h.at(seat),tags:['execution']});
    expect(h.at(3-seat).alignment).toBe('good');
    h.state.phase = 'night';
    await h.act(1);
    await h.act(1);
    expect(h.at(3-seat).alignment).toBe('evil');
    expect(h.info(3-seat)).toEqual([{type:'alignment',alignment:'evil'}]);
  }
});

it('逆臣先被杀则失效，绑定者先被杀仍可死后转邪', async () => {
  for (const seat of [1,2]) {
    const h = table(['nichen','monk','slayer','imp','soldier'],[[2]],1);
    await h.act(1);
    await h.context(4).kill(h.at(seat));
    h.state.dayNumber = 1;
    h.state.phase = 'day';
    await h.deathResolver.submit({source:'execution' as never,sourceSeat:null,target:h.at(3-seat),tags:['execution']});
    h.state.phase = 'night';
    await h.act(1);
    expect(h.at(seat).alignment).toBe(seat === 1 ? 'good':'evil');
  }
});

it('驿使锁定声明时的角色，按实际收到的是和否耗尽', async () => {
  const h = table(['yishi','monk','imp','soldier','slayer'],[]);
  const hooks = h.registry.get('yishi')!.hooks;
  for (const [i,text] of ['monk','monk','imp'].entries()) {
    h.state.dayNumber = i+1;
    h.state.phase = 'day';
    await hooks.onPublicClaim!(h.context(1),{player:h.at(1),claim:{type:'custom',tag:'yishi',text}});
    if (!i) await h.context(3).changeRole(h.at(2),'sage');
    h.state.phase = 'night';
    await h.act(1);
  }
  expect(h.info(1)).toEqual([true,false].map(yes => ({type:'yishiAnswer',role:'monk',yes})));
});
