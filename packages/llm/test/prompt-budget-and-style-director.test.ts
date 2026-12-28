import { createHash } from 'node:crypto';
import { loadPersonas } from '@ticktale/content/personas';
import { loadRoleActions } from '@ticktale/content/role-actions';
import { loadRoleStrategies } from '@ticktale/content/role-strategies';
import { canonicalRoleIds, editionRoles, publicRoleAssetId, publicRoleDescription } from '@ticktale/content/roles';
import { beforeAll, expect, it } from 'vitest';
import { DecisionCandidateError } from '../src/player/decision.js';
import { loadPlayerPromptText } from '../src/player/content.js';
import { buildFixedPrompt, buildPlayerMessages, type PlayerContent } from '../src/player/prompts.js';
import type { PlayerContext, PlayerTask } from '../src/player/types.js';
import { context } from './player-fixtures.js';

let content: PlayerContent;
beforeAll(async () => {
  const [prompts, strategies, roleActions, personas] = await Promise.all([
    loadPlayerPromptText(), loadRoleStrategies([]), loadRoleActions(canonicalRoleIds), loadPersonas(),
  ]);
  content = { prompts, strategies, roleActions, personas, rulesSource: strategies.rulesSource };
});

const seats = Array.from({ length: 12 }, (_, i) => i + 1);
const speech = { kind: 'speech', channel: 'public', trigger: 'proactive' } as const;
const alerts = ['核对本轮公开双子声明'];
const tasks: [PlayerTask, number][] = [
  [speech, 9_500],
  [{ kind: 'vote', nominator: 3, nominee: 4, canRaise: true, isDead: false, deadVoteAvailable: true, riskAlerts: alerts }, 7_000],
  [{ kind: 'nominate', candidates: seats.slice(2), riskAlerts: alerts }, 8_000],
  [{ kind: 'choosePlayers', candidates: seats, min: 1, max: 2 }, 7_000],
  [{ kind: 'ability', allowSkip: true, options: seats.flatMap(seat => seats.slice(0, 2).map(team => ({
    id: 'seat-' + seat + (team === 1 ? '-good' : '-evil'), description: seat + '号玩家是' + (team === 1 ? '善良' : '邪恶') + '阵营吗？', targetSeats: [seat],
  }))) }, 7_000],
  [{ kind: 'ability', allowSkip: true, options: seats.flatMap(seat => Array.from({ length: 25 }, (_, i) => ({
    id: 'g' + seat + 'r' + i, description: seat + '号·R' + i, targetSeats: [seat],
  }))) }, 7_000],
];

function fixture(edition: keyof typeof editionRoles, seat: number) {
  const scriptRoleIds = editionRoles[edition].map(publicRoleAssetId);
  const scriptRoles = scriptRoleIds.map(id => {
    const { name, category, text } = publicRoleDescription(id)!;
    return { id, name, category, ability: text };
  });
  const { id: role, name: roleName } = scriptRoles[seat % 2 ? 0 : scriptRoles.length - 1]!;
  const alignment = seat % 2 ? 'good' : 'evil';
  const fixed = buildFixedPrompt(content, { perceivedRole: role, perceivedAlignment: alignment,
    bluffRoleId: null, playerCount: seats.length, scriptRoleIds, scriptRoles });
  const base = context();
  const input: PlayerContext = {
    ...base, day: 5, dayStage: 'vote',
    dayPolicy: { allowWhileDead: false, maxNominationsPerDay: 1, maxVotesPerNomination: 1, consumeDeadVote: true },
    self: { ...base.self, seat, role, roleName, alignment, alive: seat <= 5 },
    board: seats.map(n => ({ seat: n, name: '玩家' + n, alive: n <= 5, deadVoteUsed: n > 9,
      ...(n > 5 && { diedOn: { day: n - 5 > 4 ? 4 : n - 5, phase: 'night' as const, cause: 'night' as const } }),
      nominatedToday: n <= 3, wasNominatedToday: n <= 2 })),
    dayCourt: { ...base.dayCourt!, day: 5, stage: 'vote', highestVotesToBeat: 4, votesNeededToLead: 5,
      active: { mode: 'vote', nominator: 3, nominee: 4, order: seats, myOrderIndex: seat - 1, visibility: 'public' },
      rounds: [1, 2].map(index => ({ index, nominator: index + 1, nominee: index, threshold: 3, votes: 4,
        yesVoters: [3, 4, 5, 8], outcome: index === 2 ? 'tied' : 'on_block' })) },
    publicLedger: { days: [1, 2, 3, 4, 5].map(day => ({ day, nightDeaths: day === 1 ? [] : [day + 4] })),
      yesterdayNominations: [1, 2, 3].map(n => ({ nominator: n, nominee: n + 1, votes: 2, yesVoters: [n, 5], outcome: 'failed' })) },
    information: seats.slice(0, 5).map(day => ({ ...base.information[0]!, day, id: 'i' + day })),
    actions: seats.slice(0, 5).map(day => ({ ...base.actions[0]!, day, id: 'a' + day })),
    memory: { thesis: '两条主线待核对', reads: Object.fromEntries(seats.filter(n => n !== seat)
      .map(n => [n, { lean: 'sus', claim: '有首夜信息', note: '昨日口径跟首日矛盾，今天重点追问' }])) },
    publicChat: Array.from({ length: 60 }, (_, i) => ({ ...base.publicChat[0]!, id: 'p' + i, day: 5,
      from: seats[i % 12]!, text: i + '条我记得有另一位说过第一晚能够确认他，具体经过能解释一下吗？' })),
    privateChat: seats.map(n => ({ id: 'w' + n, day: 5, phase: 'day', channel: 'direct', from: n, to: seat, text: '核对下先前的说法' })),
    currentCourtSpeeches: [3, 4].map(from => ({ ...base.publicChat[0]!, from, id: 'c' + from, text: '庭审陈述' + from })),
  };
  return { fixed, input };
}

it.each(['tb', 'bmr', 'snv'] as const)('bounds a D5 table and shares the same system across 12 seats in %s', edition => {
  const shared = fixture(edition, 1).fixed.system;
  // js-tiktoken 1.0.21, getEncoding('o200k_base').encode(shared).length.
  // Tie each offline measurement to the actual bytes without loading a tokenizer on every run.
  const measured = {
    tb:  { tokens: 1797, sha256: '7c22e393a58d9262b9c230d2af9aee358397e4f5714047114b46fc2409e2fa3e' },
    bmr: { tokens: 1921, sha256: 'f14a4615f0b9afa1c1835c6ffe4043b4a28a74d00b1a134283c878d380f2141a' },
    snv: { tokens: 1957, sha256: '2fefa8c9c90ecf82cb00f5c49602f0751867102f0bb5447292112e3cb1bc5a3c' },
  }[edition];
  expect(createHash('sha256').update(shared).digest('hex'), 'Remeasure the shared prefix with o200k_base').toBe(measured.sha256);
  expect(measured.tokens).toBeGreaterThanOrEqual(1_024);
  const maxima: number[] = [];
  for (const seat of seats) {
    const { fixed, input } = fixture(edition, seat);
    for (const [index, [task, limit]] of tasks.entries()) {
      const [system, user] = buildPlayerMessages(content, fixed, input, task);
      expect(system.content).toBe(shared);
      const total = shared.length + user.content.length;
      maxima[index] = Math.max(maxima[index] ?? 0, total);
      expect(total).toBeLessThanOrEqual(limit);
      const payload = JSON.parse(user.content);
      expect(payload.dayCourt).toMatchObject({ highestVotesToBeat: 4, onBlock: null, votesNeededToLead: 5 });
      if (task.kind === 'vote' || task.kind === 'nominate') expect(payload.task.riskAlerts).toEqual(alerts);
      if (task.kind === 'vote') {
        expect(payload).not.toHaveProperty('publicChat');
        expect(payload.currentCourtSpeeches[1].text).toBe('庭审陈述4');
      }
      if (task.kind === 'choosePlayers') expect(payload.task.candidates).toEqual(seats);
      if (task.kind === 'ability') {
        const repairReason = new DecisionCandidateError('optionId', task.options.map(o => o.id), '');
        const retry = buildPlayerMessages(content, fixed, input, task, { repair: true, repairReason });
        expect(retry[0].content.length + retry[1].content.length).toBeLessThanOrEqual(limit);
        expect(JSON.parse(retry[1].content).repair).toContain('optionId');
      }
      if (task.kind === 'ability' && task.options.length === 24) {
        expect(payload.task.options.map((row: string[]) => row[0])).toEqual(task.options.map(row => row.id));
      }
      if (task.kind === 'ability' && task.options.length === 300) {
        expect(payload.task.options.seats).toEqual(seats);
        expect(payload.task.options.roles).toHaveLength(25);
      }
    }
  }
  console.info('D5 maximum prompt characters', edition, maxima);
});

it('keeps every literal ability guess on a full table without repeating all descriptions', () => {
  const { fixed, input } = fixture('snv', 1);
  const guesses = canonicalRoleIds.filter(id => id !== 'amnesiac').map(id => publicRoleDescription(id)!.name);
  const task = { kind: 'ability' as const, allowSkip: true, options: guesses.map(id => ({ id, description: id })) };
  const [system, user] = buildPlayerMessages(content, fixed, { ...input, dayStage: 'chat' }, task);
  expect(JSON.parse(user.content).task.options).toEqual(guesses);
  expect(system.content.length + user.content.length).toBeLessThanOrEqual(7000);
});

it('keeps public bytes stable on append, updates mutable events later and rotates five published angles', () => {
  const { fixed, input } = fixture('tb', 1);
  const recentAngles: string[] = [];
  const openings: string[] = [];
  const publicChat: PlayerContext['publicChat'][number][] = [];
  let prefix = '';
  for (let i = 0; i < 5; i++) {
    const row = { day: 5, nightDeaths: [9], publicEvents: ['公开事件' + i] };
    const [, user] = buildPlayerMessages(content, fixed, { ...input, publicLedger: { days: [row] }, publicChat },
      { ...speech, recentAngles }, { onStyle(angle) {
        expect(recentAngles.slice(-2)).not.toContain(angle);
        recentAngles.push(angle);
      } });
    const payload = JSON.parse(user.content);
    expect(user.content.startsWith(prefix)).toBe(true);
    expect(payload.todayEvents.publicEvents).toEqual(row.publicEvents);
    expect(payload.avoidOpeningPrefixes).toEqual(openings.slice(-3).reverse());
    expect(payload.styleCue.length).toBeLessThanOrEqual(90);
    expect(payload.persona).not.toHaveProperty('mood');
    expect(Object.keys(payload).slice(-5)).toEqual(['taskGuide', 'styleCue', 'avoidOpeningPrefixes', 'task', 'contract']);
    prefix = user.content.slice(0, user.content.indexOf(',"day":5,"phase":"day","dayStage":') - (i ? 3 : 1));
    openings.push('第' + i + '次再核对');
    publicChat.push({ ...input.publicChat[i]!, from: 1, text: openings[i]! + '一下' });
  }
  expect(recentAngles).toHaveLength(5);
});
