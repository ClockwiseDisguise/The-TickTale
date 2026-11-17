import type { ChatFetch, ChatHttpResponse, PlayerContext, PromptMessage } from '../src/index.js';

export function context(playerId = 'p2'): PlayerContext {
  return {
    gameId: 'game-one', playerId, seat: Number(playerId.slice(1)), day: 1, phase: 'day', stage: 'chat',
    self: { role: 'empath', alignment: 'good' },
    players: [1, 2, 3, 4, 5].map(seat => ({ id: `p${seat}`, seat, name: `玩家${seat}`, alive: true })),
    scriptRoles: [{ id: 'empath', name: '共情者', ability: '每夜得知相邻存活玩家中邪恶玩家的数量。' }],
    information: [{ id: 'night-1', playerId, day: 1, phase: 'night', text: '首夜得知数字 1' }],
    publicFacts: [{ id: 'dawn-1', day: 1, phase: 'day', text: '首夜无人死亡' }],
    actions: [], chat: [],
  };
}

export function completion(answer: unknown): ChatHttpResponse {
  return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify({ answer }) } }] }) };
}

export function model(...answers: readonly unknown[]) {
  const calls: { model: string; messages: readonly PromptMessage[] }[] = [];
  const fetch: ChatFetch = async (_url, init) => {
    calls.push(JSON.parse(init.body));
    const answer = answers[Math.min(calls.length - 1, answers.length - 1)];
    if (answer instanceof Error) throw answer;
    return completion(answer);
  };
  return { fetch, calls };
}

export const credentials = async () => [{ baseUrl: 'https://model.example/chat/completions', apiKey: 'secret-key', model: 'test-model' }];
