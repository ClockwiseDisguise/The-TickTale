import { it, expect } from 'vitest';
import { createLlmPlayer, type PlayerRoleMechanic } from '../src/index.js';
import { credentials, context, model } from './player-fixtures.js';

const rules: Record<string, PlayerRoleMechanic> = {
  调查员: 'first-night-pair-minion', 洗衣妇: 'first-night-pair-townsfolk', 图书管理员: 'first-night-pair-outsider',
  厨师: 'first-night-count', 祖母: 'first-night-single-role', 共情者: 'living-neighbor-count',
  占卜师: 'two-player-demon', 送葬者: 'executed-role', 守鸦人: 'night-death-role', 圣徒: 'execution-loss',
};
async function speak(role: string, body: string, followUps?: string[], delivered = false) {
  const answer = { kind: 'public', body, ...(followUps && { followUps }) };
  const fake = model(answer, { kind: 'silent' });
  const scriptRoles: { id: string; name: string; ability: string; mechanics?: PlayerRoleMechanic }[] = Object.entries(rules).map(([name, mechanics]) => ({ id: 'alias-' + name, name, mechanics, ability: '镇民。角色的完整公开能力。' }));
  scriptRoles.push({ id: 'spy', name: '间谍', ability: '爪牙。每晚查看魔典。' });
  const input = { ...context(), scriptRoles, self: { role: 'alias-圣徒', alignment: 'good' as const },
    chat: delivered ? [{ gameId: 'game-one', seq: 1, day: 1, phase: 'day' as const, senderId: 'p2', body: '我是' + role + '。' }] : [] };
  const result = await createLlmPlayer({ loadCredentials: credentials, fetch: fake.fetch }).speak(input,
    { kind: 'public', id: 's', reason: '谈谈' + role });
  return { intent: result.intent, calls: fake.calls.length };
}

it.each([
  ['调查员', '我每晚主动选一人查善恶。'], ['调查员', '我每晚自己选两个人查身份。'],
  ['调查员', '我的信息是3号是间谍。'], ['调查员', '昨晚我主动验了4号，是坏人。'], ['调查员', '昨晚主动选4号验人。'],
  ['洗衣妇', '我每晚都能得到新的角色信息。'], ['厨师', '我每晚都能得到新的数字。'],
  ['祖母', '我昨晚自己选了4号验身份。'], ['图书管理员', '我首夜得知3号、4号和5号三人中有一人是圣徒。'],
  ['调查员', '我昨晚主动选择了4号。'], ['共情者', '我昨晚主动选了2号和4号，得到1。'],
  ['共情者', '我主动验了4号。'], ['共情者', '我昨晚查到4号是圣徒。'],
  ['占卜师', '我昨晚查到4号是圣徒。'], ['占卜师', '我用技能验出4号是好人。'],
  ['占卜师', '我昨晚选了2号、3号和4号三人验恶魔。'],
  ['送葬者', '我昨晚主动选择4号查验。'], ['守鸦人', '我每晚都能查到一人的角色。'],
  ['圣徒', '我只要夜里被杀，善良阵营就输。'], ['圣徒', '只要我死，好人就输了。'],
  ['洗衣妇', '我首夜得知2号和3号中有一个是爪牙。'], ['调查员', '我首夜得知2号和3号中有一个是共情者。'],
  ['守鸦人', '我每晚都能选择一个玩家并得知其身份。'],
  ['送葬者', '我昨晚查到了被恶魔杀死的4号的身份。'],
  ['占卜师', '我用技能得知玩家4是邪恶阵营。'], ['共情者', '我的技能告诉我4号是圣徒。'],
  ['占卜师', '昨晚我只选了4号一个人查验。'], ['共情者', '我昨晚得知两名存活邻座有3个邪恶。'],
])('repairs an affirmative %s ability contradiction across bubbles: %s', async (role, report) => {
  expect(await speak(role, '我是「' + role + '」。', [report])).toEqual({ intent: { kind: 'silent' }, calls: 2 });
});

it.each([
  '昨晚我主动验了4号，我猜3号也有问题。',
  '我昨晚没私聊但主动验了4号。', '我昨晚没私聊，但主动验了4号。',
  '我收回对3号的指控，但我昨晚主动验了4号。',
  '昨晚我主动验了4号，我收回对3号的指控。',
])('checks an independent affirmative report despite a nearby qualifier: %s', async report => {
  expect(await speak('调查员', report, undefined, true)).toEqual({ intent: { kind: 'silent' }, calls: 2 });
});

it.each([
  ['对吗？', 1], ['对不对？', 1], ['你们私聊了吗？', 2], ['你们的消息对吗？', 2],
] as const)('distinguishes a confirmation tag from a separate question: %s', async (question, calls) => {
  const body = '我昨晚主动验了4号，' + question;
  const expected = calls === 1 ? { kind: 'public', body } : { kind: 'silent' };
  expect(await speak('调查员', body, undefined, true)).toEqual({ intent: expected, calls });
});

it('checks against the delivered cover even when a later standalone report omits a role', async () => {
  expect(await speak('调查员', '昨晚我主动验了4号，是坏人。', undefined, true)).toEqual({ intent: { kind: 'silent' }, calls: 2 });
});

it.each([
  ['调查员', '我每晚可以自己决定要跟谁私聊。'], ['调查员', '我不能每晚主动选一人查善恶。'],
  ['调查员', '我的信息是3、5里有投毒者。'], ['调查员', '首夜我得知2号和4号中有一人是间谍。'], ['调查员', '3号说：“昨晚我主动验了4号，是坏人。”'],
  ['调查员', '3号说，昨晚我主动验了4号，是坏人。'], ['调查员', '调查员不能主动验人。'],
  ['调查员', '我先前说主动验人是口误。'], ['调查员', '昨晚我主动验了4号，那句是我的口误。'],
  ['调查员', '我昨晚没有主动验4号，但3号主动验了4号。'], ['调查员', '我不是说昨晚我主动验了4号。'],
  ['调查员', '听说，昨晚我主动验了4号。3号说：“我在听。”'], ['调查员', '我主动找4号私聊核对。'],
  ['调查员', '你觉得我昨晚主动选了4号验人吗？'], ['共情者', '我猜4号是圣徒。'],
  ['占卜师', '我昨晚查了2号和4号，里面有恶魔。'], ['守鸦人', '我夜里死了，查到4号是圣徒。'],
  ['圣徒', '如果我被处决，好人就会输。'], ['圣徒', '如果我夜死，好人不会输。'], ['圣徒', '我不是说只要我死，好人就输。'],
  ['圣徒', '他担心我死，好人就输。'], ['占卜师', '我查到4号是好人？只是你们的猜测吧。'],
  ['调查员', '我主动验了4号？那是别人编的。'], ['调查员', '我没有用技能主动验了4号。'],
  ['共情者', '4号说，昨晚我主动验了4号。'],
  ['占卜师', '我昨晚选了2号和3号查恶魔，所以我觉得4号是好人。'],
])('keeps legal, conversational or attributed %s speech in one request: %s', async (role, report) => {
  expect((await speak(role, report, undefined, true)).calls).toBe(1);
});
