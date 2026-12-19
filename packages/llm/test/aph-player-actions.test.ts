import { describe, expect, it } from 'vitest';
import { parseDecisionAnswer } from '../src/player/decision.js';
import { snapshotPlayerTask } from '../src/player/context.js';
import { buildDynamicTurnContract, buildTurnContract, parseTurnOutput } from '../src/player/contract.js';
import { decodePlayerResponse, recoverTurnOutput } from '../src/player/recovery.js';
import { loadPlayerPromptText } from '../src/player/content.js';
import { createLlmPlayer } from '../src/player/provider.js';
import type { PlayerActionTask, PlayerContext } from '../src/player/types.js';
import type { PlayerContent } from '../src/player/prompts.js';
import { context, credentials, model, personaCard, scriptRoleIds, scriptRoles } from './player-fixtures.js';

const task = { kind: 'teamGuess', candidates: [1, 2, 3, 4, 5], allowSkip: true } as const satisfies PlayerActionTask;
const answer = { kind: 'teamGuess', guesses: [{ target: 3, team: 'minion' }, { target: 4, team: 'demon' }] } as const;
const scope = { seats: [1, 2, 3, 4, 5], roleIds: scriptRoleIds };

describe('Alsaahir 通用类型猜测任务', () => {
  it('接受完整数组和跳过，只复制公开候选且隔离宿主私有附加字段', () => {
    const candidates = [1, 2, 3, 4, 5];
    const snapshot = snapshotPlayerTask({ ...task, candidates, hiddenRoster: [{ target: 1, team: 'demon' }] } as PlayerActionTask);
    candidates.pop();
    expect(snapshot).toEqual(task);
    expect(parseDecisionAnswer(answer, task)).toEqual(answer);
    expect(parseDecisionAnswer({ kind: 'skip' }, task)).toEqual({ kind: 'skip' });
    const mutable = { kind: 'teamGuess', guesses: [{ target: 5, team: 'demon' }] };
    const parsed = parseDecisionAnswer(mutable, task);
    mutable.guesses[0]!.target = 99;
    expect(parsed).toEqual({ kind: 'teamGuess', guesses: [{ target: 5, team: 'demon' }] });
  });

  it.each([
    { guesses: [] }, { guesses: null },
    { guesses: [{ target: 3, team: 'minion' }, { target: 3, team: 'demon' }] },
    { guesses: [{ target: 99, team: 'demon' }] }, { guesses: [{ target: '3', team: 'minion' }] },
    { guesses: [{ target: 2.5, team: 'minion' }] }, { guesses: [{ target: 3, team: 'evil' }] },
    { guesses: [{ target: 3, team: 'townsfolk' }] }, { guesses: [{ target: 3, team: 'demon', role: 'imp' }] },
    { guesses: [{ target: 1, team: 'demon' }, { target: 2, team: 'minion' }, { target: 3, team: 'minion' },
      { target: 4, team: 'minion' }, { target: 5, team: 'minion' }, { target: 1, team: 'demon' }] },
  ])('严格解析和恢复都拒绝非法猜测 $guesses', ({ guesses }) => {
    const invalid = { kind: 'teamGuess', guesses };
    expect(() => parseDecisionAnswer(invalid, task)).toThrow();
    expect(() => recoverTurnOutput({ answer: invalid }, task, context(), scope)).toThrow();
  });

  it('候选任务必须有互异合法座位且必须允许跳过', () => {
    for (const candidates of [[1, 1], [0, 2], [1.5, 2]]) {
      expect(() => snapshotPlayerTask({ ...task, candidates })).toThrow();
    }
    expect(() => snapshotPlayerTask({ ...task, allowSkip: false } as unknown as PlayerActionTask)).toThrow();
  });

  it('JSON 和动态契约直接描述数组，不枚举完整阵容组合', () => {
    const json = buildTurnContract(task, context(), scope);
    expect(json.properties.answer).toMatchObject({ oneOf: [
      { properties: { kind: { const: 'teamGuess' }, guesses: { type: 'array', minItems: 1, maxItems: 5,
        items: { properties: { target: { enum: [1, 2, 3, 4, 5] }, team: { enum: ['minion', 'demon'] } }, required: ['target', 'team'], additionalProperties: false } } } },
      { properties: { kind: { const: 'skip' } } },
    ] });
    const dynamic = buildDynamicTurnContract(task, context());
    expect(dynamic.answer.oneOf).toEqual([
      { kind: 'teamGuess', guesses: '1..5 个 {target: task.candidates 中的互异座位号, team: minion|demon}，一次提交完整名单' },
      { kind: 'skip' },
    ]);
    const large = { ...task, candidates: Array.from({ length: 100 }, (_, index) => index + 1) };
    expect(JSON.stringify(buildTurnContract(large, context(), { ...scope, seats: large.candidates })).length).toBeLessThan(30000);
  });

  it('保持恢复后的完整猜测，不补全隐藏身份且拒绝行动更新笔记', () => {
    const decoded = decodePlayerResponse('```json\n{"answer":{"kind":"teamGuess","guesses":[{"target":4,"team":"demon"}]}}\n```');
    expect(recoverTurnOutput(decoded.value, task, context(), scope).output).toEqual({ update: {}, answer: {
      kind: 'teamGuess', guesses: [{ target: 4, team: 'demon' }],
    } });
    expect(() => parseTurnOutput({ update: { memory: { notebook: '秘密名单' } }, answer }, task, context(), scope)).toThrow(/memory/);
  });

  it('provider 向非 Alsaahir 玩家提供公开候选、完整含死者规则和可伪装指引', async () => {
    const prompts = await loadPlayerPromptText();
    const rulesSource = { version: 'rules-v1', digest: 'rules-digest' };
    const content: PlayerContent = { prompts, rulesSource,
      strategies: { version: 'cards', digest: 'cards', rulesSource, cards: { empath: '共情者', unknown: '未知' } },
      roleActions: { version: 'cards', digest: 'cards', rulesSource, cards: { empath: '共情者行动' } },
      personas: { version: 'cards', digest: 'cards', rulesSource, cards: { 'pink-elf': personaCard } },
    };
    const fake = model({ update: {}, answer });
    const provider = createLlmPlayer({ content, scriptRoleIds, scriptRoles, loadCredentials: credentials, fetch: fake.fetch });
    const current: PlayerContext = { ...context(), self: { ...context().self,
      table: context().self.table.map(player => ({ ...player, alive: player.seat !== 4 })) } };
    const result = await provider.decide(current, task, { gameId: 'g', playerId: 'p', requestId: 'r', requestTask: 'ability' });
    expect(result.answer).toEqual(answer);
    const payload = JSON.parse(fake.calls[0]!.messages[1]!.content);
    expect(payload.task).toMatchObject(task);
    expect(payload.task).not.toHaveProperty('options');
    expect(payload).not.toHaveProperty('roleAction');
    expect(payload.taskGuide).toMatch(/死者/);
    expect(payload.taskGuide).toMatch(/当前/);
    expect(payload.taskGuide).toMatch(/阵营/);
    expect(payload.taskGuide).toMatch(/伪装/);
    expect(payload.self.role).toBe('empath');
    expect(payload.self.table.find((player: { seat: number }) => player.seat === 4)).toMatchObject({ alive: false });
    expect(payload).not.toHaveProperty('roster');
    expect(prompts.contentVersion).toBe('player-2026-12-19.1');
  });
});
