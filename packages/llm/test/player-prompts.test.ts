import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it, vi } from 'vitest';
import { loadPlayerPromptText } from '../src/player/content.js';
import { buildFixedPrompt, buildPlayerMessages, type PlayerContent } from '../src/player/prompts.js';
import { createInitialPlayerState } from '../src/player/state.js';
import type { PlayerContext, PlayerTask, PublicRoleCard } from '../src/player/types.js';
import { expandHistory, personaCard, withoutRecordIds } from './player-fixtures.js';

const files = vi.hoisted(() => ({
  edit: new Map<string, (text: string) => string>(),
  delay: (file: string) => file.length % 3,
}));

vi.mock('node:fs/promises', async load => {
  const fs = await load<typeof import('node:fs/promises')>();
  return { ...fs, readFile: async (path: string | URL, encoding: 'utf8') => {
    const file = typeof path === 'string' ? path : fileURLToPath(path);
    const text = await fs.readFile(path, encoding);
    await new Promise(resolve => setTimeout(resolve, files.delay(file)));
    return files.edit.get(basename(file))?.(text) ?? text;
  } };
});

afterEach(() => {
  files.edit.clear();
  files.delay = file => file.length % 3;
});

function editManifest(edit: (manifest: Record<string, unknown>) => unknown) {
  files.edit.set('manifest.json', text => JSON.stringify(edit(JSON.parse(text))));
}

it('rejects missing and empty declared prompt files', async () => {
  editManifest(manifest => ({ ...manifest, shared: { ...manifest.shared as object, common: 'shared/missing.md' } }));
  await expect(loadPlayerPromptText()).rejects.toThrow(/missing\.md/);
  files.edit.clear();
  files.edit.set('common.md', () => ' \r\n ');
  await expect(loadPlayerPromptText()).rejects.toThrow(/common\.md.*[Ee]mpty/);
});

it('rejects unknown manifest fields, duplicate paths, traversal and protocol mismatches', async () => {
  editManifest(manifest => ({ ...manifest, extra: true }));
  await expect(loadPlayerPromptText()).rejects.toThrow(/manifest\.json.*extra/);
  editManifest(manifest => ({ ...manifest, shared: { ...manifest.shared as object,
    common: (manifest.shared as { output: string }).output } }));
  await expect(loadPlayerPromptText()).rejects.toThrow(/manifest\.json.*[Dd]uplicate.*output\.md/);
  editManifest(manifest => ({ ...manifest, shared: { ...manifest.shared as object, common: '../outside.md' } }));
  await expect(loadPlayerPromptText()).rejects.toThrow(/\.\.\/outside\.md/);
  editManifest(manifest => ({ ...manifest, protocolVersion: 'unsupported' }));
  await expect(loadPlayerPromptText()).rejects.toThrow(/manifest\.json.*protocolVersion/);
});

it('loads a frozen snapshot independently of cwd, read order and README and hashes changed prompt text', async () => {
  const first = await loadPlayerPromptText();
  const cwd = process.cwd();
  try {
    process.chdir(fileURLToPath(new URL('../../../', import.meta.url)));
    files.delay = file => 3 - file.length % 3;
    files.edit.set('README.md', () => 'Changed README');
    editManifest(manifest => Object.fromEntries(Object.entries(manifest).reverse()));
    expect(await loadPlayerPromptText()).toEqual(first);
    files.edit.set('guide.md', text => text + '\n只复述有用的话。\n');
    expect((await loadPlayerPromptText()).digest).not.toBe(first.digest);
    files.edit.delete('guide.md');
    files.edit.set('common-rules.md', text => text + '\n核对本次选择。\n');
    expect((await loadPlayerPromptText()).digest).not.toBe(first.digest);
  } finally {
    process.chdir(cwd);
  }
  expect(Object.isFrozen(first)).toBe(true);
  for (const block of [first.shared, first.shared.alignments, first.speech, first.action, first.action.tasks]) {
    expect(Object.isFrozen(block)).toBe(true);
  }
});

function publicScript(system: string) {
  return JSON.parse(system.split('## 本局公开剧本\n\n')[1]!.split('\n')[0]!);
}

const scriptRoles: readonly PublicRoleCard[] = [
  { id: 'soldier', name: '士兵', ability: '公开士兵能力', category: 'townsfolk' },
  { id: 'imp', name: '小恶魔', ability: '公开小恶魔能力' },
];
const seat = { perceivedRole: 'soldier', perceivedAlignment: 'good', bluffRoleId: null, scriptRoles, scriptRoleIds: ['soldier', 'imp'], playerCount: 2 } as const;
const speech: PlayerTask = { kind: 'speech', channel: 'public', trigger: 'opening' };

it('expands night asterisks only in copied prompt ability text and reuses the normalized prefix', async () => {
  const content = await playerContent();
  const ability = '每个夜晚*，选择一名玩家。在夜晚*可以发动一次。每个夜晚的其他说明与标记*保留。';
  const expanded = '在每个除了首夜的其他夜晚，选择一名玩家。在除了首夜的其他夜晚可以发动一次。每个夜晚的其他说明与标记*保留。';
  const cards = [{ ...scriptRoles[0]!, ability }, scriptRoles[1]!];
  const before = structuredClone(cards);
  const fixed = buildFixedPrompt(content, { ...seat, scriptRoles: cards });
  const reference = publicScript(fixed.system);
  expect(reference.scriptRolesIndex[0]).toContain('在每个除了首夜的其他夜晚');
  expect(JSON.parse(buildPlayerMessages(content, fixed, context, speech)[1].content).keyAbilities)
    .toEqual([{ id: 'soldier', ability: expanded }]);
  expect(cards).toEqual(before);
  const normalized = buildFixedPrompt(content, { ...seat, scriptRoles: [{ ...cards[0]!, ability: expanded }, cards[1]!] });
  expect(normalized.system).toBe(fixed.system);
  expect(normalized.key).toBe(fixed.key);
});
const vote: PlayerTask = { kind: 'vote', nominator: 1, nominee: 2, canRaise: true, isDead: false,
  deadVoteAvailable: false, prompt: '请就本次提名投票。\n原文仍保留。' };
const nominate: PlayerTask = { kind: 'nominate', candidates: [2] };
const context: PlayerContext = {
  day: 1,
  phase: 'day',
  dayStage: 'chat',
  self: { seat: 1, name: '一号', role: 'soldier', roleName: '士兵', alignment: 'good', alive: true, deadVoteAvailable: true },
  board: [
    { seat: 1, name: '一号', isSelf: true, alive: true, deadVoteUsed: false, nominatedToday: false, wasNominatedToday: false },
    { seat: 2, name: '二号', alive: true, deadVoteUsed: false, nominatedToday: false, wasNominatedToday: false },
  ],
  dayCourt: {
    day: 1, stage: 'chat', aliveCount: 2, voteThreshold: 1, onBlock: null,
    highestVotesToBeat: null, votesNeededToLead: 1, executedToday: null, rounds: [],
  },
  publicLedger: { days: [{ day: 1, nightDeaths: [] }] },
  publicChat: [{ id: 'log-1', day: 1, phase: 'day', from: 2, text: ' 聊天\n原文 ' }],
  privateChat: [],
  information: [{ id: 'info-1', day: 1, phase: 'night', text: '正式送达的信息' }],
  actions: [{ id: 'op-1', day: 1, phase: 'night', text: '实际已接受的操作' }],
  ...createInitialPlayerState([2], { cardId: 'pink-elf' }),
};

async function playerContent(): Promise<PlayerContent> {
  const rulesSource = { version: 'wiki-1', digest: 'rules-1' };
  return {
    prompts: await loadPlayerPromptText(),
    strategies: { version: 'content-1', digest: 'cards-1', rulesSource,
      cards: { soldier: '本席士兵打法', imp: '小恶魔打法', unknown: '未知打法' } },
    roleActions: { version: 'content-1', digest: 'cards-1', rulesSource, cards: { imp: '小恶魔行动卡' } },
    personas: { version: 'content-1', digest: 'cards-1', rulesSource, cards: { 'pink-elf': personaCard } },
    rulesSource,
  };
}

it('serializes recognition uncertainty without upgrading the first candidate or a Magician to a known teammate', async () => {
  const content = await playerContent();
  const fixed = buildFixedPrompt(content, { ...seat, perceivedRole: 'imp', perceivedAlignment: 'evil' });
  const input: PlayerContext = {
    ...context,
    self: { ...context.self, role: 'imp', alignment: 'evil' },
    board: [...context.board, { seat: 3, name: '三号', alive: true, deadVoteUsed: false, nominatedToday: false, wasNominatedToday: false }],
    information: [
      { id: 'r', day: 0, phase: 'night', text: '正式互认候选',
        recognition: { audience: 'demon', demons: [1], minions: [3, 2] } },
      { id: 'w', day: 0, phase: 'night', text: '寡妇在场', roleInPlay: 'widow' },
    ],
  };
  const user = JSON.parse(buildPlayerMessages(content, fixed, input,
    { kind: 'choosePlayers', candidates: [3, 2], min: 1, max: 1 })[1].content);
  expect(user.information[0].entries).toEqual([
    { text: '正式互认候选', recognition: { audience: 'demon', demons: [1], minions: [3, 2] } },
    { text: '寡妇在场', roleInPlay: 'widow' },
  ]);
  expect(user.task.candidateHints).toEqual([
    { seat: 3, alive: true, recognitionCandidate: 'minion' },
    { seat: 2, alive: true, recognitionCandidate: 'minion' },
  ]);
});

it.each([1, 2])('keeps the cross-seat shared public prefix on appending a day %i public chat entry', async day => {
  const content = await playerContent();
  const input = { ...context, day, self: { ...context.self, role: 'imp', alignment: 'evil' as const } };
  const fixed = buildFixedPrompt(content, { ...seat, perceivedRole: 'imp', perceivedAlignment: 'evil' });
  for (const task of [speech, vote]) {
    const initial = buildPlayerMessages(content, fixed, input, task)[1].content;
    const user = JSON.parse(initial);
    expect(Object.keys(user)[0]).toBe('publicLedger');
    if (task.kind === 'speech') expect(Object.keys(user)[1]).toBe('publicChat');
    const marker = ',"day":';
    const updated = buildPlayerMessages(content, fixed, {
      ...input,
      day,
      publicChat: [...input.publicChat, { id: 'extra', day, phase: 'day', from: 2, text: '追加公聊' }],
    }, task)[1].content;
    expect(updated.startsWith(initial.slice(0, initial.indexOf(marker) - (task.kind === 'speech' ? (day === 1 ? 3 : 1) : 0)))).toBe(true);
    expect(user.task).not.toHaveProperty('instruction');
    expect(initial.indexOf(',"task":')).toBeLessThan(initial.indexOf(',"contract":'));
    if (task.kind === 'speech') {
      expect(user.taskGuide).toContain(content.prompts.speech.guide);
      expect(user).not.toHaveProperty('actionCommonRules');
    } else {
      expect(user.taskGuide).toContain(content.prompts.action.tasks.vote);
      expect(user.roleAction).toEqual({ roleId: 'imp', text: '小恶魔行动卡' });
      expect(initial.indexOf(',"roleAction":')).toBeGreaterThan(initial.indexOf(marker));
    }
  }
});

it('shares system bytes and Block 1 publicLedger/publicChat bytes across all seats and alignments', async () => {
  const content = await playerContent();
  const evilSeat = { ...seat, perceivedRole: 'imp', perceivedAlignment: 'evil' as const };
  const evil: PlayerContext = {
    ...context,
    self: { ...context.self, seat: 2, name: '二号', role: 'imp', alignment: 'evil', alive: false },
    information: [], actions: [],
    privateChat: [{ id: 'evil', channel: 'evil', day: 1, phase: 'day', from: 2, text: '密谈' }],
  };
  const good: PlayerContext = {
    ...context, privateChat: [{ id: 'direct', channel: 'direct', day: 1, phase: 'day', from: 1, to: 2, text: '私聊原文' }],
  };
  const good2: PlayerContext = {
    ...context, self: { ...context.self, seat: 2, name: '二号' },
    privateChat: [{ id: 'direct2', channel: 'direct', day: 1, phase: 'day', from: 2, to: 1, text: '另一段私聊' }],
  };
  const goodMessages = buildPlayerMessages(content, buildFixedPrompt(content, seat), good, speech);
  const good2Messages = buildPlayerMessages(content, buildFixedPrompt(content, seat), good2, { kind: 'speech', channel: 'direct', to: 1, trigger: 'reply' });
  const evilMessages = buildPlayerMessages(content, buildFixedPrompt(content, evilSeat), evil, { kind: 'speech', channel: 'direct', to: 1, trigger: 'reply' });
  const prefix = (value: string) => {
    const end = value.indexOf(',"self":');
    expect(end).toBeGreaterThan(0);
    return Buffer.from(value.slice(0, end));
  };
  expect(Buffer.from(evilMessages[0].content).equals(Buffer.from(goodMessages[0].content))).toBe(true);
  expect(prefix(good2Messages[1].content).equals(prefix(goodMessages[1].content))).toBe(true);
  // Even across Good and Evil, Block 1 (publicLedger + publicChat) is byte-identical!
  expect(prefix(evilMessages[1].content).equals(prefix(goodMessages[1].content))).toBe(true);
  expect(evilMessages[1].content).not.toBe(goodMessages[1].content);
});

it('shares live board facts and public defense across seats without moving private vote state ahead of self', async () => {
  const content = await playerContent();
  const board = [
    { seat: 1, name: '一号', alive: true, revivedOnDay: 1, deadVoteUsed: false, nominatedToday: true, wasNominatedToday: false },
    { seat: 2, name: '二号', alive: true, deadVoteUsed: false, nominatedToday: false, wasNominatedToday: true,
      publicFlags: ['claimed_goblin'] },
    { seat: 3, name: '三号', alive: false, deadVoteUsed: true, nominatedToday: false, wasNominatedToday: false,
      diedOn: { day: 1, phase: 'night', cause: 'night' } },
  ] as const;
  const read = (actor: 1 | 2) => {
    const alignment = actor === 1 ? 'good' : 'evil';
    const role = actor === 1 ? 'soldier' : 'imp';
    const input: PlayerContext = {
      ...context, dayStage: 'vote',
      board: board.map(row => row.seat === actor ? { ...row, isSelf: true } : row),
      self: { ...context.self, seat: actor, name: board[actor - 1]!.name, role, alignment },
      dayCourt: { ...context.dayCourt!, stage: 'vote',
        active: { mode: 'vote', nominator: 1, nominee: 2, myOrderIndex: actor, remainingVotersAfterMe: 2 - actor } },
      currentCourtSpeeches: [{ id: 'defense', day: 1, phase: 'day', from: 2, text: '庭审答辩' }],
      privateChat: [{ id: 'p', channel: 'direct', day: 1, phase: 'day', from: 3, to: actor, text: '私信' + actor }],
    };
    const fixed = buildFixedPrompt(content, { ...seat, playerCount: 3, perceivedRole: role, perceivedAlignment: alignment });
    const raw = buildPlayerMessages(content, fixed, input, vote)[1].content;
    const payload = JSON.parse(raw);
    expect(payload.self.seat).toBe(actor);
    expect(payload.dayCourt.active.myOrderIndex).toBe(actor);
    expect(payload.board).toEqual([
      { seat: 1, name: '一号', alive: true, revivedOnDay: 1, nominatedToday: true },
      { seat: 2, name: '二号', alive: true, wasNominatedToday: true, publicFlags: ['claimed_goblin'] },
      { seat: 3, name: '三号', alive: false, deadVoteUsed: true, diedOn: board[2].diedOn },
    ]);
    expect(input.board.find(row => row.seat === actor)?.isSelf).toBe(true);
    return raw.slice(0, raw.indexOf(',"self":'));
  };
  const shared = read(1);
  expect(shared).toBe(read(2));
  expect(shared).toContain('"board":');
  expect(shared).toContain('庭审答辩');
  expect(shared).not.toMatch(/私信|isSelf|myOrderIndex|remainingVotersAfterMe/);
});

it.each([1, 2])('preserves the existing public entry bytes when appending a public chat on day %i', async day => {
  const content = await playerContent();
  const fixed = buildFixedPrompt(content, seat);
  const initial = buildPlayerMessages(content, fixed, context, speech)[1].content;
  const updated = buildPlayerMessages(content, fixed, {
    ...context, publicChat: [...context.publicChat, { id: 'new', day, phase: 'day', from: 2, text: '新增公聊' }],
  }, speech)[1].content;
  const end = initial.indexOf(',"day":');
  expect(end).toBeGreaterThan(3);
  const stable = Buffer.from(initial.slice(0, end - (day === 1 ? 3 : 1)));
  expect(Buffer.from(updated).subarray(0, stable.length).equals(stable)).toBe(true);
});

it('appends action repair after all initial user bytes except the closing brace', async () => {
  const content = await playerContent();
  const fixed = buildFixedPrompt(content, seat);
  const initial = buildPlayerMessages(content, fixed, context, vote)[1].content;
  const repair = buildPlayerMessages(content, fixed, context, vote, { repair: true })[1].content;
  const expected = initial.slice(0, -1) + ',"repair":' + JSON.stringify(content.prompts.shared.repair) + '}';
  expect(Buffer.from(repair).equals(Buffer.from(expected))).toBe(true);
});

it('uses one public prefix and puts private speech and action guidance in their respective user messages', async () => {
  const content = await playerContent();
  const fixed = buildFixedPrompt(content, { ...seat, perceivedRole: 'imp', perceivedAlignment: 'evil' });
  const input: PlayerContext = { ...context, self: { ...context.self, role: 'imp', alignment: 'evil' },
    publicChat: [{ id: 'log-own', day: 1, phase: 'day', from: 1, text: '本席过去原话' }] };
  const speechMessages = buildPlayerMessages(content, fixed, input, speech);
  const actionMessages = buildPlayerMessages(content, fixed, input, { kind: 'choosePlayers', candidates: [1, 2], min: 1, max: 1 });
  expect(speechMessages[0]).toEqual(actionMessages[0]);
  expect(speechMessages[0].content).not.toMatch(/小恶魔打法|小恶魔行动卡|状态与输出契约/);
  const speechUser = JSON.parse(speechMessages[1].content);
  const actionUser = JSON.parse(actionMessages[1].content);
  expect(speechUser.roleStrategies.own).toEqual({ roleId: 'imp', text: '小恶魔打法' });
  expect(speechUser.myPastStatements).toHaveLength(1);
  expect(speechUser.persona).toHaveProperty('temperament');
  expect(speechUser).not.toHaveProperty('roleAction');
  expect(actionUser.roleAction).toEqual({ roleId: 'imp', text: '小恶魔行动卡' });
  const gift = buildPlayerMessages(content, fixed, input, { kind: 'choosePlayers', candidates: [1, 2], min: 0, max: 2,
    allowedCounts: [0, 2], grantedByOther: true });
  expect(gift[0]).toEqual(actionMessages[0]);
  expect(JSON.parse(gift[1].content)).not.toHaveProperty('roleAction');
  expect(gift[0].content).toContain(content.prompts.action.commonRules);
  expect(gift[1].content).not.toContain('小恶魔行动卡');
  expect(actionUser.task.candidateHints).toEqual([{ seat: 1, alive: true, isSelf: true }, { seat: 2, alive: true }]);
  expect(actionUser).not.toHaveProperty('persona');
  expect(actionUser).not.toHaveProperty('myPastStatements');
  expect(actionUser).not.toHaveProperty('roleStrategies');
});

it('marks only ability targets declared by the host despite seat numbers in option text', async () => {
  const content = await playerContent();
  const fixed = buildFixedPrompt(content, { ...seat, bluffRoleId: 'imp' });
  const task = { kind: 'ability', options: [
    { id: 'seat-1', description: '关于一号' },
    { id: 'declared', description: '选定目标', targetSeats: [2] },
  ] } as const;
  const messages = buildPlayerMessages(content, fixed, withBluff('imp'), task);
  const user = JSON.parse(messages[1].content);
  expect(user.task.candidateHints).toEqual([{ seat: 2, alive: true }]);
  expect(user).not.toHaveProperty('roleAction');
  expect(messages[1].content).not.toContain('小恶魔行动卡');
});

function withBluff(roleId: string | null): PlayerContext {
  return { ...context, strategy: { ...context.strategy, bluff: roleId === null ? null : {
    roleId, why: 'cover', stage: 'planned', exit: { when: '身份被质疑时', line: '重新说明情况。' },
  } } };
}

it('groups only the perceived and current bluff strategies in the speech user message', async () => {
  const source = await playerContent();
  const content: PlayerContent = { ...source, strategies: { ...source.strategies,
    cards: { ...source.strategies.cards, empath: '共情者打法', chef: '厨师打法' } } };
  const inputSeat = { ...seat, scriptRoleIds: [...seat.scriptRoleIds, 'empath'] };
  const base = buildFixedPrompt(content, inputSeat);
  for (const roleId of ['imp', 'empath', 'soldier', null]) {
    const input = withBluff(roleId);
    const fixed = buildFixedPrompt(content, { ...inputSeat, bluffRoleId: roleId });
    const messages = buildPlayerMessages(content, fixed, input, speech);
    const system = publicScript(messages[0].content);
    const user = JSON.parse(messages[1].content);
    expect(messages[0].content).toBe(base.system);
    expect(messages[0].content).not.toMatch(/本席士兵打法|小恶魔打法|共情者打法/);
    expect(Object.keys(system)).toEqual(['scriptRolesIndex', 'standardSetup']);
    expect(user.roleStrategies.own).toEqual({ roleId: 'soldier', text: '本席士兵打法' });
    expect(user.strategy).toEqual(input.strategy);
    if (roleId !== null && roleId !== 'soldier') {
      expect(user.roleStrategies.bluff).toEqual({ roleId, text: content.strategies.cards[roleId] });
      expect(fixed.key).not.toBe(base.key);
    } else {
      expect(user.roleStrategies.bluff).toBeNull();
      expect(fixed.key).toBe(base.key);
    }
    expect(messages.map(message => message.content).join('\n')).not.toContain('厨师打法');
    if (roleId !== 'imp') expect(messages[1].content).not.toContain('小恶魔打法');
    if (roleId !== 'empath') expect(messages[1].content).not.toContain('共情者打法');
  }
});

it('rejects a bluff outside the public script or without its own strategy card', async () => {
  const source = await playerContent();
  const content: PlayerContent = { ...source, strategies: { ...source.strategies, cards: { ...source.strategies.cards, chef: '厨师打法' } } };
  const inputSeat = { ...seat, scriptRoleIds: [...seat.scriptRoleIds, 'custom-role'] };
  expect(() => buildFixedPrompt(content, { ...inputSeat, bluffRoleId: 'chef' })).toThrow(/bluff.*chef/);
  expect(() => buildFixedPrompt(content, { ...inputSeat, bluffRoleId: 'custom-role' })).toThrow(/role-strategies\/custom-role\.md/);
});

it('ignores format repair options for speech and preserves the current bluff reference', async () => {
  const content = await playerContent();
  const fixed = buildFixedPrompt(content, { ...seat, bluffRoleId: 'imp' });
  const input = withBluff('imp');
  const initial = buildPlayerMessages(content, fixed, input, speech);
  const repaired = buildPlayerMessages(content, fixed, input, speech, { repair: true });
  const initialUser = JSON.parse(initial[1].content);
  const repairedUser = JSON.parse(repaired[1].content);
  expect(initialUser.roleStrategies.bluff).toEqual({ roleId: 'imp', text: '小恶魔打法' });
  expect(repairedUser.roleStrategies).toEqual(initialUser.roleStrategies);
  expect(repaired).toEqual(initial);
});

it('normalizes a repair diagnostic to one line and truncates it to 160 Unicode code points', async () => {
  const content = await playerContent();
  const fixed = buildFixedPrompt(content, seat);
  const repairReason = `\t 缺少\r\n  字段\u0085${'😀'.repeat(160)}  `;
  const messages = buildPlayerMessages(content, fixed, context, vote, { repair: true, repairReason });
  expect(JSON.parse(messages[1].content).repair)
    .toBe(`${content.prompts.shared.repair}\n校验错误：缺少 字段 ${'😀'.repeat(154)}`);
});

it('adds repair diagnostics only on retries and ignores an empty reason', async () => {
  const content = await playerContent();
  const fixed = buildFixedPrompt(content, seat);
  const initial = buildPlayerMessages(content, fixed, context, vote, { repairReason: '不发送' });
  expect(JSON.parse(initial[1].content)).not.toHaveProperty('repair');
  const retry = buildPlayerMessages(content, fixed, context, vote, { repair: true, repairReason: ' \t\n ' });
  expect(JSON.parse(retry[1].content).repair).toBe(content.prompts.shared.repair);
});

it('renders unified system sections with public script, standardSetup and merged output workflow', async () => {
  const content = await playerContent();
  const fixed = buildFixedPrompt(content, seat);
  expect(fixed.system.match(/^## .+$/gm)).toEqual([
    '## 规则与认知边界', '## 行动通则', '## 本局公开剧本', '## 输出规范与工作流',
  ]);
  expect(fixed.system).toContain(`## 规则与认知边界\n\n${content.prompts.shared.common}`);
  expect(fixed.system).not.toContain(content.prompts.speech.guide);
  expect(fixed.system).toContain(content.prompts.action.commonRules);
  expect(publicScript(fixed.system)).toEqual({ scriptRolesIndex: ['soldier:士兵(镇民) 公开士兵能力', 'imp:小恶魔 公开小恶魔能力'], standardSetup: null });
  const outline = fixed.system.split('## 输出规范与工作流\n\n')[1]!;
  for (const field of ['update', 'answer', 'board', 'scriptRolesIndex', 'allowMemory', 'priorBluffRole',
    'thesis', 'reads', 'stance', 'disclose', 'whisperIntent', 'bluff', 'exit', 'say', '300']) expect(outline).toContain(field);
  expect(outline).not.toContain('intensity');
  expect(outline).toContain(content.prompts.shared.output);
  expect(buildFixedPrompt(content, { ...seat, scriptRoles: structuredClone(scriptRoles) }).key).toBe(fixed.key);
});

it('renders exactly the fixed system and the ordered user blocks with a per-task instruction and contract', async () => {
  const content = await playerContent();
  const fixed = buildFixedPrompt(content, seat);
  expect(fixed.scriptRoleIds).toEqual(['soldier', 'imp']);
  expect(Object.isFrozen(fixed.scriptRoleIds)).toBe(true);
  const messages = buildPlayerMessages(content, fixed, context, speech);
  const voteMessages = buildPlayerMessages(content, fixed, context, vote);
  expect(messages.map(message => message.role)).toEqual(['system', 'user']);
  expect(messages[0]).toEqual(voteMessages[0]);
  expect(messages[0].content).not.toContain(content.prompts.shared.alignments.good);
  expect(messages[0].content).toContain('公开小恶魔能力');
  expect(messages[0].content).not.toContain('小恶魔打法');
  expect(messages[0].content).not.toContain(content.prompts.speech.guide);
  expect(messages[0].content).toContain(content.prompts.action.commonRules);
  expect(messages[0].content).toContain(content.prompts.shared.output);
  const user = JSON.parse(messages[1].content);
  const voteUser = JSON.parse(voteMessages[1].content);
  expect(Object.keys(user)).toEqual([
    'publicLedger', 'publicChat',
    'day', 'phase', 'dayStage', 'board', 'self', 'alignmentGuide', 'dayCourt',
    'information', 'roleStrategies', 'actions', 'privateChat', 'myPastStatements',
    'memory', 'strategy', 'persona', 'taskGuide', 'styleCue', 'avoidOpeningPrefixes', 'task', 'contract',
  ]);
  expect(Object.keys(voteUser)).toEqual([
    'publicLedger',
    'day', 'phase', 'dayStage', 'board', 'self', 'alignmentGuide', 'dayCourt',
    'information', 'actions', 'privateChat', 'myPastStatements',
    'memory', 'strategy', 'taskGuide', 'task', 'contract',
  ]);
  expect(user.alignmentGuide).toBe(content.prompts.shared.alignments.good);
  expect(user).not.toHaveProperty('mood');
  expect(voteUser).not.toHaveProperty('mood');
  expect(expandHistory(user.publicChat)).toEqual(withoutRecordIds(context.publicChat));
  expect(user.privateChat).toEqual([]);
  expect(user.myPastStatements).toEqual([]);
  expect(user.roleStrategies.own.text).toBe('本席士兵打法');
  expect(voteUser).not.toHaveProperty('roleAction');
  const { id: _cardId, name: _cardName, nickname: _cardNickname, ...cardProjection } = personaCard;
  expect(user.persona).toEqual(cardProjection);
  expect(voteUser).not.toHaveProperty('persona');
  expect(user.task).toEqual(speech);
  expect(voteUser.task).toEqual(vote);
  expect(voteUser.taskGuide).toContain(content.prompts.action.tasks.vote);
  expect(voteUser.taskGuide).toContain('恶魔世界线');
  expect(fixed.version).toBe('ticktale-ai-player');
  expect(user.contract).toMatchObject({ allowMemory: true, priorBluffRole: null, answer: { oneOf: [{ say: ['1..2 条短句'] }, { silent: true }] } });
  expect(voteUser.contract).toMatchObject({ allowMemory: false, priorBluffRole: null, answer: { oneOf: [
    { kind: 'vote', raised: true, useDeadVote: false }, { kind: 'vote', raised: false, useDeadVote: false },
  ] } });
});

it.each([vote, nominate])('gives $kind a compact user contract and shares the speech system message', async task => {
  const content = await playerContent();
  const fixed = buildFixedPrompt(content, seat);
  const input = { ...context, memory: { thesis: '既有推演线索', reads: {} } };
  const messages = buildPlayerMessages(content, fixed, input, task, { repair: true });
  const user = JSON.parse(messages[1].content);
  expect(messages[0]).toEqual(buildPlayerMessages(content, fixed, input, speech)[0]);
  expect(user).not.toHaveProperty('persona');
  expect(user.memory).toEqual(input.memory);
  expect(user.contract.allowMemory).toBe(false);
  expect(messages[0].content).toContain('为 `false` 时严禁输出 `update.memory`');
});

it('lists nomination exclusions from the full table and steers older plans toward current candidates', async () => {
  const content = await playerContent();
  const fixed = buildFixedPrompt(content, seat);
  const input = {
    ...context,
    board: [
      { seat: 1, name: '一号', isSelf: true as const, alive: true, deadVoteUsed: false, nominatedToday: false, wasNominatedToday: false },
      { seat: 3, name: '三号', alive: false, deadVoteUsed: false, nominatedToday: false, wasNominatedToday: false },
      { seat: 4, name: '四号', alive: false, deadVoteUsed: false, nominatedToday: false, wasNominatedToday: false },
      { seat: 2, name: '二号', alive: true, deadVoteUsed: false, nominatedToday: false, wasNominatedToday: false },
    ],
    strategy: { ...context.strategy, note: '继续推 4 号' },
  };
  const user = JSON.parse(buildPlayerMessages(content, fixed, input, { ...nominate, candidates: [3, 1] })[1].content);
  expect(user.task.candidates).toEqual([3, 1]);
  expect.soft(user.task.ineligibleSeats).toEqual([4, 2]);
  expect.soft(user.taskGuide).toMatch(/禁止提名 `task\.ineligibleSeats`.*`strategy\.note`.*`task\.candidates`.*\{"kind":"skip"\}/u);
  expect(user.strategy.note).toBe('继续推 4 号');
});

it('omits nomination exclusions when every seat is eligible and for other tasks', async () => {
  const content = await playerContent();
  const fixed = buildFixedPrompt(content, seat);
  const allSeats = { ...nominate, candidates: [1, 2] };
  for (const task of [allSeats, vote, speech]) {
    const user = JSON.parse(buildPlayerMessages(content, fixed, context, task)[1].content);
    expect(user.task).not.toHaveProperty('ineligibleSeats');
  }
});

it('keeps chat out of the fixed system and changes keys for every fixed input', async () => {
  const content = await playerContent();
  const fixed = buildFixedPrompt(content, seat);
  const changedLog = { ...context, publicChat: [...context.publicChat, { ...context.publicChat[0]!, id: 'log-2' }] };
  expect(buildPlayerMessages(content, fixed, changedLog, speech)[0].content).toBe(fixed.system);
  expect(buildPlayerMessages(content, fixed, changedLog, speech)[1].content).not.toBe(buildPlayerMessages(content, fixed, context, speech)[1].content);
  for (const input of [
    { ...seat, perceivedRole: 'imp' }, { ...seat, perceivedAlignment: 'evil' as const },
    { ...seat, bluffRoleId: 'imp' }, { ...seat, playerCount: 8 },
    { ...seat, scriptRoles: scriptRoles.slice(0, 1) }, { ...seat, scriptRoleIds: [...seat.scriptRoleIds, 'custom-role'] },
    { ...seat, scriptRoles: [{ ...scriptRoles[0]!, category: 'outsider' as const }, scriptRoles[1]!] },
  ]) expect(buildFixedPrompt(content, input).key).not.toBe(fixed.key);
  for (const source of [
    { ...content, rulesSource: { ...content.rulesSource, version: 'wiki-2' } },
    { ...content, rulesSource: { ...content.rulesSource, digest: 'rules-2' } },
    { ...content, prompts: { ...content.prompts, digest: 'prompts-2' } },
    { ...content, strategies: { ...content.strategies, digest: 'cards-2' } },
    { ...content, roleActions: { ...content.roleActions, digest: 'cards-2' } },
    { ...content, personas: { ...content.personas, digest: 'cards-2' } },
  ]) expect(buildFixedPrompt(source, seat).key).not.toBe(fixed.key);
});

it.each([
  [4, null],
  [5, { townsfolk: 3, outsider: 0, minion: 1, demon: 1 }],
  [6, { townsfolk: 3, outsider: 1, minion: 1, demon: 1 }],
  [7, { townsfolk: 5, outsider: 0, minion: 1, demon: 1 }],
  [8, { townsfolk: 5, outsider: 1, minion: 1, demon: 1 }],
  [9, { townsfolk: 5, outsider: 2, minion: 1, demon: 1 }],
  [10, { townsfolk: 7, outsider: 0, minion: 2, demon: 1 }],
  [11, { townsfolk: 7, outsider: 1, minion: 2, demon: 1 }],
  [12, { townsfolk: 7, outsider: 2, minion: 2, demon: 1 }],
  [13, { townsfolk: 9, outsider: 0, minion: 3, demon: 1 }],
  [14, { townsfolk: 9, outsider: 1, minion: 3, demon: 1 }],
  [15, { townsfolk: 9, outsider: 2, minion: 3, demon: 1 }],
  [16, null],
] as const)('uses all %i public seats, including the dead, to derive the standard setup', async (count, expected) => {
  const content = await playerContent();
  const board = Array.from({ length: count }, (_, index) => ({
    seat: index + 1, name: `${index + 1}号`, alive: index < 3,
    deadVoteUsed: false, nominatedToday: false, wasNominatedToday: false,
  }));
  const input = { ...context, board };
  const before = structuredClone(input);
  const messages = buildPlayerMessages(content, buildFixedPrompt(content, { ...seat, playerCount: count }), input, speech);
  const user = JSON.parse(messages[1].content);
  expect(publicScript(messages[0].content).standardSetup).toEqual(expected);
  expect(user).not.toHaveProperty('standardSetup');
  expect(user.board).toEqual(board.map(({ seat, name, alive }) => ({ seat, name, alive })));
  expect(input).toEqual(before);
});

it('groups consecutive chat history without record IDs while preserving delivery order and text', async () => {
  const content = await playerContent();
  const publicChat: PlayerContext['publicChat'] = [
    { id: 'c1', day: 2, phase: 'day', from: 2, text: ' 原话\n' },
    { id: 'c2', day: 2, phase: 'day', from: 2, text: '第二句' },
  ];
  const privateChat: PlayerContext['privateChat'] = [
    { id: 'p1', day: 2, phase: 'day', channel: 'direct', from: 1, to: 2, text: '私聊' },
  ];
  const input = { ...context, publicChat, privateChat };
  const before = structuredClone(input);
  const user = JSON.parse(buildPlayerMessages(content, buildFixedPrompt(content, seat), input, speech)[1].content);
  expect(user.publicChat).toEqual([
    { day: 2, phase: 'day', entries: [{ from: 2, text: ' 原话\n' }, { from: 2, text: '第二句' }] },
  ]);
  expect(user.privateChat).toEqual([{ day: 2, phase: 'day', entries: [{ channel: 'direct', from: 1, to: 2, text: '私聊' }] }]);
  expect(user.myPastStatements).toEqual([
    { day: 2, phase: 'day', channel: 'direct', to: 2, text: '私聊' },
  ]);
  expect(user.information).toEqual([{ day: 1, phase: 'night', entries: [{ text: '正式送达的信息' }] }]);
  expect(user.actions).toEqual([{ day: 1, phase: 'night', entries: [{ actor: 'me', text: '实际已接受的操作' }] }]);
  expect(input).toEqual(before);
  const empty = JSON.parse(buildPlayerMessages(content, buildFixedPrompt(content, seat), { ...context, publicChat: [], privateChat: [] }, speech)[1].content);
  expect(empty.publicChat).toEqual([]);
  expect(empty.privateChat).toEqual([]);
  const repeated = Array.from({ length: 50 }, (_, index) => ({
    id: `chat-${index}`, day: 2, phase: 'day' as const, from: 2, text: '一条完整原话',
  }));
  const compact = JSON.parse(buildPlayerMessages(content, buildFixedPrompt(content, seat), { ...context, publicChat: repeated }, speech)[1].content).publicChat;
  expect(expandHistory(compact)).toEqual(withoutRecordIds(repeated));
  expect(JSON.stringify(compact).length).toBeLessThan(JSON.stringify(repeated).length * 0.8);
});

it('includes every authorized script ID in the state contract when a public ability card is unavailable', async () => {
  const content = await playerContent();
  const fixed = buildFixedPrompt(content, { ...seat, scriptRoleIds: [...seat.scriptRoleIds, 'custom-role'] });
  const messages = buildPlayerMessages(content, fixed, context, speech);
  const systemData = publicScript(fixed.system);
  expect(systemData.scriptRolesIndex).toEqual(['soldier:士兵(镇民) 公开士兵能力', 'imp:小恶魔 公开小恶魔能力', 'custom-role:未知']);
  const { contract } = JSON.parse(messages[1].content);
  expect(fixed.system.split('## 输出规范与工作流')[1]).toContain('角色 ID 取自 scriptRolesIndex');
  expect(contract).not.toHaveProperty('$defs');
  expect(() => buildFixedPrompt(content, { ...seat, scriptRoleIds: ['soldier'] })).toThrow(/outside the script.*imp/);
});

it('extracts myPastStatements mechanically across channels and shares publicLedger across task families', async () => {
  const content = await playerContent();
  const fixed = buildFixedPrompt(content, seat);
  const publicChat: PlayerContext['publicChat'] = [
    { id: 'c1', day: 1, phase: 'day', from: 2, text: '别人发言' },
    { id: 'c2', day: 1, phase: 'day', from: 1, text: '我公聊说我是士兵。' },
  ];
  const privateChat: PlayerContext['privateChat'] = [
    { id: 'c3', day: 1, phase: 'day', channel: 'direct', from: 1, to: { kind: 'storyteller', id: 'secret-host', name: '说书人' }, text: '私聊说书人' },
    { id: 'c4', day: 2, phase: 'night', channel: 'evil', from: 1, text: '邪恶阵营密聊' },
  ];
  const turn1 = buildPlayerMessages(content, fixed, { ...context, publicChat, privateChat }, speech)[1].content;
  const turn2 = buildPlayerMessages(content, fixed, {
    ...context, publicChat, privateChat,
    memory: { thesis: '更新后的推理', reads: {} },
    strategy: { ...context.strategy, stance: 'push', push: { target: 2, day: 1 } },
  }, vote)[1].content;
  expect(JSON.parse(turn1).myPastStatements).toEqual([
    { day: 1, phase: 'day', channel: 'public', text: '我公聊说我是士兵。' },
    { day: 1, phase: 'day', channel: 'direct', to: { kind: 'storyteller', name: '说书人' }, text: '私聊说书人' },
    { day: 2, phase: 'night', channel: 'evil', text: '邪恶阵营密聊' },
  ]);
  expect(JSON.parse(turn2).myPastStatements).toEqual(JSON.parse(turn1).myPastStatements);
  expect(JSON.parse(turn2).publicLedger).toEqual(JSON.parse(turn1).publicLedger);
});

it('prunes publicChat older than yesterday on day 3 while keeping publicLedger intact', async () => {
  const content = await playerContent();
  const fixed = buildFixedPrompt(content, seat);
  const publicChat: PlayerContext['publicChat'] = [
    { id: 'c1', day: 1, phase: 'day', from: 2, text: '第一天公聊闲扯' },
    { id: 'c2', day: 1, phase: 'day', from: 1, text: '我第一天发过言' },
    { id: 'c3', day: 2, phase: 'day', from: 2, text: '第二天公聊推理' },
    { id: 'c4', day: 2, phase: 'day', from: 1, text: '我第二天推4号' },
    { id: 'c5', day: 3, phase: 'day', from: 2, text: '第三天公聊总结' },
  ];
  const day3User = JSON.parse(buildPlayerMessages(content, fixed, {
    ...context,
    day: 3,
    publicLedger: { days: [{ day: 1, nightDeaths: [], executed: { seat: 3, died: true, via: 'vote' } }] },
    publicChat,
  }, speech)[1].content);
  const flatPublic = expandHistory(day3User.publicChat) as Array<{ text?: string }>;
  expect(flatPublic.map(entry => entry.text)).toEqual([
    '第二天公聊推理',
    '我第二天推4号',
    '第三天公聊总结',
  ]);
  expect(day3User.publicLedger.days[0].executed).toEqual({ seat: 3, died: true, via: 'vote' });
  expect(day3User.myPastStatements).toEqual([
    { day: 2, phase: 'day', channel: 'public', text: '我第二天推4号' },
  ]);
});

it('shares publicLedger prefix across speech, nominate and vote families', async () => {
  const content = await playerContent();
  const fixed = buildFixedPrompt(content, seat);
  const messages = [speech, nominate, vote].map(task => buildPlayerMessages(content, fixed, context, task));
  expect(messages.every(pair => pair[0].content === fixed.system)).toBe(true);
  const speechAndNominate = [messages[0]!, messages[1]!].map(pair => pair[1].content.split(',"day":')[0]);
  expect(new Set(speechAndNominate).size).toBe(1);
  expect(speechAndNominate[0]).toContain('"publicLedger":');
  expect(speechAndNominate[0]).toContain('"publicChat":');
});

it('uses the neutral prefix only for formally unknown recognition and diagnoses missing known role cards', async () => {
  const content = await playerContent();
  const fixed = buildFixedPrompt(content, { ...seat, perceivedRole: null, perceivedAlignment: null });
  const messages = buildPlayerMessages(content, fixed, { ...context, self: { ...context.self, role: null, alignment: null } }, speech);
  expect(fixed.system).not.toContain('未知打法');
  expect(JSON.parse(messages[1].content).roleStrategies.own).toEqual({ roleId: null, text: '未知打法' });
  expect(JSON.parse(messages[1].content).alignmentGuide).toBe(content.prompts.shared.alignments.unknown);
  expect(fixed.system).not.toContain(content.prompts.shared.alignments.good);
  expect(() => buildFixedPrompt(content, { ...seat, perceivedRole: 'washerwoman' })).toThrow(/role-strategies\/washerwoman\.md/);
  expect(() => buildFixedPrompt(content, { ...seat, perceivedRole: 'unknown' })).toThrow(/unknown/);
});

it('keeps an eight-seat public turn with an existing bluff below the previous payload size', async () => {
  const content = await playerContent();
  const scriptRoleIds = ['washerwoman', 'librarian', 'investigator', 'chef', 'empath', 'fortuneteller', 'undertaker',
    'monk', 'ravenkeeper', 'virgin', 'slayer', 'soldier', 'mayor', 'butler', 'drunk', 'recluse', 'saint',
    'poisoner', 'spy', 'scarlet-woman', 'baron', 'imp'];
  const fixed = buildFixedPrompt(content, { ...seat, scriptRoleIds, bluffRoleId: 'imp', playerCount: 8 });
  const board = Array.from({ length: 8 }, (_, i) => ({
    seat: i + 1, name: i + 1 + '号', alive: true, deadVoteUsed: false, nominatedToday: false, wasNominatedToday: false,
  }));
  const messages = buildPlayerMessages(content, fixed, { ...withBluff('imp'), board }, speech);
  const total = messages[0].content.length + messages[1].content.length;
  const length = JSON.stringify(JSON.parse(messages[1].content).contract).length;
  expect.soft(length).toBeLessThan(250);
  expect(total).toBeLessThan(14_000);
});

it('shares the same system bytes across all seats, speech channels and action kinds', async () => {
  const content = await playerContent();
  const shared = Buffer.from(buildFixedPrompt(content, { ...seat, playerCount: 8 }).system);
  const tasks: PlayerTask[] = [
    speech, { kind: 'speech', channel: 'direct', trigger: 'reply', to: 1 },
    { kind: 'speech', channel: 'direct', trigger: 'reply', to: { kind: 'spectator', id: 'human', name: '观众' } },
    { kind: 'speech', channel: 'evil', trigger: 'reply' }, nominate, vote,
    { kind: 'choosePlayers', candidates: [1, 2], min: 1, max: 1 }, { kind: 'chooseRole', candidates: ['soldier'] },
    { kind: 'chooseAlignment', candidates: ['evil'] }, { kind: 'ability', options: [] }, { kind: 'confirm' },
  ];
  const board = Array.from({ length: 8 }, (_, i) => ({
    seat: i + 1, name: i + 1 + '号', alive: true, deadVoteUsed: false, nominatedToday: false, wasNominatedToday: false,
  }));
  for (const { seat: number } of board) {
    const role = number > 6 ? 'imp' : 'soldier';
    const alignment = number > 6 ? 'evil' : 'good';
    const fixed = buildFixedPrompt(content, { ...seat, perceivedRole: role, perceivedAlignment: alignment, playerCount: 8 });
    const input: PlayerContext = { ...context, board, self: { ...context.self, seat: number, role, alignment } };
    for (const task of tasks) {
      const [system] = buildPlayerMessages(content, fixed, input, task);
      expect(Buffer.from(system.content).equals(shared)).toBe(true);
    }
  }
});

it('adds concise thinking guidance only for speech tasks on day 3 and later', async () => {
  const content = await playerContent();
  const fixed = buildFixedPrompt(content, { ...seat, playerCount: 8 });
  const day2Speech = JSON.parse(buildPlayerMessages(content, fixed, { ...context, day: 2 }, speech)[1].content);
  const day3Speech = JSON.parse(buildPlayerMessages(content, fixed, { ...context, day: 3 }, speech)[1].content);
  const day3Vote = JSON.parse(buildPlayerMessages(content, fixed, { ...context, day: 3 }, vote)[1].content);
  expect(day2Speech.task.thinkingBudgetHint).toBeUndefined();
  expect(day3Speech.task.thinkingBudgetHint).toContain('第 3 天及以后');
  expect(day3Vote.task.thinkingBudgetHint).toBeUndefined();
});
