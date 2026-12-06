import { describe, expect, it } from 'vitest';
import type { CharacterPlugin, GameInformation, InformationPlanForm, NightContext, RoleId, StorytellerQuestion, Team } from '@ticktale/core';
import { investigator, librarian, washerwoman } from '../src/index.js';
import { fixtureJournal, fixturePlayer, fixtureRegistration, fixtureInformationPlanAnswer } from './effect-fixture.js';
interface PlayerSpec { seat: number; role: RoleId; team: Team; perceivedRole?: RoleId; perceivedTeam?: Team }
const alignmentOf = (team: Team) => team === 'minion' || team === 'demon' ? 'evil' as const : 'good' as const;
const pair = (first: number, second: number, role: string): GameInformation => ({ type: 'twoPlayersOneRole', players: [{ seat: first }, { seat: second }], role });
const players: PlayerSpec[] = [
  { seat: 1, role: 'washerwoman', team: 'townsfolk' }, { seat: 2, role: 'librarian', team: 'townsfolk' },
  { seat: 3, role: 'investigator', team: 'townsfolk' }, { seat: 4, role: 'poisoner', team: 'minion' }, { seat: 5, role: 'imp', team: 'demon' },
];
function harness(plugin: CharacterPlugin, roster: PlayerSpec[], desired: GameInformation) {
  const questions: StorytellerQuestion[] = []; const learned: GameInformation[] = [];
  const self = roster.find(player => player.role === plugin.id) ?? roster[0]!;
  const journal = fixtureJournal({ seat: self.seat, role: plugin.id, mode: 'actual' });
  const ctx = { ...journal, self: fixturePlayer({ ...self, alignment: alignmentOf(self.team) }),
    players: roster.map(player => fixturePlayer({ ...player, alignment: alignmentOf(player.team) })),
    scriptRoles: [...new Map(roster.flatMap(player => [{ id: player.role, team: player.team },
      ...(player.perceivedRole ? [{ id: player.perceivedRole, team: player.perceivedTeam ?? player.team }] : [])]).map(role => [role.id, role])).values()],
    registration: fixtureRegistration(async target => { const player = roster.find(player => player.seat === target.seat)!;
      const team = player.perceivedTeam ?? player.team;
      return { seat: target.seat, role: player.perceivedRole ?? player.role, team, alignment: alignmentOf(team) }; }),
    storyteller: { async decide(question: StorytellerQuestion) { questions.push(question);
      if (question.type !== 'freeform') throw new Error('expected information plan');
      return question.schema.parse(fixtureInformationPlanAnswer(question, desired)); } },
    async inform(message: GameInformation) { learned.push(message); await journal.inform(message); },
  } as unknown as NightContext;
  const form = () => { const question = questions[0];
    if (question?.type !== 'freeform' || question.form?.type !== 'informationPlan') throw new Error('expected one information plan');
    return question.form as InformationPlanForm; };
  return { run: () => plugin.hooks.onFirstNight!(ctx), questions, learned, form };
}
describe('首夜两名玩家一个角色的信息计划', () => {
  it('一次提交提供完整合法组合，拒绝只改陪衬或角色来伪造命中', async () => {
    const h = harness(washerwoman, players, pair(2, 4, 'librarian')); await h.run();
    expect(h.questions).toHaveLength(1); expect(h.learned).toEqual([pair(2, 4, 'librarian')]);
    expect(h.form().plan.defaultOptionId).toBeUndefined();
    const options = h.form().plan.options.map(option => option.message);
    expect(options).toHaveLength(12);
    expect(options).toContainEqual(pair(1, 4, 'washerwoman'));
    expect(options).toContainEqual(pair(1, 2, 'librarian'));
    expect(options).not.toContainEqual(pair(1, 4, 'librarian'));
    expect(options).not.toContainEqual(pair(4, 5, 'librarian'));
    expect(options).not.toContainEqual(pair(2, 2, 'librarian'));
    const question = h.questions[0]!;
    if (question.type === 'freeform') expect(() => question.schema.parse(pair(2, 4, 'librarian'))).toThrow();
  });
  it('洗衣妇可以展示本人作为唯一镇民命中', async () => {
    const h = harness(washerwoman, [players[0]!, players[3]!, players[4]!], pair(1, 4, 'washerwoman')); await h.run();
    expect(h.form().plan.options.map(option => option.message)).toEqual([pair(1, 4, 'washerwoman'), pair(1, 5, 'washerwoman')]);
  });
  it('告知角色来自本次登记而非真实角色', async () => {
    const h = harness(washerwoman, [players[0]!, { seat: 2, role: 'spy', team: 'minion', perceivedRole: 'librarian', perceivedTeam: 'townsfolk' }, players[4]!], pair(2, 5, 'librarian'));
    await h.run(); expect(h.learned).toEqual([pair(2, 5, 'librarian')]);
  });
  it('图书管理员保留外来者与无人两个分支', async () => {
    const h = harness(librarian, players.map(player => player.seat === 3 ? { ...player, role: 'drunk', team: 'outsider' } : player), pair(3, 5, 'drunk'));
    await h.run(); expect(h.form().plan.options.map(option => option.message)).toHaveLength(4);
    expect(h.form().plan.defaultOptionId).toBeUndefined();
    const absent = harness(librarian, players, { type: 'noOutsiders' }); await absent.run();
    expect(absent.form().plan.options.map(option => option.message)).toEqual([{ type: 'noOutsiders' }]);
    expect(absent.form().plan.defaultOptionId).toBe(absent.form().plan.options[0]!.id);
  });
  it('调查员保留爪牙与无人两个分支', async () => {
    const h = harness(investigator, players, pair(1, 4, 'poisoner')); await h.run();
    expect(h.learned).toEqual([pair(1, 4, 'poisoner')]);
    expect(h.form().plan.defaultOptionId).toBeUndefined();
    const absent = harness(investigator, players.filter(player => player.team !== 'minion'), { type: 'noMinions' }); await absent.run();
    expect(absent.form().plan.options.map(option => option.message)).toEqual([{ type: 'noMinions' }]);
  });
});
