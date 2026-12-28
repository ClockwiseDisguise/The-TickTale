import { describe, expect, it } from 'vitest';
import { projectKnownDayAbilities, projectPublicDayPolicy, type CharacterPlugin } from '@ticktale/core';
import { amnesiac } from '../src/amnesiac/index.js';
import { anonymousClue } from '../src/amnesiac/clues.js';
import { createOfficialRegistry } from '../src/registry.js';
import { grantedRolesFixture, st } from './granted-roles-fixture.js';

const registry = createOfficialRegistry();
const actor = { kind: 'player' as const, seat: 1 };
const setup = async (skill: string | CharacterPlugin) => {
  const plugin = typeof skill === 'string' ? registry.get(skill)! : skill;
  const game = await grantedRolesFixture(amnesiac, { extras: [plugin], decide: (q, req) => {
    if (req.kind === 'storyteller' && q.roleId === 'amnesiac' && q.type === 'chooseRole') return plugin.id;
    if (q.form?.type === 'informationPlan') {
      const plan = q.form.plan;
      return { planId: plan.id, revision: plan.revision, optionId: plan.options[0].id };
    }
    if (q.form?.type === 'subjectiveInformation') {
      const reference = q.form.references[0];
      return { reference, message: reference };
    }
    if (q.type === 'choosePlayer' && req.kind === 'choose') return q.candidates.slice(0, q.count.max).map((p: {seat: number}) => p.seat);
    if (q.type === 'chooseOption') return q.options[0].id;
    if (q.type === 'chooseAlignment') return 'good';
  } });
  const { state } = game.engine;
  const visible = () => JSON.stringify([game.requests.filter(r => r.kind === 'choose').map(r => r.question),
    state.journal.entries.filter(entry => entry.audience.kind !== 'truth')]);
  const day = () => projectKnownDayAbilities(registry, { role: 'amnesiac', seat: 1, day: state.dayNumber,
    entries: state.journal.entries, publiclyAlive: state.players[0]!.alive }, state.grantedAbilities).abilities;
  const enterDay = () => game.engine.dispatch({ type: 'enterDay', actor: st });
  const claim = (tag: string, text: string) => game.engine.dispatch({ type: 'publicClaim', actor, claim: { type: 'custom', tag, text } });
  return { ...game, state, visible, day, enterDay, claim };
};

describe('失忆者', () => {
  it('说书人只选一次，真实身份和阵营保持不变，回执不含信息含义', async () => {
    const game = await setup('empath');
    expect(game.state.players[0]).toMatchObject({ role: 'amnesiac', alignment: 'good' });
    expect(game.messages(1)).toContainEqual({ type: 'amnesiacClue', value: 1 });
    expect(game.visible()).not.toMatch(/共情者|empath|evilNeighborCount/);
    expect(JSON.stringify(game.state.journal.entries)).toContain('evilNeighborCount');
    await game.next();
    const picks = game.requests.filter(req => (req.question as any).type === 'chooseRole');
    expect(picks).toHaveLength(1);
    expect((picks[0]!.question as any).candidates.map((r: any) => r.id)).not.toContain('amnesiac');
    expect(game.messages(1).filter(m => m.type === 'amnesiacClue')).toHaveLength(2);
  });
  it('保留两人选择和是非结果，隐藏原问题、操作、上下文和角色', async () => {
    const game = await setup('fortuneteller');
    expect(game.requests.find(r => r.kind === 'choose')?.question).toMatchObject({ roleId: 'amnesiac', count: { min: 2, max: 2 } });
    expect(game.messages(1)).toContainEqual({ type: 'amnesiacClue', value: expect.any(Boolean) });
    expect(game.visible()).not.toMatch(/占卜师|fortuneteller|恶魔|demonAmongTwo|choiceContext/);
  });
  it('隐藏爪牙技能，照常生效，不改变阵营', async () => {
    const game = await setup('poisoner');
    expect(game.state.players.some(p => p.status.effects.some(e => e.kind === 'poisoned'))).toBe(true);
    expect(game.visible()).not.toMatch(/投毒|poisoner|poisoned/);
  });
  it('白天私访与隐藏能力独立计次，实名命令不能试探能力', async () => {
    const game = await setup('artist');
    await game.enterDay();
    const visit = (type: string) => game.engine.dispatch({ type: 'privateVisit', actor, intentId: type, request: { type, question: '今天会下雨吗' } });
    expect(game.day()).toMatchObject([{ role: 'amnesiac', remaining: 1 }, { role: 'privateQuestion', remaining: 1 }]);
    await visit('artist');
    await visit('amnesiac');
    expect(game.day()).toMatchObject([{ remaining: 0 }, { remaining: 1 }]);
    await visit('privateQuestion');
    expect(game.messages(1)).toContainEqual({ type: 'amnesiacClue', value: true });
    expect(game.day()).toMatchObject([{ remaining: 0 }, { remaining: 0 }]);
    expect(game.visible()).not.toMatch(/艺术家|artist|artistAnswer/);
  });
  it('说书人误写在提示中的角色标签不进入回执，其他线索保持原样', () => {
    expect(anonymousClue({ type: 'fishermanAdvice', advice: '渔夫 Fisherman：留意占卜师。' }, 'fisherman', true))
      .toEqual({ type: 'amnesiacClue', lines: ['该角色 该角色：留意占卜师。'] });
  });
  it('邀请他人白天私下选人，答对后的夜间行动仍保持匿名', async () => {
    const game = await setup('shusheng');
    await game.enterDay();
    const invited = () => projectKnownDayAbilities(registry, { seat: 5, role: 'imp', day: 1,
      entries: game.state.journal.entries }, game.state.grantedAbilities).abilities;
    expect(invited()).toContainEqual(expect.objectContaining({ role: 'privateInvitation', remaining: 1 }));
    await game.engine.dispatch({ type: 'privateVisit', actor: { kind: 'player', seat: 5 }, intentId: 'invitation',
      request: { type: 'privateInvitation', question: '1' } });
    expect(invited()).toContainEqual(expect.objectContaining({ role: 'privateInvitation', remaining: 0 }));
    await game.engine.dispatch({ type: 'endDay', actor: st });
    await game.engine.dispatch({ type: 'enterNight', actor: st });
    expect(game.state.players[0]?.alive).toBe(false);
    expect(game.visible()).not.toMatch(/书生|shusheng/);
  });
  it('邀请他人白天公开选人，结算胜负仍隐藏授予的能力', async () => {
    const game = await setup('damsel');
    await game.enterDay();
    const invited = projectKnownDayAbilities(registry, { seat: 4, role: 'poisoner', day: 1,
      entries: game.state.journal.entries }, game.state.grantedAbilities).abilities;
    expect(invited).toContainEqual(expect.objectContaining({ role: 'publicInvitation', remaining: 1 }));
    await game.engine.dispatch({ type: 'publicClaim', actor: { kind: 'player', seat: 4 },
      claim: { type: 'custom', tag: 'publicInvitation', text: '1' } });
    expect(game.state.verdict).toMatchObject({ winner: 'evil', reason: 'ability-triggered' });
    expect(game.visible()).not.toMatch(/落难少女|damsel/);
  });
  it('公开行动只记录输入，私下按真技能结算，普通声明不触发', async () => {
    const game = await setup('slayer');
    await game.enterDay();
    expect(game.day()).toMatchObject([{ role: 'amnesiac' }, { role: 'publicTarget' }]);
    expect(game.engine.getDayDeclarationStatus(1, { type: 'custom', tag: 'publicTarget', text: '5' })?.eligible).toBe(true);
    await game.engine.dispatch({ type: 'publicClaim', actor, claim: { type: 'slayer', target: 5, intentId: 'bluff' } });
    expect(game.state.players[4]?.alive).toBe(true);
    const before = game.state.journal.entries.length;
    await game.claim('publicTarget', '5');
    expect(game.state.players[4]?.alive).toBe(false);
    expect(JSON.stringify(game.state.journal.entries.slice(before).filter(e => e.audience.kind !== 'truth')))
      .not.toMatch(/猎手|slayer|shot|notDemon/);
  });
  it('白天选择玩家角色组合并在次夜匿名返回数字', async () => {
    const game = await setup('juggler');
    await game.enterDay();
    await game.claim('publicPairs', JSON.stringify([{ target: 1, role: 'amnesiac' }, { target: 5, role: 'villager' }]));
    expect(game.day()).toMatchObject([{ role: 'amnesiac' }, { role: 'publicPairs', remaining: 3 }]);
    await game.engine.dispatch({ type: 'endDay', actor: st });
    await game.engine.dispatch({ type: 'enterNight', actor: st });
    expect(game.messages(1)).toContainEqual({ type: 'amnesiacClue', value: 1 });
    expect(game.visible()).not.toMatch(/杂耍|juggler/);
  });
  it('死亡后可选择，未公开死亡时不出现按钮', async () => {
    const game = await setup('klutz');
    expect(game.day().some(a => a.role === 'publicAfterDeath')).toBe(false);
    await game.control().kill({ seat: 1, alive: true });
    await game.enterDay();
    expect(game.day()).toMatchObject([{ role: 'amnesiac' }, { role: 'publicAfterDeath', remaining: 1 }]);
    await game.claim('publicAfterDeath', '2');
    expect(game.day()[1]?.remaining).toBe(0);
    expect(game.visible()).not.toMatch(/呆瓜|klutz/);
  });
  it('死后仍可获得额外提名和投票权限，公告中不带能力名称', async () => {
    const game = await setup('banshee');
    await game.control().kill({ seat: 1, alive: true }, { tags: ['demon-ability'] });
    await game.enterDay();
    expect(projectPublicDayPolicy(registry, { seat: 1, day: 1, scriptRoles: [], entries: game.state.journal.entries }))
      .toMatchObject({ allowWhileDead: true, maxVotesPerNomination: 2, maxNominationsPerDay: 2 });
    expect(game.visible()).not.toMatch(/报丧女妖|banshee/);
  });
  it('全体行动匿名投递并还原每个选项，胜负原因保密', async () => {
    const game = await setup('cultleader');
    await game.enterDay();
    await game.claim('publicConfirm', '发动能力');
    expect(game.state.verdict).toMatchObject({ reason: 'ability-triggered' });
    expect(game.visible()).not.toMatch(/教派|邪教|异教领袖|cultleader|cult-joined|"join"/);
  });
  it('复活时恢复原能力，不重复要求说书人选择', async () => {
    const game = await setup('empath');
    await game.control().kill({ seat: 1, alive: true });
    await game.control().revive({ seat: 1, alive: false });
    expect(game.state.grantedAbilities?.filter(g => g.seat === 1)).toMatchObject([{ role: 'empath', maskedBy: 'amnesiac' }]);
    expect(game.requests.filter(req => (req.question as any).type === 'chooseRole')).toHaveLength(1);
  });
  it('隐藏能力再次获能时沿用匿名提示和行动记录', async () => {
    const nested: CharacterPlugin = { id: 'nested', team: 'townsfolk', hooks: { onSetup: async ctx => {
      await ctx.grantAbility!({ role: 'driver', impairmentMode: 'owner' });
    } } };
    const game = await setup(nested);
    expect(game.state.grantedAbilities?.map(g => g.maskedBy)).toEqual(['amnesiac', 'amnesiac']);
  });
});
