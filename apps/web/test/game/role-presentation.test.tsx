// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { officialCharacters } from '@ticktale/characters';
import { ActionCard } from '../../src/features/game/night/ActionCard';
import { presentationForRole, roleActionPrompt, roleEmptyChoiceText, rolePresentation, roleReadOnlyPrompt } from '../../src/features/game/actions/rolePresentation';
import { hostSnapshot, playerSnapshot, targetAction } from '../fixtures/snapshots';
import type { NightAction } from '../../src/features/game/model';
afterEach(cleanup);

it('gives every registered role an explicit display policy and semantic host/history copy', () => {
  expect(Object.keys(rolePresentation).sort()).toEqual(officialCharacters.map(role => role.id).sort());
  for (const [id, copy] of Object.entries(rolePresentation)) {
    expect(copy.name, id).toBeTruthy();
    expect(copy.waitingPrompt, id).toBeTruthy();
    expect(copy.hostPrompt, id).toBeTruthy();
    expect(copy.historyPrompt, id).toContain(copy.name);
    if (copy.path === 'active') {
      expect(copy.targetPrompt || copy.rolePrompt, id).toBeTruthy();
      expect(copy.submittedPrompt, id).toBeTruthy();
    }
    if (copy.information) expect(copy.information.received, id).toBeTruthy();
  }
  expect(presentationForRole('No-Dashii')).toBe(rolePresentation['no-dashii']);
  expect(rolePresentation.soldier?.targetPrompt).toBeUndefined();
});

it('uses role semantics for active steps, host information, and the frozen choice', () => {
  const cerenovus = targetAction('Cerenovus');
  expect(roleActionPrompt(cerenovus)).toBe('请选择一名今晚要洗脑的玩家：');
  expect(roleActionPrompt({ ...cerenovus, decision: { ...cerenovus.decision!, type: 'chooseRole' } })).toContain('疯狂扮演的角色');
  const empath = { ...targetAction('Empath'), decision: { ...cerenovus.decision!, kind: 'storyteller' as const, type: 'information' as const } };
  expect(roleActionPrompt(empath, 'storyteller')).toContain('邻座中邪恶玩家的数量');
  const acrobat = targetAction('Acrobat');
  expect(roleActionPrompt(acrobat)).toContain('若其今晚醉酒或中毒');
  expect(roleReadOnlyPrompt({ ...acrobat, content: { type: 'selection', seats: [2], roles: [] }, targets: ['s2'] }, 'player')).toBe('你今晚选择观察这名玩家：');
  expect(roleActionPrompt(targetAction('Gambler'))).toBe('请选择一名要猜测角色的玩家：');
});

it('keeps player protection receipts independent of internal result and night progress', () => {
  const action: NightAction = { ...targetAction('Monk'), stage: 'complete', status: 'done', cardStage: 'accepted', phaseKey: 'N1', targets: ['s2'], content: { type: 'selection', seats: [2], roles: [] }, trigger: '保护已生效，目标未死亡', result: '真实中毒，保护失败', effects: ['内部结算：保护未建立'] };
  const snapshot = playerSnapshot();
  const props = { action, snapshot, host: false, begin: () => {}, send: () => true, now: 0 };
  const view = render(<ActionCard {...props} />);
  expect(screen.getByText('你今晚选择保护：')).toBeTruthy();
  expect(screen.getByRole('status').textContent).toBe('已提交');
  expect(view.container.textContent).not.toMatch(/生效|保护失败|中毒|未死亡|内部结算|已完成/);
  view.rerender(<ActionCard {...props} snapshot={playerSnapshot({ phaseCompletions: [{ phaseKey: 'N1', publicationId: 'dawn-1', completedAt: 1 }] })} />);
  expect(screen.getByRole('status').textContent).toBe('已完成');
});

it('uses safe descriptions for hidden sources and granted choices', () => {
  const action: NightAction = { ...targetAction('Poisoner'), stage: 'complete', status: 'done', cardStage: 'delivered', information: { id: 'notice', channel: 'ability', messageType: 'playerRole', sourceRoleId: '', round: 1, playerIds: ['s2'], roleId: 'Empath', text: '你得知了这名玩家的角色。' } };
  const view = render(<ActionCard action={action} snapshot={playerSnapshot()} host={false} begin={() => {}} send={() => true} now={0} />);
  expect(screen.getByRole('heading', { name: '收到的信息' })).toBeTruthy();
  expect(view.container.textContent).not.toContain('投毒者');
  expect(view.container.querySelector('.action-shell__prompt')?.textContent).toBe('你得知2号 玩家2是共情者：');
  expect(screen.getByRole('status').textContent).toBe('已收到');
  const granted = { ...targetAction('Imp'), grantedByOther: true, choiceOperation: 'exchange' as const, decision: { ...targetAction().decision!, prompt: '理发师死亡：可以选择两名玩家交换角色（不能选择其他恶魔），或留空放弃' } };
  expect(roleActionPrompt(granted)).toContain('交换角色');
  expect(roleActionPrompt(granted)).not.toMatch(/杀害|理发师/);
  expect(roleReadOnlyPrompt({ ...granted, targets: ['s2', 's3'], content: { type: 'selection', seats: [2, 3], roles: [] } }, 'player')).toBe('你选择了交换角色：');
  expect(roleEmptyChoiceText({ ...granted, cardStage: 'skipped', status: 'skipped' }, 'player')).toBe('当前无需操作');
  const passed: NightAction = { ...granted, stage: 'complete', status: 'done', cardStage: 'accepted', content: { type: 'selection', seats: [], roles: [] } };
  expect(roleReadOnlyPrompt(passed, 'storyteller')).toBe('恶魔选择不交换角色。');
  expect(roleReadOnlyPrompt({ ...passed, roleId: 'Po', grantedByOther: undefined, choiceOperation: 'kill', choiceIndex: 2, choiceTotal: 3, targets: ['s2'], content: { type: 'selection', seats: [2], roles: [] } }, 'storyteller')).toBe('珀第 2 次选择的杀害目标：');
  view.rerender(<ActionCard action={{ ...action, information: { ...action.information!, messageType: 'madness', sourceRoleId: 'Lunatic', sourceLabel: '疯子信息', text: '你需要疯狂证明自己是共情者。' } }} snapshot={playerSnapshot()} host={false} begin={() => {}} send={() => true} now={0} />);
  expect(view.container.innerHTML).not.toMatch(/疯子|Lunatic/);
});

it('only calls an explicit accepted empty Po choice charging, without inferring it from skipping', () => {
  const action: NightAction = { ...targetAction('Po'), stage: 'complete', status: 'done', cardStage: 'accepted', content: { type: 'selection', seats: [], roles: [] } };
  expect(roleEmptyChoiceText(action, 'player')).toBe('你今晚选择了蓄力。');
  expect(roleEmptyChoiceText({ ...action, cardStage: 'skipped', status: 'skipped', content: { type: 'status', key: 'history.skipped' } }, 'player')).toBe('当前无需操作');
  const view = render(<ActionCard action={{ ...action, cardStage: 'skipped', status: 'skipped', content: { type: 'status', key: 'history.skipped' }, result: '因能力失效跳过' }} snapshot={playerSnapshot()} host={false} begin={() => {}} send={() => true} now={0} />);
  expect(screen.getByRole('status').textContent).toBe('当前无需操作');
  expect(view.container.textContent).not.toMatch(/蓄力|能力失效|选择已提交/);
});

it('uses the delivered message kind before the visible role for special notices', () => {
  const action: NightAction = { ...targetAction('Empath'), cardStage: 'delivered', information: { id: 'identity', channel: 'ability', messageType: 'identity', sourceRoleId: 'Empath', round: 1, playerIds: [], roleId: 'Empath', alignment: 'good', text: '你的身份已更新。' } };
  expect(roleReadOnlyPrompt(action, 'player')).toBe('你现在的角色是共情者（善良阵营）：');
  expect(roleReadOnlyPrompt(action, 'storyteller')).toBe('已告知该玩家角色为共情者（善良阵营）。');
  const lunatic = { ...action, information: { ...action.information!, messageType: 'lunaticChoice' as const, playerIds: ['s2'], roleIds: ['Ojo'] } };
  expect(roleReadOnlyPrompt(lunatic, 'player')).toContain('选择的角色');
  expect(roleReadOnlyPrompt({ ...lunatic, information: { ...lunatic.information!, roleIds: [] } }, 'player')).toBe('你得知了疯子的身份：');
  expect(roleReadOnlyPrompt({ ...lunatic, information: { ...lunatic.information!, roleIds: [] } }, 'player')).not.toMatch(/蓄力|没有选择|未行动/);
  render(<ActionCard action={{ ...targetAction('Spy'), stage: 'complete', status: 'done', cardStage: 'settled', content: { type: 'grimoireReceipt', completed: true } }} snapshot={playerSnapshot()} host={false} begin={() => {}} send={() => true} now={0} />);
  expect(screen.getByRole('status').textContent).toBe('已查看');
  expect(screen.queryByText('已提交')).toBeNull();
});

it('shows the actual recipient and only calls an information card sent after delivery', () => {
  const action: NightAction = { ...targetAction('Ravenkeeper'), stage: 'complete', status: 'done', actorId: 's1', cardRecipientId: 's3', cardStage: 'accepted', information: { id: 'notice', channel: 'ability', messageType: 'playerRole', sourceRoleId: 'Ravenkeeper', round: 1, playerIds: ['s2'], roleId: 'Empath', text: '2号是共情者。' } };
  const props = { action, snapshot: hostSnapshot(), host: true, begin: () => {}, send: () => true, now: 0 };
  const view = render(<ActionCard {...props} />);
  expect(screen.getByRole('status').textContent).toBe('等待送达');
  expect(view.container.textContent).not.toMatch(/已告知|已发送/);
  view.rerender(<ActionCard {...props} action={{ ...action, cardStage: 'delivered' }} />);
  expect(view.container.querySelector('.action-shell__prompt')?.textContent).toBe('已告知3号 玩家3：2号 玩家2是共情者。');
  expect(screen.getByRole('status').textContent).toBe('已发送');
});

it('renders a delivered negative statement and an actual protection cause without guessing from the role', () => {
  const action: NightAction = { ...targetAction('Fortuneteller'), stage: 'complete', status: 'done', cardStage: 'delivered', information: { id: 'no', channel: 'ability', messageType: 'demonAmongTwo', sourceRoleId: 'Fortuneteller', round: 1, playerIds: ['s2', 's3'], value: false, text: '没有恶魔。' } };
  const view = render(<ActionCard action={action} snapshot={playerSnapshot()} host={false} begin={() => {}} send={() => true} now={0} />);
  expect(view.container.querySelector('.action-shell__prompt')?.textContent).toBe('你得知2号 玩家2、3号 玩家3中没有恶魔：');
  expect(screen.getByText('无')).toBeTruthy();
  view.unmount();
  const protectedAction: NightAction = { ...targetAction('Monk'), stage: 'complete', cardStage: 'settled', cardActualResult: { type: 'death.resolved', seat: 2, outcome: 'prevented', sourceSeat: 7, tags: ['demon-ability'], preventedBy: [{ seat: 2, role: 'soldier' }] } };
  expect(roleReadOnlyPrompt(protectedAction, 'storyteller', hostSnapshot())).toBe('士兵凭自身能力免于死亡，2号 玩家2今晚不会死亡：');
});

it('strips redundant role prefixes from backend prompts for Pixie and granted Witch actions', () => {
  const pixie = {
    ...targetAction('Pixie'),
    decision: { ...targetAction('Pixie').decision!, kind: 'storyteller' as const, type: 'choosePlayer' as const, prompt: '小精灵：选择其开始得知的镇民玩家（只告知角色，不告知座位）' },
  };
  expect(roleActionPrompt(pixie, 'storyteller')).toBe('选择其开始得知的镇民玩家（只告知角色，不告知座位）');

  const grantedWitch = {
    ...targetAction('Witch'),
    grantedByOther: true,
    decision: { ...targetAction('Witch').decision!, kind: 'storyteller' as const, type: 'choosePlayer' as const, prompt: '女巫：选择一名玩家，如果他明天白天发起提名，他死亡' },
  };
  expect(roleActionPrompt(grantedWitch, 'storyteller')).toBe('选择一名玩家，如果他明天白天发起提名，他死亡');
});
