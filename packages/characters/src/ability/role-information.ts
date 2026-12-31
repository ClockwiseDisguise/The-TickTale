import { STORYTELLER_SEAT, type DeathEvent, type GameInformation, type NightContext, type PluginContext } from '@ticktale/core';
import { characterName } from '../define-character.js';
import { atheistInformation } from '../atheist/information.js';

export const informationOverride = atheistInformation;

export function accurateInformation(ctx: PluginContext) {
  const source = ctx.gameFlags?.get('accurateInformation:' + ctx.self.seat);
  if (!source || typeof source !== 'object' || !('seat' in source) || typeof source.seat !== 'number'
    || typeof source.role !== 'string' || typeof source.instance !== 'string'
    || source.entry !== (ctx.table?.entry(ctx.self.seat) ?? 0)) return false;
  return ctx.abilityIsEffective({ seat: source.seat, alive: true }, source.role, source.instance);
}

/** A storyteller's Demon ability can trigger a reading without any player being the killer. */
export function demonKillerSeat(ctx: PluginContext, event: DeathEvent) {
  if (!event.tags.includes('demon-ability')) return;
  return event.sourceSeat ?? (informationOverride(ctx) ? STORYTELLER_SEAT : undefined);
}

export function canReadWithoutPlayerKiller(ctx: PluginContext, seat: number) {
  return seat === STORYTELLER_SEAT && !!informationOverride(ctx);
}

export async function chooseTownsfolk(ctx: NightContext, prompt: string) {
  const candidates = ctx.scriptRoles.filter(r => r.team === 'townsfolk')
    .map(r => ({ ...r, name: characterName(r.id) ?? r.id }));
  return candidates.length ? (await ctx.choose.role({ prompt, candidates })).id : undefined;
}

// Always bind to the real character. A simulated, borrowed or granted ability
// cannot consume a pending answer for another character with the same ability.
function ownRole(ctx: PluginContext) {
  return ctx.ability.mode === 'actual' && ctx.self.role === ctx.ability.role
    && ctx.self.team === 'townsfolk' && ctx.players.find(p => p.seat === ctx.self.seat)?.role === ctx.ability.role;
}

type Mark = { seat: number; instance: string; value: string };
export function mark(ctx: PluginContext, value: string): Mark {
  return {seat:ctx.self.seat,instance:ctx.ability.rootInstanceId ?? ctx.ability.instanceId,value};
}
function active(ctx: PluginContext, source: string, entry: Mark) {
  return ctx.abilityIsEffective({seat:entry.seat,alive:true},source,entry.instance);
}

export function mischief(ctx: PluginContext) {
  if (!ctx.gameFlags || !ownRole(ctx) || informationOverride(ctx)) return false;
  const marks = ctx.gameFlags.get('xionghaizi') as Mark[] | undefined;
  return marks?.some(m => m.value === ctx.ability.role && active(ctx,'xionghaizi',m)) ?? false;
}
export async function updateMischief(ctx: PluginContext, role?: string) {
  if (ctx.ability.mode !== 'actual') return;
  const source = mark(ctx,role ?? '');
  const marks = (ctx.gameFlags.get('xionghaizi') as Mark[] | undefined ?? []).filter(m => m.instance !== source.instance);
  await ctx.gameFlags.set('xionghaizi',role ? [...marks,source] : marks);
}

export function answerValue(message: GameInformation): string | undefined {
  if ('count' in message) return String(message.count);
  if ('yes' in message) return message.yes ? 'yes' : 'no';
  if ('direction' in message && message.type !== 'abilityGrant') return message.direction;
  if (message.type === 'generalAdvantage') return message.advantage;
  if (message.type === 'artistAnswer') return message.answer;
  if (message.type === 'villageIdiotAlignment') return message.alignment;
  if (message.type === 'dreamerRoles') return [message.goodRole,message.evilRole].join(',');
  if (message.type === 'twoPlayersOneRole') return [...message.players.map(p => p.seat).sort((a,b) => a-b),message.role].join(',');
  if ('role' in message) return message.role;
  if ('player' in message) return String(message.player.seat);
  if ('players' in message) return message.players.map(p => p.seat).sort((a,b) => a-b).join(',');
  if ('roles' in message) return message.roles.join(',');
  return message.type;
}

export const brewKey = (role: string) => 'niangjiushi.' + role;
export function pendingBrew(ctx: PluginContext) {
  if (!ctx.gameFlags || !ownRole(ctx)) return;
  return ctx.gameFlags.get(brewKey(ctx.ability.role)) as Mark | undefined;
}
export function previewBrew(ctx: PluginContext, domain: readonly GameInformation[]) {
  if (informationOverride(ctx)) return;
  const entry = pendingBrew(ctx);
  if (!entry || !active(ctx,'niangjiushi',entry)) return;
  return domain.find(m => answerValue(m) === entry.value);
}
export async function consumeBrew(ctx: PluginContext) {
  if (pendingBrew(ctx)) await ctx.gameFlags.set(brewKey(ctx.ability.role),null);
}
export async function takeBrew(ctx: PluginContext, domain: readonly GameInformation[], truths?: readonly GameInformation[]) {
  const result = previewBrew(ctx,domain);
  await consumeBrew(ctx);
  if (result && mischief(ctx) && (!truths || truths.some(m => answerValue(m) === answerValue(result)))) return;
  return result;
}
