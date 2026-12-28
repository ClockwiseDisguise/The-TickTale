import type { PlayerRef, PluginContext, RoleId } from '@ticktale/core';
import { informAdjacentDemons } from './recognition.js';

const pendingKey = 'marionette.deferred.pending';
const identityKey = (seat: number) => `marionette.deferred.identity.${seat}`;

export function pendingMarionette(ctx: {gameFlags: Pick<PluginContext['gameFlags'], 'get'>}): boolean {
  const value = ctx.gameFlags.get(pendingKey);
  if (value === true) return true;
  // 兼容按座位预设提线木偶的旧对局。
  return !!value && typeof value === 'object' && !Array.isArray(value) && 'reservedSeat' in value && typeof value.reservedSeat === 'number';
}

/** Explicit no-Demon setup owners postpone the evil character, rather than conceal an already evil seat. */
export function postponesMarionette(ctx: PluginContext): boolean {
  if (ctx.ability.mode !== 'actual' || ctx.self.role !== 'marionette' || ctx.demons().length) return false;
  const declared = (role: RoleId) => { const setup = ctx.character(role)?.setup; return !!setup?.noStartingDemon && !!setup.deferDemonNeighbor; };
  return ctx.players.some(player => declared(player.role)) || (ctx.grantedAbilities ?? []).some(grant => grant.mode === 'actual' && declared(grant.role));
}

export async function deferMarionette(ctx: PluginContext, disguise: RoleId) {
  await ctx.gameFlags.set(pendingKey, { reservedSeat: ctx.self.seat });
  const known = await ctx.changeRoles([{ seat: ctx.self.seat, nextRole: disguise, alignment: 'good' }]);
  return known.get(ctx.self.seat) ?? { role: disguise, alignment: 'good' as const };
}

export async function deferredMarionetteIdentity(ctx: PluginContext): Promise<RoleId | undefined> {
  const disguise = ctx.gameFlags.get(identityKey(ctx.self.seat));
  if (typeof disguise !== 'string') return undefined;
  await ctx.gameFlags.set(identityKey(ctx.self.seat), null);
  return disguise;
}

function neighbors(ctx: PluginContext, demonSeat: number) {
  const players = [...ctx.players].sort((left, right) => left.seat - right.seat);
  const index = players.findIndex(player => player.seat === demonSeat);
  if (index < 0) return [];
  return [players[(index + players.length - 1) % players.length]!, players[(index + 1) % players.length]!]
    .filter((player, index, values) => player.seat !== demonSeat && values.findIndex(other => other.seat === player.seat) === index
      && player.alignment === 'good' && (player.team === 'townsfolk' || player.team === 'outsider'));
}

/** Dead Demon choices may already end the game; they do not require a spare living good neighbor. */
export function deferredMarionetteDemonCandidates(ctx: PluginContext, candidates: readonly PlayerRef[]): readonly PlayerRef[] | undefined {
  if (!pendingMarionette(ctx) || ctx.ability.mode !== 'actual') return undefined;
  const eligible = candidates.filter(candidate => !candidate.alive || neighbors(ctx, candidate.seat).length > 0);
  return eligible.length === candidates.length ? undefined : eligible;
}

export async function resolveDeferredMarionette(ctx: PluginContext, demonSeat: number): Promise<void> {
  if (!pendingMarionette(ctx) || ctx.ability.mode !== 'actual') return;
  const demon = ctx.players.find(player => player.seat === demonSeat);
  if (!demon || !(demon.actualAlive ?? demon.alive)) return;
  await ctx.action.run('deferredMarionette', () => addNeighbor(ctx, demonSeat));
}

async function addNeighbor(ctx: PluginContext, demonSeat: number) {
  const candidates = neighbors(ctx, demonSeat);
  if (!candidates.length) throw new Error('延迟提线木偶：恶魔没有可加入的善良邻座，请重选恶魔');
  const [selected] = candidates.length === 1 ? candidates : await ctx.storyteller.decide({ type: 'choosePlayer',
    choiceContext: `为${demonSeat}号指定的提线木偶`, prompt: `请选择${demonSeat}号的一名善良邻座成为提线木偶。`,
    candidates: candidates.map(player => ({ seat: player.seat, alive: player.alive })), count: { min: 1, max: 1 } });
  const target = candidates.find(player => player.seat === selected?.seat);
  if (!target) throw new Error('延迟提线木偶：必须选择恶魔的一名善良邻座');
  const previousIdentity = ctx.knownIdentityFor(target);
  if (!previousIdentity) throw new Error('延迟提线木偶：尚无已送达身份，不能用真实角色替代认知');
  await ctx.gameFlags.set(identityKey(target.seat), previousIdentity.role);
  const known = await ctx.changeRoles([{ seat: target.seat, nextRole: 'marionette', alignment: 'evil' }]);
  await ctx.gameFlags.set(pendingKey, null);
  const identity = known.get(target.seat);
  if (identity) await ctx.informPlayer(target, { type: 'identity', ...identity });
  await informAdjacentDemons(ctx, target.seat);
}
