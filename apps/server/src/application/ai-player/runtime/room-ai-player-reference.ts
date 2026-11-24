import { journalRoleName } from '@ticktale/characters/journal-text';
import { publicRoleDescription, publicRoleMechanic, roleCategoryNames } from '@ticktale/characters/reference';
import type { GameDto, SnapshotDto } from '@ticktale/protocol';

const seats = (values: readonly number[]) => values.map(value => `${value}号`).join('、') || '无';

/** Script membership is public. Presets and the storyteller's assigned characters are not consulted. */
export function playerScriptRoles(snapshot: SnapshotDto, perceivedRole: string | null) {
  const ids = new Set(snapshot.setup.script?.roles ?? []);
  if (perceivedRole) ids.add(perceivedRole);
  return [...ids].map(id => {
    const role = publicRoleDescription(id);
    if (role) {
      const mechanics = publicRoleMechanic(id);
      return { id, name: role.name, ...(mechanics && { mechanics }), ability: `${roleCategoryNames[role.category]}。${role.text.replaceAll('夜晚*', '夜晚（首夜除外）')}` };
    }
    const custom = snapshot.roles.find(role => role.id === id);
    return { id, name: custom?.name ?? id, ability: `${custom ? roleCategoryNames[custom.team] + '。' : ''}暂无公开能力说明。`, missingPublicAbility: true };
  });
}

export function publicDaySummary(game: GameDto): string {
  const living = game.players.filter(player => player.alive).length;
  const threshold = game.voting?.threshold ?? Math.ceil(living / 2);
  const lines = [`${living}人存活，门槛${threshold}票。`];
  if (game.nominations.length) {
    const records = game.nominations.map(n => `${n.nominator}号提${n.nominee}号得${n.votes}票`);
    lines.push(`今日已结算：${records.join('，')}。`);
  }
  lines.push(game.pendingExecution === null ? '目前无人待处决。' : `目前待处决的是${game.pendingExecution}号。`);
  if (game.executedToday || game.executionResolved) return lines.join('') + '今日处决已结算。';
  const nomination = game.voting ?? game.pendingNomination;
  if (nomination) lines.push(`${nomination.nominator}号提名${nomination.nominee}号。`);
  const best = Math.max(...game.nominations.map(record => record.votes));
  lines.push(`新提名至少${Math.max(threshold, best + 1)}票才能成为待处决项。`);
  if (game.voting) {
    const counted = game.voting.ballots.filter(ballot => ballot.counted === true).map(ballot => ballot.seat);
    const raised = game.voting.ballots.filter(ballot => ballot.raised && ballot.counted === undefined).map(ballot => ballot.seat);
    lines.push(`已计入的赞成票：${seats(counted)}。已举手尚未计入：${seats(raised)}。`);
  }
  return lines.join('');
}

export function knownSeatResources(game: GameDto, self: NonNullable<GameDto['self']>): string {
  const own = game.players.find(player => player.seat === self.seat);
  const lines: string[] = [];
  if (own && !own.alive && own.deadVoteAvailable !== undefined) lines.push(`你的亡者票${own.deadVoteAvailable ? '仍可用' : '已用完'}。`);
  if (self.remaining !== undefined && self.role) lines.push(`你的${journalRoleName(self.role)}能力剩余${self.remaining}次。`);
  if (game.butlerVote) {
    const { master, unlocked } = game.butlerVote;
    lines.push(`你的管家主人是${master === null ? '未选定' : seats([master])}，当前${unlocked ? '可以' : '不能'}举手。`);
  }
  return lines.join('');
}

export function committedAction(action: GameDto['actions'][number]): string {
  const targets = [...action.targets.map(seat => `${seat}号`), ...action.roleTargets.map(journalRoleName)];
  return `第${action.night}夜，${journalRoleName(action.roleId)}已提交选择：${targets.join('、')}。`;
}

export const phaseKey = (game: GameDto) => JSON.stringify([game.id, game.lifecycle, game.dayNumber, game.phase, game.dayStage ?? null]);
export const running = (snapshot: SnapshotDto | undefined): snapshot is SnapshotDto & { game: GameDto & { self: NonNullable<GameDto['self']> } } =>
  snapshot?.room.status === 'playing' && !!snapshot.game?.self && (snapshot.game.lifecycle === 'running'
    || (snapshot.game.lifecycle === 'ready' && snapshot.game.busy && snapshot.game.operation === 'enterNight'));
export const optionalWindow = (game: GameDto) => game.phase === 'day' && !game.busy && !game.pendingNomination && !game.voting && !game.pendingDeclaration && !game.pendingDeclarationReview;
