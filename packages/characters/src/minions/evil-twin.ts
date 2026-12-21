import type { PluginContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { confirmAction, impaired, playerRef } from '../ability/ability.js';
interface TwinRecord {
    seat: number;
    executed?: boolean;
    announced?: boolean;
    partnerRole?: string;
}
const record = (ctx: PluginContext) => ctx.state.evilTwin as TwinRecord | undefined;
async function pair(ctx: PluginContext): Promise<void> {
    const previous = record(ctx);
    const buddy = ctx.players.find(p => p.seat === previous?.seat);
    if (buddy && buddy.alignment !== ctx.self.alignment)
        return;
    if (!ctx.ability.active || impaired(ctx))
        return;
    const candidates = ctx.players.filter(p => p.seat !== ctx.self.seat && p.alignment !== ctx.self.alignment);
    if (!candidates.length) {
        await ctx.update(d => { delete d.state.evilTwin; });
        return;
    }
    const [target] = await ctx.storyteller.decide({ type: 'choosePlayer', prompt: '邪恶双子：请选择一名对立阵营的玩家成为双子。', candidates: candidates.map(playerRef), count: { min: 1, max: 1 } });
    await ctx.update(d => { d.state.evilTwin = { seat: target!.seat } satisfies TwinRecord; });
}
async function recognize(ctx: PluginContext, review = false): Promise<void> {
    await pair(ctx);
    const r = record(ctx);
    if (!r || !ctx.ability.active || impaired(ctx))
        return;
    let buddy = ctx.players.find(p => p.seat === r.seat)!;
    if(r.announced && r.partnerRole===buddy.role)return;
    if (review) await confirmAction(ctx, { action: 'twinRecognition', targets: [ctx.self.seat, buddy.seat] });
    if (!ctx.ability.active || impaired(ctx) || record(ctx)?.seat !== buddy.seat) return;
    buddy = ctx.players.find(p => p.seat === r.seat)!;
    if (record(ctx)?.announced && record(ctx)?.partnerRole === buddy.role) return;
    ctx.awakenSelf();
    await ctx.informPlayer(playerRef(ctx.self), { type: 'playerRole', player: { seat: buddy.seat }, role: buddy.role });
    if (ctx.self.role === 'guhuoniao' && ctx.interactions.informationPrerequisite('guhuoniao.eviltwin'))
      await ctx.informPlayer(playerRef(buddy),{type:'roleInPlay',role:'guhuoniao'});
    else await ctx.informPlayer(playerRef(buddy), { type: 'playerRole', player: { seat: ctx.self.seat }, role: ctx.self.role });
    await ctx.update(d => { const current=d.state.evilTwin as TwinRecord;current.announced=true;current.partnerRole=buddy.role; });
}
async function refreshPair(ctx: PluginContext) {
    if (ctx.state.evilTwinStarted) await recognize(ctx);
    else if (record(ctx)) await pair(ctx);
}
async function firstRecognition(ctx: PluginContext) {
    await ctx.update(d => { d.state.evilTwinStarted = true; });
    await recognize(ctx, !!record(ctx));
}
export const evilTwin = defineCharacter('eviltwin', '镜像双子', {
    team: 'minion', firstNightOrder: 98,
    setup: { initialization: 'firstNight' },
    hooks: {
        onSetup: pair,
        onFirstNight: firstRecognition,
        // A daytime replacement has no running night scheduler to wake it.
        // Night replacements and revivals already use the scheduler's first wake.
        onNightSchedule: view => view.nightNumber > 1 && !view.revived && view.self.role === 'eviltwin'
            && !view.state.evilTwinStarted ? [{ order: 98, action: firstRecognition }] : [],
        onDeath: async (ctx, event) => { if (event.tags.includes('execution') && ctx.self.alignment === 'good' && !impaired(ctx) && record(ctx))
            await ctx.update(d => { (d.state.evilTwin as TwinRecord).executed = true; }); },
        onStatusChanged: refreshPair,
        onRoleChanged: refreshPair,
        onAlignmentChanged: refreshPair,
        onExecution: async (ctx, event) => {
            if (!ctx.ability.active || impaired(ctx))
                return;
            const r = record(ctx);
            if (!r)
                return;
            const executed = ctx.players.find(p => p.seat === event.player.seat);
            if ((event.player.seat === ctx.self.seat || event.player.seat === r.seat) && executed?.alignment === 'good')
                await ctx.update(d => { (d.state.evilTwin as TwinRecord).executed = true; });
        },
        winClaim: ctx => record(ctx)?.executed ? {winner:'evil',reason:'good-twin-executed'} : null,
        winCondition: (ctx, event) => {
            const r = record(ctx);
            if (!r || !ctx.ability.active || impaired(ctx))
                return null;
            const buddy = ctx.players.find(p => p.seat === r.seat);
            // Both surviving twins forbid a good victory even if another ability claims one.
            if (r.executed && ctx.self.alive && buddy?.alive) return {winner:'evil',reason:'good-twin-executed'};
            return event.current?.winner === 'good' && ctx.self.alive && buddy?.alive ? 'defer' : null;
        },
        onAbilityLost: async (ctx, e) => { if (e.reason === 'roleChange')
            await ctx.update(d => { delete d.state.evilTwin;delete d.state.evilTwinStarted; }); },
    },
});
