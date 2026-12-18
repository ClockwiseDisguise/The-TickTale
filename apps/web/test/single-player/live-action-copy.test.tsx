// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { GameDto } from '@ticktale/protocol';
import { formatActionCopy } from '../../src/features/game/actions/actionCopy';
import { storytellerInformationState } from '../../src/features/game/actions/actionReferenceCopy';
import { receiptCopy } from '../../src/features/game/actions/roleReceiptCopy';
import { playerSelectionCopy, roleActionPrompt, roleReadOnlyPrompt, roleWaitingText, toLiveChoosingPrompt } from '../../src/features/game/actions/rolePresentation';
import { projectActionCards } from '../../src/features/game/adapter/projectActionCards';
import { jugglerProgress, unavailableReason } from '../../src/features/game/day/declarations';
import { MezephelesToolCard } from '../../src/features/game/day/PhraseToolsCard';
import { VotingPanel } from '../../src/features/game/day/VotingPanel';
import { ActionCard } from '../../src/features/game/night/ActionCard';
import { GroupChoiceAction } from '../../src/features/game/night/GroupChoiceAction';
import { SelectionAction } from '../../src/features/game/night/SelectionAction';
import type { NightAction } from '../../src/features/game/model';
import { LiveProvider } from '../../src/features/single-player/live-storytelling/context';
import { SimulationSession } from '../../src/features/single-player/session';
import { hostSnapshot, networkSnapshot, playerSnapshot, room, targetAction } from '../fixtures/snapshots';

afterEach(cleanup);

function wrapLive(ui: React.ReactNode) {
  const state = {
    id: 'live-copy',
    mode: 'live-storytelling' as const,
    hostId: 'host',
    actors: [],
    clockNow: 0,
    tasks: [],
    snapshot: networkSnapshot(),
  };
  const session = new SimulationSession(state, vi.fn(async () => ({ state })));
  return <LiveProvider session={session} state={state}>{ui}</LiveProvider>;
}

it('adapts actionCopy and projectActionCards result labels for live storytelling without changing online copy', () => {
  expect(formatActionCopy('host.information.submit')).toBe('确认发送');
  expect(formatActionCopy('host.information.submit', {}, true)).toBe('确认信息');
  expect(formatActionCopy('history.sent')).toBe('已发送');
  expect(formatActionCopy('history.sent', {}, true)).toBe('已告知');
  expect(formatActionCopy('host.wait.player', { actor: '1号' })).toBe('等待1号选择…');
  expect(formatActionCopy('host.wait.player', { actor: '1号' }, true)).toBe('待1号选择');

  const game = {
    decisions: [],
    actionCards: [
      {
        cardId: 'c1', eventId: 'e1', actionId: 'a1', groupId: 'g1', phaseKey: 'N1', stepIndex: 0, revision: 1,
        viewer: 'storyteller', family: 'result', stage: 'delivered', canSubmit: false, displayRoleId: 'Chef', actorSeat: 1,
        content: { type: 'information', message: { type: 'evilNeighborPairs', count: 1 } },
        storytellerDetails: { recipientSeat: 1 },
      },
      {
        cardId: 'c2', eventId: 'e2', actionId: 'a2', groupId: 'g2', phaseKey: 'N1', stepIndex: 0, revision: 1,
        viewer: 'storyteller', family: 'choice', stage: 'waitingPlayer', canSubmit: false, displayRoleId: 'Imp', actorSeat: 2,
        content: { type: 'status', key: 'host.wait.player' },
        storytellerDetails: {},
      },
    ],
  } as unknown as GameDto;

  const online = projectActionCards(game, 'storyteller', () => targetAction(), id => id ?? '', seat => `${seat}号`, new Set(), new Set(), false);
  const live = projectActionCards(game, 'storyteller', () => targetAction(), id => id ?? '', seat => `${seat}号`, new Set(), new Set(), true);
  expect(online.map(item => item.result)).toEqual(['已发送', '等待2号选择…']);
  expect(live.map(item => item.result)).toEqual(['已告知', '待2号选择']);
});

it('uses clean offline wording for storyteller information state and all receipt prefixes in live mode', () => {
  const baseInfo = { id: 'i1', channel: 'ability' as const, sourceRoleId: 'Mezepheles', round: 1, playerIds: [] as string[], text: '秘密词' };
  const pending: NightAction = { ...targetAction('Mezepheles'), cardStage: 'accepted', cardRecipientId: 's2', information: { ...baseInfo, messageType: 'secretWord' } };
  expect(storytellerInformationState(pending, false)).toEqual({ delivered: false, footer: '等待送达', fallbackPrompt: '待送达的信息：' });
  expect(storytellerInformationState(pending, true)).toEqual({ delivered: false, footer: '待告知', fallbackPrompt: '待告知的信息：' });
  expect(storytellerInformationState({ ...pending, cardStage: 'delivered' }, true)).toEqual({ delivered: true, footer: '已告知', fallbackPrompt: '已告知的信息：' });

  const snap = hostSnapshot();
  const cases: Array<[NightAction['information'], string, string]> = [
    [{ ...baseInfo, messageType: 'secretWord' }, '已向2号 玩家2发送秘密词：', '请告知2号 玩家2秘密词：'],
    [{ ...baseInfo, messageType: 'highPriestessPlayer', playerIds: ['s3'] }, '已建议2号 玩家2与以下玩家交谈：', '请建议2号 玩家2与以下玩家交谈：'],
    [{ ...baseInfo, messageType: 'fishermanAdvice' }, '已向2号 玩家2发送行动建议：', '请告知2号 玩家2行动建议：'],
    [{ ...baseInfo, messageType: 'alignmentPlayers', alignment: 'evil', playerIds: ['s3'] }, '已向2号 玩家2展示以下邪恶玩家：', '请向2号 玩家2展示以下邪恶玩家：'],
    [{ ...baseInfo, messageType: 'demonBluffs', roleIds: ['Chef'] }, '已向2号 玩家2发送伪装角色：', '请告知2号 玩家2伪装角色：'],
    [{ ...baseInfo, messageType: 'madness', roleId: 'Chef' }, '已向2号 玩家2发送疯狂要求：', '请告知2号 玩家2疯狂要求：'],
    [{ ...baseInfo, messageType: 'permanentCaretaker' }, '已告知2号 玩家2已接手小怪宝，将一直照看到游戏结束。', '请告知2号 玩家2已接手小怪宝，将一直照看到游戏结束。'],
  ];
  for (const [information, onlineText, liveText] of cases) {
    const card: NightAction = { ...pending, cardStage: 'delivered', information };
    expect(receiptCopy(card, 'storyteller', snap, false)).toBe(onlineText);
    expect(receiptCopy(card, 'storyteller', snap, true, false)).toBe(liveText);
    expect(receiptCopy(card, 'storyteller', snap, true, true)).toBe(liveText.replace(/^请/, '已'));
  }
  expect(toLiveChoosingPrompt('请选择一名要杀害的玩家：')).toBe('请让玩家选择一名要杀害的玩家：');
  expect(toLiveChoosingPrompt('请猜测3号的角色：')).toBe('请让玩家猜测3号的角色：');
});

it('removes player second-person wording in live role prompts, waiting copy, empty choices, and day recording', () => {
  const snap = hostSnapshot();
  for (const roleId of ['Dreamer', 'Sailor', 'Nightwatchman', 'Acrobat', 'Butler', 'Ogre', 'Preacher', 'Organgrinder'] as const) {
    const action = targetAction(roleId);
    expect(playerSelectionCopy(action, snap, true).prompt).not.toContain('你');
  }
  const kazaliRole: NightAction = {
    ...targetAction('Kazali'),
    decision: { ...targetAction('Kazali').decision!, type: 'chooseRole', prompt: '你想让3号成为哪位爪牙？', roles: ['Poisoner'] },
  };
  expect(playerSelectionCopy(kazaliRole, snap, false).prompt).toBe('你想让3号成为哪位爪牙？');
  expect(playerSelectionCopy(kazaliRole, snap, true).prompt).toBe('卡扎力让3号成为哪位爪牙？');

  const summonerRole: NightAction = {
    ...targetAction('Summoner'),
    targets: ['s2'],
    decision: { ...targetAction('Summoner').decision!, type: 'chooseRole', roles: ['Imp'] },
  };
  expect(playerSelectionCopy(summonerRole, snap, false).prompt).toBe('你想让2号 玩家2成为哪位恶魔？');
  expect(playerSelectionCopy(summonerRole, snap, true).prompt).toBe('召唤师让2号 玩家2成为哪位恶魔？');

  expect(playerSelectionCopy(targetAction('Nightwatchman'), snap, true).emptyChoiceText).toBe('该玩家今晚保留了能力。');
  expect(playerSelectionCopy(targetAction('Po'), snap, true).emptyChoiceText).toBe('该玩家今晚选择了蓄力。');
  expect(playerSelectionCopy(targetAction('Hatter'), snap, true).emptyChoiceText).toBe('该玩家选择了保持原有角色。');
  expect(playerSelectionCopy(targetAction('Alhadikhia'), snap, true).emptyChoiceText).toBe('该玩家选择了今晚不行动。');

  expect(roleWaitingText(targetAction('Imp'), 'storyteller', '1号', true)).toBe('记录1号选择杀害目标…');
  expect(roleReadOnlyPrompt({ ...targetAction('__bluffs'), status: 'waiting' }, 'storyteller', snap, true)).toBe('待选择并向恶魔告知伪装角色。');
  expect(roleActionPrompt({
    ...targetAction('Undertaker'),
    decision: { ...targetAction('Undertaker').decision!, kind: 'storyteller', type: 'information', information: { type: 'information', shape: 'none', editable: false, targets: [], value: { type: 'noExecutionToday' } } },
  }, 'storyteller', snap, true)).toBe('请确认今晚要告知送葬者的信息。');

  expect(jugglerProgress(3, 1, false)).toContain('已提交 2 次');
  expect(jugglerProgress(3, 1, true)).toContain('已记录 2 次');
  const daySnap = playerSnapshot({ phase: 'day', dayStage: 'execution', selfSeatId: 's1' });
  expect(unavailableReason(daySnap, 'Gossip', false)).toBe('请在公聊或等待提名时发起声明。');
  expect(unavailableReason(daySnap, 'Gossip', true)).toBe('请在自由讨论或等待提名时发起声明。');
  expect(unavailableReason(daySnap, 'Goblin', true)).toBe('请在该玩家被提名后的辩论阶段宣称身份。');
});

it('renders live-mode labels in ActionCard, SelectionAction, GroupChoiceAction, VotingPanel, and PhraseToolsCard', () => {
  const snap = hostSnapshot({
    phase: 'day',
    dayStage: 'chat',
    grimoire: { id: 'g1', actorSeat: 1, state: 'ready', deadline: 1 },
  });
  const baseProps = { room, snapshot: snap, begin: () => {}, send: () => true, now: 10_000 };

  const grimoireView = render(wrapLive(
    <ActionCard
      action={{ ...targetAction('Spy'), stage: 'complete', status: 'done', actorId: '1', content: { type: 'grimoireReceipt', completed: false } }}
      snapshot={snap} host begin={() => {}} send={() => true} now={10_000}
    />,
  ));
  expect(screen.queryByRole('button', { name: '继续等待' })).toBeNull();
  grimoireView.unmount();

  const pendingBookView = render(wrapLive(
    <ActionCard
      action={{ ...targetAction('Spy'), stage: 'complete', status: 'done', actorId: '1', content: { type: 'grimoireReceipt', completed: false } }}
      snapshot={hostSnapshot({ grimoire: undefined })} host begin={() => {}} send={() => true} now={0}
    />,
  ));
  expect(screen.getByRole('status').textContent).toBe('待向玩家展示魔典');
  pendingBookView.unmount();

  const selectionView = render(wrapLive(
    <SelectionAction
      action={{
        ...targetAction('Alhadikhia'),
        eligiblePlayers: ['s1', 's2', 's3'],
        decision: { ...targetAction('Alhadikhia').decision!, min: 3, max: 3, candidates: [1, 2, 3], requiredSeats: [2] },
      }}
      snapshot={hostSnapshot()} host begin={() => {}} send={() => true} now={0}
    />,
  ));
  expect(selectionView.container.textContent).toContain('顺序由玩家决定');
  expect(selectionView.container.textContent).not.toContain('顺序由你决定');
  expect(selectionView.container.textContent).toContain('请让玩家依次选择 3 名玩家');
  expect(screen.getByRole('button', { name: '记录选择' })).toBeTruthy();
  selectionView.unmount();

  const groupView = render(wrapLive(
    <GroupChoiceAction
      action={{
        ...targetAction('Alhadikhia'),
        decision: {
          ...targetAction('Alhadikhia').decision!,
          type: 'chooseOption',
          canAnswer: false,
          options: [{ id: 'live', label: '活' }, { id: 'die', label: '死' }],
          group: { id: 'grp1', mode: 'parallel', visibility: 'public', startedAt: 0, mutableUntilDeadline: false, shareDrafts: false, drafts: [] },
        },
      }}
      snapshot={hostSnapshot()} host begin={() => {}} send={() => true} now={0}
    />,
  ));
  expect(screen.getByRole('status').textContent).toBe('请按顺序记录参与玩家的选择…');
  expect(screen.getByRole('button', { name: '结束记录并结算' })).toBeTruthy();
  groupView.unmount();

  const voteView = render(wrapLive(<VotingPanel {...baseProps} />));
  expect(voteView.container.querySelector('.voting-stage')?.textContent).toBe('自由讨论');
  voteView.unmount();

  const phraseView = render(wrapLive(
    <MezephelesToolCard {...baseProps} tool={{ kind: 'mezepheles', seatId: 's1', phraseKey: 'mezepheles.word:1', text: '黑夜', triggered: false }} />,
  ));
  expect(phraseView.container.textContent).toContain('私下交谈时');
  expect(screen.getByRole('radio', { name: '私下场合' })).toBeTruthy();
});
