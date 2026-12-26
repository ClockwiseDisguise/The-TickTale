import type { ChatFetch, ChatHttpResponse, LlmModelCredential, PromptMessage } from '../src/client/chat-completion.js';
import { createInitialPlayerState } from '../src/player/state.js';
import type { PlayerContext, PlayerPhase, PublicRoleCard } from '../src/player/types.js';

export function expandHistory<T>(groups: readonly { day: number; phase: PlayerPhase; entries: readonly T[] }[]) {
  return groups.flatMap(({ day, phase, entries }) => entries.map(entry => ({ ...entry, day, phase })));
}

export function withoutRecordIds<T extends { readonly id: string }>(records: readonly T[]) {
  return records.map(({ id: _id, ...record }) => record);
}

export const scriptRoles: readonly PublicRoleCard[] = [
  { id: 'empath', name: '共情者', ability: '每夜得知相邻存活玩家中邪恶玩家的数量。' },
  { id: 'imp', name: '小恶魔', ability: '每夜选择一名玩家死亡。' },
];
export const scriptRoleIds = [...scriptRoles.map(role => role.id), 'custom-role'];
export const personaCard = Object.freeze({
  id: 'pink-elf', name: '粉色妖精小姐', nickname: '粉精灵', maxBubbles: 2,
  summary: '爱着「人」本身，连人的矛盾也一起爱。',
  traits: Object.freeze(['好奇', '热情']),
  style: Object.freeze(['轻快，句尾常带「呀」「呢」「～」。']),
  stress: '先回应对方提出的疑点。',
  rewrites: Object.freeze([Object.freeze({ plain: '大家好。', say: Object.freeze(['嗨，我又来啦。']) }),
    Object.freeze({ plain: '就这些。', say: Object.freeze(['今天就到这里～']) })]),
  avoid: Object.freeze(['不为玩笑漏信息。']),
});

export function context(): PlayerContext {
  return {
    day: 1,
    phase: 'day',
    dayStage: 'chat',
    self: {
      seat: 2, name: '玩家2', role: 'empath', roleName: '共情者', alignment: 'good', alive: true, deadVoteAvailable: true,
    },
    board: [1, 2, 3, 4, 5].map(seat => ({
      seat, name: `玩家${seat}`, ...(seat === 2 ? { isSelf: true as const } : {}),
      alive: true, deadVoteUsed: false, nominatedToday: false, wasNominatedToday: false,
    })),
    dayCourt: {
      day: 1, stage: 'chat', aliveCount: 5, voteThreshold: 3, onBlock: null,
      highestVotesToBeat: null, votesNeededToLead: 3, executedToday: null, rounds: [],
    },
    publicLedger: { days: [{ day: 1, nightDeaths: [] }] },
    publicChat: [{ id: 'chat-1', day: 1, phase: 'day', from: 3, text: '  我是小恶魔。\n' }],
    privateChat: [],
    information: [{ id: 'night-1', day: 1, phase: 'night', text: ' 首夜得知数字 1\n另有提示 ' }],
    actions: [{ id: 'action-1', day: 1, phase: 'night', text: ' 选择 3 号 ' }],
    ...createInitialPlayerState([1, 3, 4, 5], { cardId: 'pink-elf' }),
  };
}

export function completion(output: unknown): ChatHttpResponse {
  return {
    ok: true, status: 200, json: async () => ({
      choices: [{ message: { content: JSON.stringify(output) } }],
      usage: { prompt_tokens: 12, completion_tokens: 7 },
    }),
  };
}

export interface ModelBody {
  readonly model: string;
  readonly messages: readonly PromptMessage[];
  readonly max_tokens: number;
  readonly thinking?: { readonly type: string };
  readonly reasoning_effort?: string;
}

export function model(...outputs: readonly unknown[]) {
  const calls: ModelBody[] = [];
  const fetch: ChatFetch = async (_url, init) => {
    calls.push(JSON.parse(init.body));
    const output = outputs[Math.min(calls.length - 1, outputs.length - 1)];
    if (output instanceof Error) throw output;
    return completion(output);
  };
  return { fetch, calls };
}

export const credentials = async (): Promise<readonly LlmModelCredential[]> => [
  { baseUrl: 'https://model.example/chat/completions', apiKey: 'secret-key', model: 'test-model',
    capabilities: { thinking: true, reasoningEfforts: ['low', 'high', 'max'] } },
];
