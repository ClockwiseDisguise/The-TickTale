import { loadPersonas } from '@ticktale/content/personas';
import { loadRoleActions } from '@ticktale/content/role-actions';
import { loadRoleStrategies } from '@ticktale/content/role-strategies';
import { canonicalRoleIds, editionRoles, publicRoleAssetId, publicRoleDescription } from '@ticktale/content/roles';
import { expect, it } from 'vitest';
import { loadPlayerPromptText } from '../src/player/content.js';
import { buildFixedPrompt, buildPlayerMessages } from '../src/player/prompts.js';
import type { PlayerContext } from '../src/player/types.js';
import { context } from './player-fixtures.js';

it('fits a D8 12-seat ghost vote and its repair while retaining the last receipt and public ballot history', async () => {
  const [prompts, strategies, roleActions, personas] = await Promise.all([
    loadPlayerPromptText(), loadRoleStrategies([]), loadRoleActions(canonicalRoleIds), loadPersonas(),
  ]);
  const content = { prompts, strategies, roleActions, personas, rulesSource: strategies.rulesSource };
  const scriptRoleIds = editionRoles.bmr.map(publicRoleAssetId);
  const scriptRoles = scriptRoleIds.map(id => {
    const { name, category, text } = publicRoleDescription(id)!;
    return { id, name, category, ability: text };
  });
  const fixed = buildFixedPrompt(content, { perceivedRole: 'exorcist', perceivedAlignment: 'good',
    bluffRoleId: null, playerCount: 12, scriptRoleIds, scriptRoles });
  const base = context();
  const order = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  const receipt = '收到的正式线索'.repeat(16);
  const input: PlayerContext = {
    ...base, day: 8, dayStage: 'vote',
    dayPolicy: { allowWhileDead: false, maxNominationsPerDay: 1, maxVotesPerNomination: 1, consumeDeadVote: true },
    self: { seat: 4, name: '四号', role: 'exorcist', roleName: '驱魔人', alignment: 'good', alive: false,
      deadVoteAvailable: true, diedOn: { day: 8, phase: 'night', cause: 'night' } },
    board: [2, 6, 0, 8, 3, 3, 0, 6, 7, 2, 0, 4].map((day, i) => {
      const seat = i + 1;
      const executed = [2, 9, 12].includes(seat);
      return { seat, name: seat + '号', alive: !day, deadVoteUsed: !!day && seat !== 4,
        nominatedToday: seat === 3, wasNominatedToday: seat === 11, revivedOnDay: seat === 11 ? 4 : undefined,
        publicFlags: [2, 7, 9, 12].includes(seat) ? ['nominated_before'] : undefined,
        diedOn: day ? { day, phase: executed ? 'day' : 'night', cause: executed ? 'execution' : 'night' } : undefined };
    }),
    publicLedger: {
      days: [
        { day: 2, nightDeaths: [1, 2, 10] }, { day: 3, nightDeaths: [5, 6, 11], revivals: [2] },
        { day: 4, nightDeaths: [2], revivals: [11], executed: { seat: 12, died: true, via: 'vote' } },
        { day: 5, nightDeaths: [], revivals: [2], executed: { seat: 2, died: false, via: 'vote' } },
        { day: 6, nightDeaths: [4, 8], executed: { seat: 2, died: true, via: 'vote' } },
        { day: 7, nightDeaths: [], revivals: [4], executed: { seat: 9, died: true, via: 'vote' } },
        { day: 8, nightDeaths: [4] },
      ],
      yesterdayNominations: [
        { nominator: 9, nominee: 7, votes: 2, yesVoters: [9, 2], outcome: 'failed' },
        { nominator: 4, nominee: 9, votes: 3, yesVoters: [11, 1, 4], outcome: 'on_block' },
      ],
    },
    dayCourt: { ...base.dayCourt!, day: 8, stage: 'vote', aliveCount: 3, voteThreshold: 2, votesNeededToLead: 2,
      active: { mode: 'vote', nominator: 3, nominee: 11, visibility: 'public', order, cursor: 2, myOrderIndex: 4,
        confirmedYesVotes: 0, remainingVotersAfterMe: 7 } },
    currentCourtSpeeches: [3, 11].map(from => ({ id: String(from), day: 8, phase: 'day', from, text: '庭审发言'.repeat(10) })),
    information: [{ id: 'receipt', day: 8, phase: 'night', text: receipt }],
    memory: { thesis: '', reads: { '3': { claim: '声称要核对驱魔人选人', lean: 'unknown', note: '要求独立证据'.repeat(3) } } },
    strategy: { ...base.strategy, disclose: 'full', note: '已公开身份，不能把平安夜当作命中证据。'.repeat(2) },
  };
  const task = { kind: 'vote', nominator: 3, nominee: 11, maxVotes: 1, consumeDeadVote: true,
    canRaise: true, isDead: true, deadVoteAvailable: true } as const;
  for (const repair of [false, true]) {
    const [system, user] = buildPlayerMessages(content, fixed, input, task, { repair, repairReason: '请核对票权' });
    expect(system.content.length + user.content.length).toBeLessThanOrEqual(7000);
    const payload = JSON.parse(user.content);
    expect(payload.information.at(-1).entries[0].text).toBe(receipt);
    expect(payload.task).toEqual(task);
    expect(payload.memory.reads['3']).toEqual(input.memory.reads['3']);
    expect(payload.publicLedger.yesterdayRounds).toEqual([[9, 7, 2, [9, 2], 'failed'], [4, 9, 3, [11, 1, 4], 'on_block']]);
    expect(payload.currentCourtSpeeches.map((row: { from: number }) => row.from)).toEqual([3, 11]);
    if (repair) expect(payload.repair).toBeTruthy();
  }
});
