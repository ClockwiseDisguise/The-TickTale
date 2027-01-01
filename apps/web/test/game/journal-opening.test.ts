import { expect, it } from 'vitest';
import { journalGroups } from '../../src/features/game/journal/journalGroups';
import { summarizeJournal } from '../../src/features/game/journal/journalSummary';
import { personalJournalEntries } from '../../src/features/game/journal/journalRendering';
import { journalEntry } from '../fixtures/journal';

const names = new Map([[7, '玩家 7'], [8, '阿钟'], [1, '小白']]);
const reader = { storyteller: true, seatNames: names };
const notice = '涡流在场，镇民获得的信息均为错误信息。';

it('moves only opening composition adjustments ahead of the start and keeps the original evidence', () => {
  const setup = { actorSeat: 7, actionId: 'adjust' };
  const entries = [
    journalEntry(1, { type: 'game.started' }),
    journalEntry(2, { type: 'setup.applied', role: 'drunk', abilityKey: 'setup', rule: 'disguise', selectedRole: 'chef' }, { actorSeat: 1 }),
    journalEntry(3, { type: 'action.started', role: 'baron', abilityKey: 'setup', mode: 'actual' }, setup),
    journalEntry(4, { type: 'setup.applied', role: 'baron', abilityKey: 'setup', rule: 'outsiderDelta', countDelta: 2 }, setup),
    journalEntry(5, { type: 'action.resolved', role: 'baron', abilityKey: 'setup', outcome: 'effective' }, setup),
    journalEntry(6, { type: 'setup.applied', role: 'baron', abilityKey: 'setup', rule: 'outsiderDelta', countDelta: 2 }, { day: 1, actorSeat: 8 }),
  ];
  const rows = summarizeJournal(entries, reader);
  expect(rows.map(row => row.text)).toEqual([expect.stringContaining('外来者数量增加2名'), '对局开始。',
    expect.stringContaining('认知身份'), expect.stringContaining('外来者数量增加2名')]);
  expect(rows[0]!.entries.map(e => e.seq)).toEqual([3, 4, 5]);
});
const opening = [
  journalEntry(1, { type: 'game.started' }),
  journalEntry(2, { type: 'information.received', recipientSeat: 7, channel: 'setup', actualMessage: { type: 'identity', role: 'organgrinder', alignment: 'evil' } }),
  journalEntry(3, { type: 'information.received', recipientSeat: 8, channel: 'setup', actualMessage: { type: 'identity', role: 'vortox', alignment: 'evil' } }),
];

it('labels every recipient at the time of delivery and never resolves other players for a private log', () => {
  const notice = (seq: number, seat: number) => journalEntry(seq, { type: 'information.received', recipientSeat: seat,
    channel: 'ability', actualMessage: { type: 'roleInPlay', role: 'damsel' } }, { actionId: 'intro', actorSeat: 1 });
  const first = notice(1, 7);
  const history = [first, notice(2, 8), journalEntry(3, { type: 'identity.changed', seat: 7, before: 'vizier', after: 'goblin' }),
    journalEntry(4, { type: 'nomination.made', nominator: 7, nominee: 8 })];
  const seatRoles = new Map([[7, 'goblin'], [8, 'scarletwoman']]);
  const texts = summarizeJournal(history, { ...reader, seatRoles }).map(row => row.text);
  expect(texts[0]).toBe('7号 玩家 7（维齐尔）和8号 阿钟（红唇女郎）得知，落难少女在场。');
  expect(texts.at(-1)).toBe('7号 玩家 7（哥布林）提名了8号 阿钟（红唇女郎）。');
  const privateRows = summarizeJournal([first, history[3]!], { selfSeat: 7, seatNames: names, seatRoles }, history);
  expect(privateRows.map(row => row.text).join('')).not.toMatch(/红唇女郎|维齐尔|哥布林/);
});

function recognition(magician = false) {
  const extra = magician ? [{ seat: 1 }] : [];
  const actions = ['minions', 'demon', 'bluffs'] as const;
  return actions.flatMap((audience, index) => {
    const seq = 4 + index * 3;
    const actorSeat = audience === 'minions' ? 7 : 8;
    const meta = { actorSeat, actionId: audience };
    const ability = { role: 'system-evil-information', abilityKey: audience === 'bluffs' ? 'bluffs' : 'recognition:initial' };
    return [
      journalEntry(seq, { type: 'action.started', ...ability, mode: 'actual', system: true }, meta),
      journalEntry(seq + 1, { type: 'information.received', recipientSeat: actorSeat, channel: 'setup', actualMessage: audience === 'bluffs'
        ? { type: 'demonBluffs', bluffs: ['washerwoman', 'courtier', 'soldier'] }
        : { type: 'teamRecognition', audience, demons: [{ seat: 8 }, ...(audience === 'minions' ? extra : [])],
            minions: [...(audience === 'demon' ? extra : []), { seat: 7 }] } }, meta),
      journalEntry(seq + 2, { type: 'action.resolved', ...ability, outcome: 'effective' }, meta),
    ];
  });
}

it.each([false, true])('tells the opening story once with the roles at the time (settlement %s)', settlement => {
  const team = recognition();
  const history = [...opening, ...team, journalEntry(13, { type: 'identity.changed', seat: 8, before: 'vortox', after: 'imp' })];
  const rows = summarizeJournal(history, { ...reader, settlement, seatRoles: new Map([[8, 'Imp']]) });
  expect(rows[2]?.text).toBe(notice);
  expect(rows.filter(row => row.text === notice)).toHaveLength(1);
  expect(rows[3]?.text).toBe('8号 阿钟（涡流）和7号 玩家 7（街头风琴手）互认，涡流可以伪装成洗衣妇、侍臣、士兵。');
  expect(rows[3]?.entries).toEqual(team);
  expect(rows).toHaveLength(5);
  expect(summarizeJournal(team, reader, history)).toHaveLength(1);
});

it('keeps asymmetric candidate lists in one sentence and hides the other side from players', () => {
  const entries = [...opening, ...recognition(true)];
  const row = summarizeJournal(entries, reader).at(-1)!;
  expect(row.text).toContain('7号 玩家 7（街头风琴手）看到的恶魔候选是8号 阿钟（涡流）和1号 小白');
  expect(row.text).toContain('8号 阿钟（涡流）看到的爪牙候选是1号 小白和7号 玩家 7（街头风琴手）');
  expect(row.text.match(/。/gu)).toHaveLength(1);
  const personal = summarizeJournal(personalJournalEntries(entries, 7), { selfSeat: 7, seatNames: names }, entries);
  expect(personal.map(item => item.text).join('')).not.toMatch(/涡流|伪装|洗衣妇|侍臣|士兵/);
});

it('完整日志在互认和模拟行动中标注提线木偶，个人日志只显示认知身份', () => {
  const action = { actorSeat: 5, actionId: 'noble-info' };
  const entries = [
    journalEntry(1, { type: 'information.received', recipientSeat: 5, channel: 'setup',
      actualMessage: { type: 'identity', role: 'noble', alignment: 'good' } }),
    journalEntry(2, { type: 'information.received', recipientSeat: 4, channel: 'setup',
      actualMessage: { type: 'teamRecognition', audience: 'demon', demons: [{ seat: 4 }], minions: [{ seat: 3 }, { seat: 5 }] } },
      { actorSeat: 4, actionId: 'recognition' }),
    journalEntry(3, { type: 'action.started', role: 'noble', sourceRole: 'marionette', mode: 'simulated', abilityKey: 'information' }, action),
    journalEntry(4, { type: 'information.received', recipientSeat: 5, displayRole: 'noble', channel: 'ability',
      actualMessage: { type: 'noblePlayers', players: [{ seat: 1 }, { seat: 8 }, { seat: 9 }] } }, action),
    journalEntry(5, { type: 'action.resolved', role: 'noble', abilityKey: 'information', outcome: 'ineffective', reason: 'simulated' }, action),
  ];
  const seats = [{ number: 4 }, { number: 5 }];
  const rows = journalGroups(entries, seats, { storyteller: true })[0]!.rows;
  expect(rows.find(row => row.text.includes('爪牙候选'))?.text).toContain('5号（提线木偶）');
  expect(rows.at(-1)?.text).toBe('5号（提线木偶）以贵族身份得知，1号、8号、9号中恰有一名邪恶玩家。');
  const personal = summarizeJournal(personalJournalEntries(entries, 5), { selfSeat: 5, seatNames: names }, entries);
  expect(personal[0]?.text).toContain('你的角色是贵族');
  expect(personal.map(row => row.text).join('')).not.toContain('提线木偶');
});

it('does not infer a real Vortox from perceived identity or a later transformation', () => {
  const disguised = summarizeJournal(opening, { ...reader, seatRoles: new Map([[8, 'Lunatic']]) });
  expect(disguised.map(row => row.text)).not.toContain(notice);
  const changed = journalEntry(4, { type: 'identity.changed', seat: 8, before: 'imp', after: 'vortox' });
  expect(summarizeJournal([...opening, changed], reader).map(row => row.text)).not.toContain(notice);
});

it('keeps one final verdict for matching jinx claims from both roles', () => {
  const phase = { day: 5, phase: 'day' } as const;
  const jinx = { type: 'interaction.applied', ruleId: 'leviathan-mayor', revision: '1', stage: 'winCondition' } as const;
  const claim = { type: 'rule.applied', abilityKey: 'winCondition', rule: 'leviathan-mayor-day-five', winner: 'good' } as const;
  const facts = [journalEntry(1, jinx, phase), journalEntry(2, { ...claim, role: 'mayor' }, phase),
    journalEntry(3, jinx, phase), journalEntry(4, { ...claim, role: 'leviathan' }, phase),
    journalEntry(5, { type: 'game.ended', winner: 'good', reason: claim.rule }, phase)];
  const rows = summarizeJournal(facts, { ...reader, settlement: true });
  expect(rows).toHaveLength(1);
  expect(rows[0]!.entries).toEqual(facts);
  expect(rows[0]!.text).toContain('第 5 天无人被处决，善良阵营获胜');
});

it('keeps the mapping and each prior role in one change while leaving private receipts separate', () => {
  const action = { actionId: 'swap', actorSeat: 1 };
  const changes = [
    journalEntry(1, { type: 'action.started', role: 'engineer', abilityKey: 'reconfigure', mode: 'actual' }, action),
    journalEntry(2, { type: 'identity.changed', seat: 7, before: 'goblin', after: 'assassin' }, action),
    journalEntry(3, { type: 'identity.changed', seat: 8, before: 'pithag', after: 'poisoner' }, action),
  ];
  const deliveries = ['assassin', 'poisoner'].map((role, i) => journalEntry(4 + i, { type: 'information.received',
    recipientSeat: 7 + i, channel: 'setup', actualMessage: { type: 'identity', role, alignment: 'evil' } }, { actionId: 'swap' }));
  const end = journalEntry(6, { type: 'action.resolved', role: 'engineer', abilityKey: 'reconfigure', outcome: 'effective' }, action);
  const rows = summarizeJournal([...changes, ...deliveries, end], reader);
  expect(rows).toHaveLength(1);
  expect(rows[0]!.text).toMatch(/工程师.*哥布林.*变为刺客.*麻脸巫婆.*变为投毒者/);
  expect(rows[0]!.entries).toHaveLength(6);
  const self = summarizeJournal([deliveries[0]!], { selfSeat: 7 });
  expect(self[0]!.text).toContain('刺客');
  expect(self[0]!.text).not.toContain('投毒者');
});

it('keeps the original cause but only announces the transformed winner', () => {
  const phase = { day: 2, phase: 'day' } as const;
  const entries = [
    journalEntry(1, { type: 'rule.applied', role: 'vortox', abilityKey: 'winClaim', rule: 'vortox-no-execution', winner: 'evil' }, phase),
    journalEntry(2, { type: 'rule.applied', role: 'heretic', abilityKey: 'winTransform', rule: 'heretic-inverted', winner: 'good' }, phase),
    journalEntry(3, { type: 'game.ended', winner: 'good', reason: 'heretic-inverted' }, phase),
  ];
  for (const view of [reader, { storyteller: true, settlement: true }]) {
    const rows = summarizeJournal(entries, view);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.entries).toEqual(entries);
    expect(rows[0]!.text).toMatch(/涡流.*无人被处决.*异端分子.*反转.*善良阵营获胜/);
    expect(rows[0]!.text.match(/获胜/gu)).toHaveLength(1);
  }
});

it('reports the same victory once while keeping the rule and public verdict', () => {
  const phase = { day: 1, phase: 'day' } as const;
  const rule = journalEntry(1, { type: 'rule.applied', role: 'vortox', abilityKey: 'win', rule: 'vortox-no-execution', winner: 'evil' }, phase);
  const end = journalEntry(2, { type: 'game.ended', winner: 'evil', reason: 'vortox-no-execution' }, phase);
  const rows = summarizeJournal([rule, end], { ...reader, settlement: true });
  expect(rows).toHaveLength(1);
  expect(rows[0]!.entries).toEqual([rule, end]);
  expect(rows[0]!.text.match(/获胜/gu)).toHaveLength(1);
  expect(summarizeJournal([end], { selfSeat: 1 })[0]!.text).toContain('邪恶阵营获胜');
});
