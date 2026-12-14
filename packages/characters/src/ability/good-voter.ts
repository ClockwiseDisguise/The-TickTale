import type { PluginContext, VoteBallotView } from '@ticktale/core';

/** 军团看结算票，维齐尔看原始举手。已有明确的善良票时无需再裁定其他人的阵营。 */
export async function hasGoodVoter(ctx: PluginContext, ballots: readonly VoteBallotView[]): Promise<boolean> {
  const voters = ballots.filter(ballot => ballot.votes > 0).map(ballot => ballot.voter);
  if (!voters.length) return false;
  const { queries } = await ctx.registration.prepare(voters.map(player => ({
    player, reading: 'alignment', purpose: 'selectedRole',
  })));
  if (queries.some(query => query.candidates.every(identity => identity.alignment === 'good'))) return true;
  for (const query of queries) {
    if (!query.candidates.some(identity => identity.alignment === 'good')) continue;
    const voter = voters.find(player => player.seat === query.targetSeat)!;
    if ((await ctx.registration.identity(voter, 'alignment', 'selectedRole')).alignment === 'good') return true;
  }
  return false;
}
