import type {
  CharacterDayAbilities, DayAbilityKnowledgeInput, DayDeclarationDefinition, DayPrivateVisitDefinition, DayPrivateVisitRequest,
  KnownDayAbility, PluginContext, PublicClaim, PublicClaimEvent,
} from '@ticktale/core';
import { deathDeclarationStages, knowledgeWindow, privateVisitStages, publicDeclarationStages } from '../ability/day-knowledge.js';
import { groups, pairs, privateForms, publicForms, type FormClaim } from './forms.js';
import { amnesiacVisits } from './visit.js';

// 角色到表单的映射只在服务端使用。每种表单共享一套准入、回显和记录格式。
type Form = typeof privateForms[number] | typeof publicForms[number];
const forms: Readonly<Record<string, Form>> = {
  artist: 'privateQuestion', savant: 'privateRequest', fisherman: 'privateRequest', puzzlemaster: 'privateTarget',
  slayer: 'publicTarget', psychopath: 'publicEarlyTarget', moonchild: 'publicAfterDeath', klutz: 'publicAfterDeath',
  cultleader: 'publicConfirm', geling: 'publicConfirm', goblin: 'publicNominee', gossip: 'publicStatement',
  yishi: 'publicRole', juggler: 'publicPairs', alsaahir: 'publicTeams',
  magician: 'publicAfterExecution', alchemist: 'publicAfterExecution',
};

export function anonymousDay(role: string, view: DayAbilityKnowledgeInput): KnownDayAbility | undefined {
  const form = forms[role];
  if (!form || !view.role || (form === 'publicAfterDeath') !== (view.publiclyAlive === false)) return;
  const { since, epoch, origin } = knowledgeWindow({ ...view, role: view.role });
  if (form === 'publicAfterExecution') {
    const enabled = role === 'magician' ? view.scriptRoles?.some(item => item.id === 'wraith')
      : since.some(({ event }) => event.type === 'information.received' && event.recipientSeat === view.seat
        && event.actualMessage.type === 'amnesiacClue' && event.actualMessage.afterExecution);
    const execution = since.findLast(entry => entry.day === view.day && entry.event.type === 'execution.resolved');
    if (!enabled || !execution) return;
    const used = since.some(({ event, seq }) => seq > execution.seq && event.type === 'public.claim'
      && event.seat === view.seat && event.claim.type === 'custom' && event.claim.tag === form);
    return { role: form, epoch: execution.id, remaining: used ? 0 : 1 };
  }
  const firstDay = origin ? origin.day + Number(origin.phase === 'night') : 1;
  if (form === 'publicPairs' && view.day !== firstDay) return;
  const daily = ['savant', 'psychopath', 'cultleader', 'gossip', 'yishi', 'alsaahir'].includes(role);
  const answers = new Set<boolean>();
  let remaining = form === 'publicPairs' ? 5 : 1;
  for (const { day, phase, event } of since) {
    if (role === 'yishi' && event.type === 'information.received' && event.recipientSeat === view.seat
      && event.actualMessage.type === 'amnesiacClue' && typeof event.actualMessage.value === 'boolean')
      answers.add(event.actualMessage.value);
    if (phase !== 'day' || daily && day !== view.day) continue;
    if (form.startsWith('private') && event.type === 'information.received' && event.recipientSeat === view.seat
      && event.actualMessage.type === 'amnesiacClue') remaining = 0;
    if (event.type === 'public.claim' && event.seat === view.seat && event.claim.type === 'custom'
      && event.claim.tag === form && form !== 'publicNominee') remaining -= form === 'publicPairs' ? pairs(event.claim.text).length : 1;
  }
  if (answers.size === 2) remaining = 0;
  return { role: form, epoch, remaining: Math.max(0, remaining) };
}

export function invitation(view: DayAbilityKnowledgeInput): KnownDayAbility | undefined {
  const received = view.entries.find(({ event, audience }) => audience.kind === 'seat' && audience.seat === view.seat
    && event.type === 'information.received' && event.actualMessage.type === 'amnesiacClue'
    && event.actualMessage.invitation === 'publicInvitation');
  if (!received || view.identityOrigin && view.identityOrigin.seq > received.seq) return;
  const used = view.entries.some(({ event }) => event.type === 'public.claim' && event.seat === view.seat
    && event.claim.type === 'custom' && event.claim.tag === 'publicInvitation');
  return { role: 'publicInvitation', epoch: received.id, remaining: used ? 0 : 1 };
}

function validateVisit(request: DayPrivateVisitRequest) {
  if (request.type === 'privateQuestion' && (!request.question?.trim() || request.question.length > 4096))
    throw new Error('请填写一个不超过4096字的问题。');
  if ((request.type === 'privateTarget' || request.type === 'privateInvitation') && !/^[1-9]\d?$/.test(request.question ?? ''))
    throw new Error('请选择一名玩家。');
}

export function visit(ctx: PluginContext, request: DayPrivateVisitRequest): DayPrivateVisitRequest | undefined {
  const role = ctx.ability.role;
  if (role === 'shusheng' && request.type === 'privateInvitation') return { ...request, type: role };
  if (request.type !== forms[role]) return;
  if (request.type === 'privateTarget' && !ctx.players.some(p => p.seat === Number(request.question))) return;
  return { ...request, type: role };
}

const validate: NonNullable<DayDeclarationDefinition['validate']> = (claim, exists, script) => {
  if (claim.type !== 'custom') throw new Error('请检查行动内容。');
  const { tag, text } = claim;
  const validRole = (id: string) => /^[a-z][a-z0-9_-]{0,63}$/.test(id) && (!script || script.includes(id));
  switch (tag) {
    case 'publicAfterDeath': case 'publicAfterExecution': case 'publicTarget': case 'publicEarlyTarget': case 'publicInvitation':
      if (!/^[1-9]\d?$/.test(text ?? '') || !exists(Number(text), tag.startsWith('publicAfter') ? 'living' : undefined))
        throw new Error('请选择一名可选玩家。');
      break;
    case 'publicRole':
      if (!text || !validRole(text)) throw new Error('请选择剧本内的角色。');
      break;
    case 'publicStatement':
      if (!text?.trim() || text.length > 512) throw new Error('请填写不超过512字的声明。');
      break;
    case 'publicPairs': {
      const list = pairs(text);
      if (!list.length || list.some(pair => !exists(pair.target) || !validRole(pair.role))) throw new Error('请检查玩家和角色。');
      break;
    }
    case 'publicTeams': {
      const seats = groups(text).flat();
      if (!seats.length || seats.some(seat => !exists(seat))) throw new Error('请选择至少一名玩家，每人只能选一次。');
      break;
    }
  }
};

function declaration(id: typeof publicForms[number]): DayDeclarationDefinition {
  const base: DayDeclarationDefinition = {
    id, matches: claim => claim.type === 'custom' && claim.tag === id, validate,
    quota: { key: id, limit: 1 }, stages: publicDeclarationStages,
  };
  switch (id) {
    case 'publicAfterExecution': return { ...base, quota: { key: id, limit: 1, scope: 'execution' }, stages: ['complete'] };
    case 'publicAfterDeath': return { ...base, allowDead: true, stages: deathDeclarationStages };
    case 'publicNominee': return { ...base, nomination: 'nominee', stages: ['debate'], interrupts: ['debate'],
      quota: { key: id, limit: Number.MAX_SAFE_INTEGER } };
    case 'publicInvitation':
    case 'publicTarget': return { ...base, stages: [...publicDeclarationStages, 'debate'], interrupts: ['debate', 'vote'] };
    case 'publicTeams': return { ...base, stages: [...publicDeclarationStages, 'debate'], interrupts: ['debate'] };
    case 'publicEarlyTarget': return { ...base, stages: ['chat'] };
    case 'publicPairs': return { ...base, quota: { key: id, limit: 5, units: claim =>
      claim.type === 'custom' ? pairs(claim.text).length : 0 } };
    default: return base;
  }
}

export const dayActions: CharacterDayAbilities = {
  ...amnesiacVisits,
  publicPolicy(view) {
    const { since } = knowledgeWindow({ ...view, role: 'amnesiac' });
    if (since.some(({ event }) => event.type === 'ability.announced' && event.fact?.key === 'day.extraVotes'
      && event.fact.seat === view.seat && event.fact.value === true)) {
      return { allowWhileDead: true, maxNominationsPerDay: 2, maxVotesPerNomination: 2, consumeDeadVote: false };
    }
  },
  visits: [...amnesiacVisits.visits ?? [], ...privateForms.map<DayPrivateVisitDefinition>(id => ({
    id, matches: r => r.type === id, stages: privateVisitStages, validate: validateVisit,
    ...(id === 'privateInvitation' ? { invitedBy: { role: 'shusheng', team: 'demon',
      accepts: message => message.type === 'amnesiacClue' && message.invitation === 'privateInvitation' } } : {}),
  }))],
  declarations: publicForms.map(declaration),
};

function actionId(ctx: PluginContext) {
  if (ctx.ability.role === 'magician') return 'magician-wraith';
  if (ctx.ability.role === 'alchemist') return 'alchemist-' + (ctx.state.alchemist as {role?: string} | undefined)?.role;
  return ctx.ability.role;
}

export function actual(ctx: PluginContext, id: string) {
  if (id === forms[ctx.ability.role]) return ctx.character(ctx.ability.role)?.dayAbilities?.actual?.(ctx, actionId(ctx));
}

// 仅在进入真实钩子前还原参数，原始公开声明和历史记录始终保持匿名。
function translate(ctx: PluginContext, { text }: FormClaim): PublicClaim {
  const role = ctx.ability.role;
  const target = (seat: number) => ({ seat, alive: ctx.publiclyAlive.includes(seat) });
  switch (role) {
    case 'slayer': case 'moonchild': return { type: role, target: Number(text), intentId: 'anonymous' };
    case 'gossip': return { type: 'statement', text: text! };
    case 'juggler': return { type: 'roleGuess', guesses: pairs(text).map(pair => ({ role: pair.role, target: target(pair.target) })) };
    case 'alsaahir': {
      const [first, second] = groups(text);
      return { type: 'teamGuess', guesses: [
        ...first.map(seat => ({ target: target(seat), team: 'demon' as const })),
        ...second.map(seat => ({ target: target(seat), team: 'minion' as const })),
      ] };
    }
    default: return { type: 'custom', tag: actionId(ctx), text };
  }
}

export async function declare(ctx: PluginContext, event: PublicClaimEvent) {
  const role = ctx.ability.role;
  if (event.player.seat !== ctx.self.seat) {
    const hook = ctx.character(role)?.hooks.onPublicClaim;
    if (!hook) return;
    if (role !== 'damsel') return hook(ctx, event);
    if (event.claim.type !== 'custom' || event.claim.tag !== 'publicInvitation') return;
    const seat = Number(event.claim.text);
    const target = ctx.players.find(p => p.seat === seat);
    if (target) await hook(ctx, { ...event, claim: { type: 'roleGuess', ability: role, guesses: [{ target, role }] } });
    return;
  }
  if (event.claim.type !== 'custom' || event.claim.tag !== forms[role]) return;
  const plugin = ctx.character(role);
  const claim = translate(ctx, event.claim);
  const definition = plugin?.dayAbilities?.declarations?.find(def => def.matches(claim));
  if (!definition) return;
  const status = plugin?.dayAbilities?.actual?.(ctx, definition.id);
  if (status && !status.eligible) return;
  await plugin?.hooks.onPublicClaim?.(ctx, { ...event, claim });
  await definition.perform?.(ctx, claim);
}
