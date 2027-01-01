import { expect, it } from 'vitest';
import type { GameInformation, JournalEvent } from '@ticktale/core';
import { journalEntry } from '../fixtures/journal';
import { JOURNAL_EVENT_NAMES, informationReceipt, ownInformationEntries, personalJournalEntries, renderInformation, renderJournalEntry } from '../../src/features/game/journal/journalRendering';
import { compactEntry, informationText } from '../../src/features/game/journal/summaryText';
import { journalSeats } from '../../src/features/game/journal/journalSeats';
import { summarizeJournal } from '../../src/features/game/journal/journalSummary';
it('shortens only role labels that already match the information shown to the storyteller', () => {
  const seatNames = new Map([[1, '甲'], [2, '乙']]);
  const seatRoles = new Map([[1, 'Nightwatchman'], [2, 'Klutz']]);
  const viewer = { storyteller: true, seatNames, seatRoles };
  const note = journalEntry(1, { type: 'information.received', recipientSeat: 2, channel: 'ability',
    actualMessage: { type: 'nightwatchmanKnown', player: { seat: 1 } } }, { actorSeat: 1, actionId: 'notice' });
  const claim = journalEntry(2, { type: 'public.claim', seat: 2, claim: { type: 'custom', tag: 'klutz', text: '1' } });
  expect(summarizeJournal([note], viewer)[0]?.text).toContain('（守夜人）向2号 乙（呆瓜）表明了身份');
  expect(summarizeJournal([claim], viewer)[0]?.text).toContain('（呆瓜）公开选择');
  expect(summarizeJournal([claim], { selfSeat: 1, seatNames })[0]?.text).toContain('以呆瓜身份');
  const message = { type: 'executedRole', player: { seat: 2 }, role: 'klutz' } as const;
  expect(informationText(message, 1, { ...viewer, eventRoles: seatRoles })).toContain('死于处决的是2号 乙（呆瓜）');
  expect(informationText({ ...message, role: 'spy' }, 1, { ...viewer, eventRoles: seatRoles })).toContain('（呆瓜）是间谍');
});

const cases: Array<[JournalEvent, string]> = [
  [{ type: 'group-choice.resolved', groupId: 'group', seat: 2, visibility: 'public', value: 'join' }, '2号'],
  [{ type: 'phrase.triggered', player: 2, phraseKey: 'secret', channel: 'public', count: 1, intentId: 'intent' }, '2号'],
  [{ type: 'ability.announced', text: '守夜人的能力已公开。' }, '守夜人的能力已公开'],
  [{ type: 'attack.declared', role: 'po', abilityKey: 'kill', abilityInstanceId: 'po-instance', sourceRole: 'po', mode: 'actual', batchId: 'po-batch', night: 2, kind: 'attack', targets: [2] }, '珀选择袭击2号'],
  [{ type: 'information.rulingRecorded', role: 'savant', abilityKey: 'information', reference: { truths: [true, false] }, policy: 'oneTrue' }, '恰好一真一假'],
  [{ type: 'interaction.applied', ruleId: 'example', revision: '1', stage: 'night' }, '本次行动受相克规则影响'],
  [{ type: 'grimoire.display', recipientSeat: 1, state: 'opened' }, '已打开魔典'],
  [{ type: 'declaration.resolved', actor: 1, ability: 'slayer', target: 2, intentId: 'one', died: false }, '没有发生任何事'],
  [{ type: 'game.started' }, '对局开始'],
  [{ type: 'game.ended', winner: 'good', reason: '全部恶魔死亡' }, '善良阵营获胜'],
  [{ type: 'phase.changed', phase: 'day', stage: 'dawn' }, '天亮'],
  [{ type: 'public.claim', seat: 1, claim: { type: 'roleGuess', guesses: [{ target: { seat: 2 }, role: 'imp' }] } }, '2号是小恶魔'],
  [{ type: 'nomination.made', nominator: 1, nominee: 2 }, '1号提名2号'],
  [{ type: 'vote.completed', nominator: 1, nominee: 2, visibility: 'blind' }, '计票结果保密'],
  [{ type: 'vote.handsShown', nominee: 2, casts: [{voter: 3, inFavor: true, votes: 2}] }, '3号'],
  [{ type: 'vote.cast', nominee: 2, casts: [{ voter: 1, inFavor: false, deadVoteConsumed: false }] }, '未举手赞成'],
  [{ type: 'vote.settled', nominator: 1, nominee: 2, votes: 0, threshold: 3, tied: false, invalidated: false, result: 'rejected' }, '0票，门槛 3 票；未通过'],
  [{ type: 'execution.resolved', seat: 2, died: false }, '未死亡'],
  [{ type: 'choice.made', chooserSeat: 1, displayRole: 'poisoner', choiceKind: 'player', selection: { seats: [2] } }, '当时角色：投毒者'],
  [{ type: 'choice.passed', chooserSeat: 1, displayRole: 'monk', choiceKind: 'player' }, '放弃选择玩家'],
  [{ type: 'information.received', recipientSeat: 2, channel: 'ability', actualMessage: { type: 'evilNeighborCount', count: 0 } }, '当时角色未知'],
  [{ type: 'action.started', role: 'ravenkeeper', abilityKey: 'deathInformation', mode: 'simulated', sourceRole: 'drunk', parentActionId: 'parent' }, '父行动：parent'],
  [{ type: 'action.resolved', role: 'pukka', abilityKey: 'settlePoison', outcome: 'scheduled', targetSeat: 2, consideredSeats: [1, 2], reason: '延后结算', originActionId: 'origin', referenceMessage: { type: 'evilNeighborCount', count: 1 } }, '来源行动：origin'],
  [{ type: 'death.resolved', seat: 2, outcome: 'prevented', sourceSeat: 1, tags: ['demon'], preventedBy: [{ seat: 2, role: 'soldier' }], bypassedPreventions: [{ seat: 3, role: 'monk' }], originActionId: 'poison' }, '穿透保护：3号的僧侣'],
  [{ type: 'life.changed', seat: 2, alive: false }, '2号死亡'],
  [{ type: 'life.announced', seat: 2, alive: true }, '公告：2号复活'],
  [{ type: 'effect.changed', effectId: 'e1', targetSeat: 2, sourceSeat: 1, role: 'poisoner', kind: 'poisoned', state: 'suspended', key: 'poison', originActionId: 'a1' }, '2号暂时不再受1号（投毒者）的毒效影响'],
  [{ type: 'status.changed', seat: 2, before: { drunk: false, poisoned: false, alive: true }, after: { drunk: true, poisoned: true, alive: false } }, '清醒、未中毒、存活 → 醉酒、中毒、死亡'],
  [{ type: 'privateState.changed', ownerSeat: 1, role: 'butler', key: 'master', targetSeat: 2, state: 'ended' }, '2号不再是1号（管家）的主人'],
  [{ type: 'identity.changed', seat: 1, before: 'scarlet-woman', after: 'imp' }, '从红唇女郎变为小恶魔'],
  [{ type: 'alignment.changed', seat: 1, before: 'good', after: 'evil' }, '阵营从善良变为邪恶'],
  [{ type: 'ruling.made', role: 'spy', abilityKey: 'grimoire', rule: 'information', answer: false }, '答案：否'],
  [{ type: 'registration.resolved', seat: 2, askerSeat: 1, reading: 'role', before: { role: 'spy', team: 'minion', alignment: 'evil' }, after: { role: 'chef', team: 'townsfolk', alignment: 'good' } }, '间谍、爪牙、邪恶 → 厨师、镇民、善良'],
  [{ type: 'setup.applied', role: 'baron', abilityKey: 'setup', rule: 'outsiderDelta', countDelta: 2 }, '数量调整：+2'],
  [{ type: 'rule.applied', role: 'butler', abilityKey: 'voteSettlement', rule: 'ballotAdjusted', targetSeat: 2, votesBefore: 1, votesAfter: 0 }, '票重 1 → 0'],
];
it.each(cases)('renders canonical $0.type with meaningful fact text', (event, expected) => {
  expect(renderJournalEntry(journalEntry(1, event))).toContain(expected);
});
it.each(cases)('summarizes $0.type without exposing internal action/effect identifiers', event => {
  const text = compactEntry(journalEntry(1, event, { actionId: 'opaque-internal-action' }), {});
  expect(text).toMatch(/[\u4e00-\u9fff]/u);
  expect(text).not.toMatch(/opaque-internal-action|父行动|来源行动|效果 e1|undefined/);
});
it('书生额外击杀被转移时，主持按实际选择者回看原选和结果', () => {
  const entry = journalEntry(2, { type: 'rule.applied', role: 'shusheng', abilityKey: 'kill',
    rule: 'choiceRedirected', targetSeat: 2, redirect: {
      chooserSeat: 3, choiceSeq: 1, seat: 4, sourceSeat: 2, sourceRole: 'banxian',
    } }, { actorSeat: 1 });
  expect(compactEntry(entry)).toContain('3号原选2号，因2号的半仙改为4号');
  expect(journalSeats([entry])).toEqual([1,2,3,4]);
});

it('keeps action ids on role-change identities but not on dealt identities', () => {
  const dealt = ownInformationEntries([journalEntry(1, { type: 'information.received', recipientSeat: 1, channel: 'setup', actualMessage: { type: 'identity', role: 'washerwoman', alignment: 'good' } })], 1);
  const changed = ownInformationEntries([journalEntry(2, { type: 'information.received', recipientSeat: 1, channel: 'setup', actualMessage: { type: 'identity', role: 'imp', alignment: 'evil' } }, { actionId: 'a1' })], 1);
  expect(informationReceipt(dealt[0]!, 'epoch').actionId).toBeUndefined();
  expect(informationReceipt(changed[0]!, 'epoch').actionId).toBe('a1');
});
it('renders all hands in one line grouped by stance and marks consumed ghost votes', () => {
  const entry = journalEntry(1, { type: 'vote.cast', nominee: 4, casts: [
    { voter: 2, inFavor: false, deadVoteConsumed: false },
    { voter: 1, inFavor: true, deadVoteConsumed: true },
    { voter: 3, inFavor: true, deadVoteConsumed: false },
  ] });
  expect(renderJournalEntry(entry)).toBe('处决4号：举手赞成 1号（消耗亡者票）、3号；未举手赞成 2号。');
});
it('omits the empty stance group for a unanimous ballot', () => {
  const inFavor = journalEntry(1, { type: 'vote.cast', nominee: 2, casts: [
    { voter: 1, inFavor: true, deadVoteConsumed: false },
    { voter: 3, inFavor: true, deadVoteConsumed: false },
  ] });
  const against = journalEntry(2, { type: 'vote.cast', nominee: 2, casts: [
    { voter: 1, inFavor: false, deadVoteConsumed: false },
    { voter: 3, inFavor: false, deadVoteConsumed: false },
  ] });
  expect(renderJournalEntry(inFavor)).toBe('处决2号：举手赞成 1号、3号。');
  expect(renderJournalEntry(against)).toBe('处决2号：未举手赞成 1号、3号。');
});
it.each(['setup', 'ability'] as const)('names the received identity once in a %s receipt', channel => {
  const entry = journalEntry(1, { type: 'information.received', recipientSeat: 2, channel,
    displayRole: 'librarian', actualMessage: { type: 'identity', role: 'librarian', alignment: 'good' },
  });
  const text = renderJournalEntry(entry);
  expect(text.match(/图书管理员/g)).toHaveLength(1);
  expect(text).toContain('2号');
  expect(text).toContain('善良');
  expect(text).toContain(channel === 'setup' ? '设置' : '能力');
});
it('keeps a distinct historical role alongside the newly delivered identity', () => {
  const entry = journalEntry(1, { type: 'information.received', recipientSeat: 2, channel: 'setup',
    displayRole: 'scarlet-woman', actualMessage: { type: 'identity', role: 'imp', alignment: 'evil' },
  });
  const text = renderJournalEntry(entry);
  expect(text).toContain('当时角色：红唇女郎');
  expect(text).toContain('你的角色是小恶魔，阵营为邪恶');
});
it('explains known mechanical reasons and typed role/alignment rulings in player language', () => {
  expect(renderJournalEntry(journalEntry(1, { type: 'action.resolved', role: 'poisoner', abilityKey: 'poison', outcome: 'ineffective', reason: 'impaired' }))).toContain('原因：醉酒或中毒');
  expect(renderJournalEntry(journalEntry(2, { type: 'ruling.made', role: 'drunk', abilityKey: 'setup', rule: 'chooseRole', answer: 'monk' }))).toContain('答案：僧侣');
  expect(renderJournalEntry(journalEntry(3, { type: 'ruling.made', role: 'recluse', abilityKey: 'decision', rule: 'chooseAlignment', answer: 'evil' }))).toContain('答案：邪恶');
});

it.each([
  [{ type: 'death.resolved', seat: 1, outcome: 'prevented', sourceSeat: null, tags: [], preventedBy: [{ seat: 1, role: 'soldier' }] }, '士兵'],
  [{ type: 'rule.applied', role: 'saint', abilityKey: 'winCondition', rule: 'saint-executed', winner: 'evil' }, '圣徒死于处决'],
  [{ type: 'registration.resolved', seat: 1, askerSeat: 2, reading: 'alignment', before: { role: 'recluse', team: 'outsider', alignment: 'good' }, after: { role: 'imp', team: 'demon', alignment: 'evil' } }, '陌客'],
] satisfies Array<[JournalEvent, string]>)('renders passive role semantics through actual host events', (event, expected) => {
  expect(renderJournalEntry(journalEntry(1, event))).toContain(expected);
});
const messages: Array<[GameInformation, string]> = [
  [{type: 'alignmentPlayers', alignment: 'good', players: [{seat: 2}]}, '善良玩家：2号'],
  [{ type: 'abilityState', active: false }, '失效'],
  [{ type: 'abilityChoice', role: 'fearmonger', players: [{ seat: 2 }] }, '2号'],
  [{ type: 'abilityGrant', role: 'golem', direction: 'received' }, '获得了魔像'],
  [{ type: 'alignment', alignment: 'evil' }, '邪恶'],
  [{ type: 'puzzlemasterDemon', player: { seat: 2 } }, '2号'],
  [{ type: 'bountyHunterPlayer', player: { seat: 2 } }, '2号'],
  [{ type: 'villageIdiotAlignment', player: { seat: 2 }, alignment: 'evil' }, '邪恶'],
  [{ type: 'secretWord', word: '钟楼' }, '钟楼'],
  [{ type: 'secretPhrase', phrase: '月光照钟楼' }, '月光照钟楼'],
  [{ type: 'preacherChosen' }, '传教士'],
  [{ type: 'teamRecognition', audience: 'minions', demons: [{ seat: 3 }, { seat: 4 }], minions: [{ seat: 2 }] }, '恶魔候选：3号、4号；爪牙候选：2号'],
  [{ type: 'roleInPlay', role: 'widow' }, '寡妇在场'],
  [{type:'madnessAlignment',player:{seat:2},alignment:'evil'},'疯狂地证明2号'],
  [{ type: 'kingRole', role: 'monk' }, '仍存活的角色：僧侣'],
  [{ type: 'kingKnown', player: { seat: 2 } }, '2号是国王'],
  [{ type: 'choirboyDemon', player: { seat: 2 } }, '2号是杀死国王的恶魔'],
  [{ type: 'noblePlayers', players: [{ seat: 2 }, { seat: 3 }, { seat: 4 }] }, '2号、3号、4号中恰有一名邪恶玩家'],
  [{ type: 'stewardPlayer', player: { seat: 2 } }, '2号是善良玩家'],
  [{ type: 'knightPlayers', players: [{ seat: 2 }, { seat: 3 }] }, '2号与3号都不是恶魔'],
  [{ type: 'shugenjaDirection', direction: 'clockwise' }, '顺时针方向'],
  [{ type: 'generalAdvantage', advantage: 'neither' }, '双方均势'],
  [{ type: 'highPriestessPlayer', player: { seat: 2 } }, '与2号交谈'],
  [{ type: 'nightwatchmanKnown', player: { seat: 2 } }, '2号是守夜人'],
  [{ type: 'fishermanAdvice', advice: '明天先讨论公开信息。' }, '明天先讨论公开信息'],
  [{ type: 'dreamerRoles', player: { seat: 2 }, goodRole: 'monk', evilRole: 'imp' }, '2号是僧侣或小恶魔'],
  [{ type: 'balloonistPlayer', player: { seat: 2 } }, '得知的玩家是2号'],
  [{ type: 'abilityMalfunctionCount', count: 2 }, '2 名玩家的能力'],
  [{ type: 'demonVoted', yes: true }, '有恶魔投过票'],
  [{ type: 'minionNominated', yes: false }, '没有爪牙发起过提名'],
  [{ type: 'sameAlignment', players: [{ seat: 2 }, { seat: 3 }], yes: false }, '属于不同阵营'],
  [{ type: 'artistAnswer', question: '3号是恶魔吗？', answer: 'unknown' }, '我不知道'],
  [{ type: 'savantStatements', statements: ['2号是善良的', '3号是善良的'] }, '第一条：2号是善良的'],
  [{ type: 'jugglerCount', count: 5 }, '5 次正确'],
  [{ type: 'demonKillerAmongTwo', players: [{ seat: 2 }, { seat: 3 }] }, '杀死你的恶魔'],
  [{ type: 'madness', source: 'cerenovus', role: 'monk', untilDawn: 2 }, '疯狂地证明自己是僧侣'],
  [{ type: 'identity', role: 'imp', alignment: 'evil' }, '小恶魔，阵营为邪恶'],
  [{ type: 'wokeCount', count: 2 }, '2 人在当晚因自身能力被唤醒'],
  [{ type: 'outsiderRoles', roles: ['tinker', 'goon'] }, '修补匠、莽夫'],
  [{ type: 'lunaticChoice', player: { seat: 2 }, targets: [{ seat: 3 }, { seat: 4 }] }, '2号是疯子，本次选择：3号、4号'],
  [{ type: 'evilNeighborPairs', count: 0 }, '0 对'], [{ type: 'evilNeighborCount', count: 0 }, '0 名'],
  [{ type: 'demonMinionDistance', count: 0 }, '距离为 0'], [{ type: 'deadEvilCount', count: 0 }, '0 名邪恶玩家'],
  [{ type: 'twoPlayersOneRole', players: [{ seat: 2 }, { seat: 3 }], role: 'monk' }, '僧侣'],
  [{ type: 'demonAmongTwo', players: [{ seat: 2 }, { seat: 3 }], yes: false }, '没有恶魔'],
  [{ type: 'playerRole', player: { seat: 2 }, role: 'spy' }, '间谍'], [{ type: 'executedRole', player: { seat: 2 }, role: 'saint' }, '圣徒'],
  [{ type: 'noTownsfolk' }, '没有可告知的镇民'], [{ type: 'noOutsiders' }, '没有外来者'], [{ type: 'noMinions' }, '没有可告知的爪牙'], [{ type: 'noExecutionToday' }, '今天没有玩家死于处决'],
  [{ type: 'evilRecognition', demon: { seat: 3 }, minions: [{ seat: 2 }] }, '恶魔：3号；爪牙：2号'],
  [{ type: 'demonBluffs', bluffs: ['chef', 'monk'] }, '厨师、僧侣'],
];
it.each(messages)('renders the exact $0.type actual message', (message, expected) => expect(renderInformation(message)).toContain(expected));

it('keeps personal receipt/choice ownership after reveal even when someone else was the actor', () => {
  const entries = [
    journalEntry(1, { type: 'information.received', recipientSeat: 1, displayRole: 'chef', channel: 'ability', actualMessage: { type: 'evilNeighborPairs', count: 0 } }, { actorSeat: 2 }),
    journalEntry(2, { type: 'information.received', recipientSeat: 2, displayRole: 'spy', channel: 'ability', actualMessage: { type: 'noMinions' } }, { actorSeat: 1 }),
    journalEntry(3, { type: 'choice.passed', chooserSeat: 2, displayRole: 'monk', choiceKind: 'player' }, { actorSeat: 1 }),
    journalEntry(4, { type: 'choice.made', chooserSeat: 1, displayRole: 'poisoner', choiceKind: 'player', selection: { seats: [3] } }),
    journalEntry(5, { type: 'action.started', role: 'imp', abilityKey: 'kill', mode: 'actual' }, { actorSeat: 2 }),
    journalEntry(6, { type: 'action.started', role: 'chef', abilityKey: 'information', mode: 'actual' }, { actorSeat: 1 }),
  ];
  expect(ownInformationEntries(entries, 1).map(entry => entry.id)).toEqual(['j1']);
  expect(personalJournalEntries(entries, 1).map(entry => entry.id)).toEqual(['j1', 'j4']);
  expect(personalJournalEntries(entries, undefined)).toEqual([]);
});

const deliveries: Array<[GameInformation, string, number[], { playerIds: string[]; roleId?: string; roleIds?: string[] } | undefined, boolean]> = [
  [{ type: 'zhifuDeath', yes: false }, '没有外来者', [1], { playerIds: [] }, true],
  [{ type:'gudiaoRole',role:'monk' }, '僧侣', [1], {playerIds:[],roleId:'Monk'}, true],
  [{ type:'tixingguanRole',role:'slayer' }, '猎手', [1], {playerIds:[],roleId:'Slayer'}, true],
  [{ type:'heshangTriggered' }, '和尚能力', [1], {playerIds:[]}, true],
  [{ type:'chongfeiException',effect:'poisoned' }, '中毒', [1], {playerIds:[]}, true],
  [{ type:'qintianjianDirection',direction:'equal' }, '等距', [1], {playerIds:[]}, true],
  [{ type:'yinyangshiRoles',roles:['monk','slayer','imp','poisoner'] }, '两个在场', [1], {playerIds:[],roleIds:['Monk','Slayer','Imp','Poisoner']}, true],
  [{ type:'yishiAnswer',role:'imp',yes:false }, '小恶魔不在场', [1], {playerIds:[],roleId:'Imp'}, true],
  [{ type: 'bingbiPlayer', player: { seat: 2 } }, '2号', [1,2], { playerIds: ['2'] }, true],
  [{ type: 'dianxiaoerGuests', players: [{ seat: 2 }, { seat: 3 }] }, '其中一人醉酒', [1,2,3], { playerIds: ['2','3'] }, true],
  [{ type: 'yinlurenHit', yes: true }, '有人被邪恶玩家选中或受到其能力影响', [1], { playerIds: [] }, true],
  [{ type: 'fangshiRoles', roles: ['imp','monk'] }, '小恶魔、僧侣', [1], { playerIds: [], roleIds: ['Imp','Monk'] }, true],
  [{ type: 'langzhongWord', word: '死亡' }, '死亡', [1], { playerIds: [] }, true],
  [{ type: 'dreamerRoles', player: { seat: 2 }, goodRole: 'monk', evilRole: 'imp' }, '2号是僧侣或小恶魔', [1, 2], { playerIds: ['2'], roleIds: ['Monk', 'Imp'] }, false],
  [{ type: 'abilityMalfunctionCount', count: 2 }, '2名玩家的能力受其他角色干扰', [1], undefined, false],
  [{ type: 'demonVoted', yes: true }, '有恶魔投过票', [1], undefined, false],
  [{ type: 'minionNominated', yes: false }, '没有爪牙发起过提名', [1], undefined, false],
  [{ type: 'sameAlignment', players: [{ seat: 2 }, { seat: 3 }], yes: false }, '属于不同阵营', [1, 2, 3], undefined, false],
  [{ type: 'artistAnswer', question: '恶魔在偶数座位吗？', answer: 'unknown' }, '我不知道', [1], undefined, false],
  [{ type: 'savantStatements', statements: ['2号是善良的', '3号是善良的'] }, '两条信息分别是「2号是善良的」和「3号是善良的」', [1], undefined, false],
  [{ type: 'jugglerCount', count: 5 }, '猜中了5次', [1], undefined, false],
  [{ type: 'demonKillerAmongTwo', players: [{ seat: 2 }, { seat: 3 }] }, '杀死你的恶魔', [1, 2, 3], undefined, false],
  [{ type: 'madness', source: 'cerenovus', role: 'monk', untilDawn: 2 }, '疯狂地证明自己是僧侣', [1], undefined, false],
  [{type:'madnessAlignment',player:{seat:2},alignment:'evil'}, '疯狂地证明2号', [1,2], {playerIds:['2']}, true],
  [{ type: 'kingRole', role: 'monk' }, '僧侣', [1], { playerIds: [], roleId: 'Monk' }, true],
  [{ type: 'kingKnown', player: { seat: 2 } }, '2号是国王', [1, 2], { playerIds: ['2'] }, true],
  [{ type: 'choirboyDemon', player: { seat: 2 } }, '2号是杀死国王的恶魔', [1, 2], { playerIds: ['2'] }, true],
  [{ type: 'noblePlayers', players: [{ seat: 2 }, { seat: 3 }, { seat: 4 }] }, '恰有一名邪恶玩家', [1, 2, 3, 4], { playerIds: ['2', '3', '4'] }, true],
  [{ type: 'stewardPlayer', player: { seat: 2 } }, '2号是善良玩家', [1, 2], { playerIds: ['2'] }, true],
  [{ type: 'knightPlayers', players: [{ seat: 2 }, { seat: 3 }] }, '都不是恶魔', [1, 2, 3], { playerIds: ['2', '3'] }, true],
  [{ type: 'shugenjaDirection', direction: 'counterclockwise' }, '逆时针', [1], { playerIds: [] }, true],
  [{ type: 'generalAdvantage', advantage: 'neither' }, '双方均势', [1], { playerIds: [] }, true],
  [{ type: 'highPriestessPlayer', player: { seat: 2 } }, '与2号交谈', [1, 2], { playerIds: ['2'] }, true],
  [{ type: 'nightwatchmanKnown', player: { seat: 2 } }, '2号是守夜人', [1, 2], { playerIds: ['2'] }, true],
  [{ type: 'fishermanAdvice', advice: '留意今天的提名' }, '留意今天的提名', [1], { playerIds: [] }, true],
  [{ type: 'lunaticChoice', player: { seat: 2 }, targets: [], roles: ['monk'] }, '僧侣', [1, 2], { playerIds: ['2'], roleIds: ['Monk'] }, true],
];
it.each(deliveries)('retains delivered $0.type through receipts, summaries and seat links', (message, expected, seats, fields, matchReceiptText) => {
  const entry = journalEntry(1, { type: 'information.received', recipientSeat: 1, displayRole: 'monk', channel: 'ability', actualMessage: message });
  expect(informationText(message)).toContain(expected);
  expect(summarizeJournal([entry], { selfSeat: 1 })[0]!.text).toContain(expected);
  expect(journalSeats([entry])).toEqual(seats);
  const receipt = informationReceipt(ownInformationEntries([entry], 1)[0]!, 'epoch');
  expect(receipt).toMatchObject({ messageType: message.type, ...fields });
  expect(receipt.text).not.toContain('undefined');
  if (matchReceiptText) expect(receipt.text).toContain(expected);
});

it.each<[JournalEvent, string, number[]]>([
  [{ type: 'interaction.applied', ruleId: 'cerenovus-goblin', revision: '1', stage: 'characterCandidates' }, '洗脑师与哥布林的相克影响了可选角色', [1]],
  [{ type: 'attack.declared', role: 'imp', abilityKey: 'kill', abilityInstanceId: 'opaque-instance', sourceRole: 'imp', mode: 'actual', batchId: 'opaque-batch', night: 1, kind: 'attack', targets: [3, 2] }, '选择袭击3号和2号', [1, 2, 3]],
  [{ type: 'ability.announced', text: '1号宣称自己是哥布林。' }, '1号宣称自己是哥布林', [1]],
])('retains %j as a readable and locatable journal fact', (event, expected, seats) => {
  const entry = journalEntry(1, event, { actorSeat: 1, actionId: 'opaque-action' });
  expect(JOURNAL_EVENT_NAMES[event.type]).toMatch(/[\u4e00-\u9fff]/u);
  expect(compactEntry(entry, {})).toContain(expected);
  expect(compactEntry(entry, {})).not.toMatch(/opaque-instance|opaque-action|undefined/);
  expect(journalSeats([entry])).toEqual(seats);
});

it('keeps structured type guesses visible without substituting character names',()=>{
  const entry=journalEntry(1,{type:'public.claim',seat:1,claim:{type:'teamGuess',guesses:[{target:{seat:2},team:'minion'},{target:{seat:3},team:'demon'}]}});
  expect(compactEntry(entry,{})).toContain('2号是爪牙');
  expect(compactEntry(entry,{})).toContain('3号是恶魔');
  expect(journalSeats([entry])).toEqual([1,2,3]);
});

it('renders a completed secret ballot without inventing a tally or hand list', () => {
  const entry = journalEntry(1, {type: 'vote.completed', nominator: 1, nominee: 2, visibility: 'blind'}, {phase: 'day', audience: {kind: 'public'}});
  expect(JOURNAL_EVENT_NAMES[entry.event.type]).toBeTruthy();
  expect(renderJournalEntry(entry)).toContain('保密');
  expect(compactEntry(entry, {})).toContain('保密');
  expect(compactEntry(entry, {})).not.toMatch(/得\d+票|门槛|最高票/);
  expect(journalSeats([entry])).toEqual([1, 2]);
});

it('renders the supplied raw hands without requiring hidden debit details', () => {
  const entry = journalEntry(1, {type: 'vote.handsShown', nominee: 2, casts: [{voter: 3, inFavor: true, votes: 2}]}, {phase: 'day', audience: {kind: 'public'}});
  expect(JOURNAL_EVENT_NAMES[entry.event.type]).toBeTruthy();
  expect(renderJournalEntry(entry)).toContain('3号');
  expect(compactEntry(entry, {})).toContain('3号');
  expect(compactEntry(entry, {})).not.toContain('消耗亡者票');
  expect(journalSeats([entry])).toEqual([2, 3]);
});

it.each([['given', '授予'], ['received', '获得']] as const)('renders a %s ability receipt without asserting a role is in play', (direction, verb) => {
  const entry = journalEntry(1, {type: 'information.received', recipientSeat: 2, channel: 'setup', actualMessage: {type: 'abilityGrant', role: 'golem', direction}});
  const receipt = informationReceipt(ownInformationEntries([entry], 2)[0]!, 'epoch');
  expect(receipt).toMatchObject({messageType: 'abilityGrant', grantDirection: direction, playerIds: []});
  expect(receipt.text).toContain(verb);
  expect(compactEntry(entry, {})).toContain(verb);
  expect(receipt.text).not.toContain('在场');
  expect(journalSeats([entry])).toEqual([2]);
});
