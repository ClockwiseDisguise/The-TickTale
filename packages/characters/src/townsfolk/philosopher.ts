import type { CharacterHooks, CharacterPlugin, EffectId, NightContext, PluginContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { impaired, playerRef } from '../ability/ability.js';
import { createOfficialRegistry } from '../registry.js';
import { knowledgeWindow } from '../ability/day-knowledge.js';
interface Record {
    role: string;
    effective: boolean;
    drunk?: {
        seat: number;
        effect: EffectId;
    };
    died?: boolean;
}
const record = (ctx: PluginContext) => ctx.state.philosopher as Record | undefined;
function acquired(ctx: PluginContext) {
    const r = record(ctx);
    if (!r || r.role === 'philosopher')
        return undefined;
    const plugin = createOfficialRegistry().get(r.role);
    if (!plugin)
        return undefined;
    return { plugin, context: r.effective ? ctx.borrow(r.role, ['philosopherAbility']) : ctx.simulate(r.role, ['philosopherAbility']) };
}
async function synchronize(ctx: PluginContext): Promise<void> {
    const r = record(ctx);
    if (!r?.effective || r.died)
        return;
    const matches = ctx.players.filter(p => p.seat !== ctx.self.seat && p.role === r.role);
    const previous = r.drunk;
    if (previous && !matches.some(p => p.seat === previous.seat))
        await ctx.update(d => { d.effects.end(previous.effect); delete (d.state.philosopher as Record).drunk; });
    if (!record(ctx)?.drunk && matches.length && ctx.self.alive) {
        const preferred = matches.some(p => p.alive) ? matches.filter(p => p.alive) : matches;
        const [chosen] = preferred.length === 1 ? preferred : await ctx.storyteller.decide({ type: 'choosePlayer', prompt: '哲学家：选择一名拥有所选角色的玩家持续醉酒', candidates: preferred.map(playerRef), count: { min: 1, max: 1 } });
        if (chosen)
            await ctx.update(d => { const effect = d.effects.create({ target: chosen.seat, kind: 'drunk', key: 'philosopher-duplicate' }); (d.state.philosopher as Record).drunk = { seat: chosen.seat, effect }; });
    }
    const current = record(ctx)?.drunk;
    if (current)
        await ctx.update(d => { if (impaired(ctx) || !ctx.self.alive)
            d.effects.suspend(current.effect, { reason: 'philosopher-inactive' });
        else
            d.effects.resume(current.effect, { reason: 'philosopher-inactive' }); });
}
async function schedule(ctx: NightContext, first: boolean): Promise<void> {
    const own = acquired(ctx);
    if (!own || (!ctx.self.alive && !own.plugin.actsWhileDead))
        return;
    const bound = () => Object.assign(acquired(ctx)!.context, { nightNumber: ctx.nightNumber }) as NightContext;
    const plans = own.plugin.hooks.onNightSchedule?.({ self: own.context.self, players: own.context.players, state: own.context.state, ability: own.context.ability, nightNumber: first ? 1 : ctx.nightNumber });
    for (const plan of plans ?? [])
        ctx.night.insert(async () => { if (acquired(ctx))
            await plan.action(bound()); }, { order: Math.max(10.1, plan.order) });
    const firstHook = first && !!own.plugin.hooks.onFirstNight;
    const action = firstHook ? own.plugin.hooks.onFirstNight : ctx.nightNumber > 1 ? own.plugin.hooks.onNight : undefined;
    const resolve = own.plugin.hooks.onNightResolve;
    if (action || resolve)
        ctx.night.insert(async () => {
            if (!acquired(ctx))
                return;
            if (action)
                await action(bound());
            if (resolve && acquired(ctx))
                await resolve(bound(), { nightNumber: ctx.nightNumber, wake: action ? 'completed' : 'none' });
        }, { order: Math.max(10.1, (firstHook ? own.plugin.firstNightOrder : own.plugin.order) ?? 10.1) });
}
async function act(ctx: NightContext): Promise<void> {
    if (record(ctx)?.died && ctx.self.alive)
        await ctx.update(d => { delete d.state.philosopher; delete d.state.philosopherAbility; });
    if (record(ctx)) {
        await schedule(ctx, false);
        return;
    }
    if (!ctx.self.alive || (ctx.state.usesRemaining?.philosopher ?? 1) <= 0)
        return;
    await ctx.action.run('gainAbility', async () => {
        const candidates = ctx.scriptRoles.filter(r => r.team === 'townsfolk' || r.team === 'outsider');
        const selected = await ctx.choose.role({ prompt: '哲学家：选择一个善良角色以获得其能力，或留空保留机会', candidates: candidates.map(r => ({ id: r.id, team: r.team, name: r.id })), optional: true });
        if (!selected) {
            ctx.action.resolve({ outcome: 'passed' });
            return;
        }
        const effective = !impaired(ctx) && ctx.ability.active;
        await ctx.update(d => { d.state.usesRemaining = { ...d.state.usesRemaining, philosopher: 0 }; d.state.philosopher = { role: selected.id, effective } satisfies Record; });
        const own = acquired(ctx);
        if (own) {
            const identity = await own.plugin.hooks.onSetup?.(own.context);
            if (identity)
                await ctx.informPlayer(playerRef(ctx.self), { type: 'identity', ...identity });
        }
        await synchronize(ctx);
        await schedule(ctx, true);
        ctx.action.resolve({ outcome: effective ? 'effective' : 'ineffective', reason: effective ? 'abilityGained' : 'impaired' });
    });
}
async function forward(ctx: PluginContext, key: keyof CharacterHooks, event: unknown): Promise<unknown> {
    const own = acquired(ctx);
    const hook = own?.plugin.hooks[key];
    if (typeof hook === 'function')
        return (hook as (context: PluginContext, event: unknown) => unknown)(own!.context, event);
}
const hooks: CharacterHooks = {
    onRevived: async (ctx) => { await forward(ctx,'onAbilityLost',{reason:'roleChange'}); await ctx.update(d => { delete d.state.philosopher; delete d.state.philosopherAbility; }); },
    onFirstNight: act, onNight: act,
    onStatusChanged: async (ctx, e) => { await synchronize(ctx); await forward(ctx, 'onStatusChanged', e); },
    onRoleChanged: async (ctx, e) => { await synchronize(ctx); await forward(ctx, 'onRoleChanged', e); },
    onAlignmentChanged: async (ctx, e) => { await forward(ctx, 'onAlignmentChanged', e); },
    onDeath: async (ctx, e) => { await forward(ctx, 'onDeath', e); },
    onOtherDeath: async (ctx, e) => { await forward(ctx, 'onOtherDeath', e); },
    onDawn: async (ctx, e) => { await forward(ctx, 'onDawn', e); }, onDusk: async (ctx, e) => { await forward(ctx, 'onDusk', e); },
    onPublicClaim: async (ctx, e) => { await forward(ctx, 'onPublicClaim', e); }, onExecution: async (ctx, e) => { await forward(ctx, 'onExecution', e); },
    onExecutionCommitted: async (ctx, e) => { await forward(ctx, 'onExecutionCommitted', e); },
    onVoteResult: async (ctx, e) => { await forward(ctx, 'onVoteResult', e); },
    onPrivateVisit: async (ctx, e) => { await forward(ctx, 'onPrivateVisit', e); },
    onMadness: async (ctx, e) => { const own = acquired(ctx); return own?.plugin.hooks.onMadness?.(own.context, e); },
    onNomination: async (ctx, e) => { const own = acquired(ctx); return own?.plugin.hooks.onNomination?.(own.context, e); },
    onChosen: async (ctx, e) => { await forward(ctx, 'onChosen', e); },
    onIdentityRegistration: async (ctx, e) => { const own = acquired(ctx); return own ? await own.plugin.hooks.onIdentityRegistration?.(own.context, e) ?? e.truth : e.truth; },
    onIdentityRegistrationOptions: (ctx, e) => { const own = acquired(ctx); return own?.plugin.hooks.onIdentityRegistrationOptions?.(own.context, e) ?? [e.truth]; },
    onStatusRegistration: async (ctx, e) => { const own = acquired(ctx); return own ? await own.plugin.hooks.onStatusRegistration?.(own.context, e) ?? e.truth : e.truth; },
    onWillDeath: async (ctx, e, p) => { const own = acquired(ctx); return own ? await own.plugin.hooks.onWillDeath?.(own.context, e, p) ?? false : false; },
    onPreventDeath: async (ctx, e, p) => { const own = acquired(ctx); return own ? await own.plugin.hooks.onPreventDeath?.(own.context, e, p) ?? false : false; },
    onAbilityLost: async (ctx, e) => {
        await forward(ctx, 'onAbilityLost', e);
        const drunk = record(ctx)?.drunk;
        await ctx.update(d => { if (drunk)
            d.effects.end(drunk.effect); if (e.reason === 'death' && record(ctx)) {
            const r = d.state.philosopher as Record;
            r.died = true;
            delete r.drunk;
        }
        else {
            delete d.state.philosopher;
            delete d.state.philosopherAbility;
        } });
    },
    winCondition: async (ctx, e) => { const own = acquired(ctx); return own ? await own.plugin.hooks.winCondition?.(own.context, e) ?? null : null; },
    winClaim: async (ctx, e) => { const own = acquired(ctx); return own ? await own.plugin.hooks.winClaim?.(own.context, e) ?? null : null; },
    passive: {
        expectedNightWake: ctx => { const own = acquired(ctx); return own?.plugin.hooks.passive?.expectedNightWake?.(own.context) ?? false; },
        deathImmunity: async (ctx, i, p) => { const own = acquired(ctx); return own ? await own.plugin.hooks.passive?.deathImmunity?.(own.context, i, p) ?? false : false; },
        suppressDeath: async (ctx, i, p) => { const own = acquired(ctx); return own ? await own.plugin.hooks.passive?.suppressDeath?.(own.context, i, p) ?? false : false; },
        effectImmunity: (ctx, i) => { const own = acquired(ctx); return own?.plugin.hooks.passive?.effectImmunity?.(own.context, i) ?? false; },
        voteSettlement: async (ctx, d) => { const own = acquired(ctx); return own ? await own.plugin.hooks.passive?.voteSettlement?.(own.context, d) ?? false : false; },
    },
};
export const philosopher: CharacterPlugin = defineCharacter('philosopher', '哲学家', {
    providedAbilities: ctx => {
        const own = acquired(ctx);
        return own?.context.ability.mode === 'actual' ? [own.context.ability.role] : [];
    },
    recognition: {
        project: (ctx, plan) => {
            const own = acquired(ctx);
            return own?.context.ability.mode === 'actual' && own.plugin.recognition
                ? own.plugin.recognition.project(own.context, plan) : plan;
        },
    },
    team: 'townsfolk', order: 10, firstNightOrder: 10, actsWhileDead: true,
    dayAbilities: {
        actual: (ctx, id) => { const own = acquired(ctx); return own?.plugin.dayAbilities?.actual?.(own.context, id); },
        nominationReference: (ctx, event) => { const own = acquired(ctx); return own?.plugin.dayAbilities?.nominationReference?.(own.context, event) ?? {}; },
        preview: ctx => { const own = acquired(ctx); return own?.plugin.dayAbilities?.preview?.(own.context) ?? []; },
        project: view => {
            const { entries, identity, revival } = knowledgeWindow(view);
            const previousDeath = revival > identity ? entries.findLastIndex((entry, index) => index < revival && entry.event.type === 'life.announced' && entry.event.seat === view.seat && !entry.event.alive) : -1;
            const start = revival > identity ? Math.max(identity, previousDeath >= 0 ? previousDeath : revival) : identity;
            const acquisition = entries.findLast(entry => entries.indexOf(entry) > start && entry.event.type === 'choice.made' && entry.event.chooserSeat === view.seat
                && entry.event.displayRole === 'philosopher' && entry.event.choiceKind === 'role' && 'role' in entry.event.selection);
            const event = acquisition?.event;
            if (event?.type !== 'choice.made' || !('role' in event.selection) || event.selection.role === 'philosopher') return { abilities: [] };
            return view.project({ role: event.selection.role, entries, origin: acquisition });
        },
    }, hooks });
