import { expect, it } from 'vitest';
import { summarizeJournal } from '../../src/features/game/journal/journalSummary';
import { personalJournalEntries } from '../../src/features/game/journal/journalRendering';
import { journalEntry } from '../fixtures/journal';

const names = new Map([[7, '玩家 7'], [8, '阿钟'], [1, '小白']]);
const reader = { storyteller: true, seatNames: names };
const notice = '涡流在场，所有的镇民都会获得错误信息。';
const opening = [
  journalEntry(1, { type: 'game.started' }),
  journalEntry(2, { type: 'information.received', recipientSeat: 7, channel: 'setup', actualMessage: { type: 'identity', role: 'organgrinder', alignment: 'evil' } }),
  journalEntry(3, { type: 'information.received', recipientSeat: 8, channel: 'setup', actualMessage: { type: 'identity', role: 'vortox', alignment: 'evil' } }),
];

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

it('does not infer a real Vortox from perceived identity or a later transformation', () => {
  const disguised = summarizeJournal(opening, { ...reader, seatRoles: new Map([[8, 'Lunatic']]) });
  expect(disguised.map(row => row.text)).not.toContain(notice);
  const changed = journalEntry(4, { type: 'identity.changed', seat: 8, before: 'imp', after: 'vortox' });
  expect(summarizeJournal([...opening, changed], reader).map(row => row.text)).not.toContain(notice);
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
