import { defineCharacter } from '../define-character.js';
import { impaired } from '../ability/ability.js';
export const klutz = defineCharacter('klutz', '呆瓜', {
    team: 'outsider', actsWhileDead: true,
    hooks: {
        onDeath: async (ctx) => { await ctx.update(d => { delete d.state.klutz; }); },
        onPublicClaim: async (ctx, event) => {
            if (event.player.seat !== ctx.self.seat || ctx.self.alive || ctx.publiclyAlive.includes(ctx.self.seat) || ctx.state.klutz || event.claim.type !== 'custom' || event.claim.tag !== 'klutz')
                return;
            const seat = Number(event.claim.text);
            const target = ctx.players.find(p => p.seat === seat && p.alive);
            if (!target)
                return;
            const identity = await ctx.registration.identity(target, 'alignment');
            await ctx.update(d => { d.state.klutz = { chosen: seat, loses: !impaired(ctx) && identity.alignment === 'evil', alignment: ctx.self.alignment }; });
            ctx.action.resolve({ outcome: impaired(ctx) ? 'ineffective' : 'effective', targetSeat: seat });
        },
        winCondition: ctx => { const r = ctx.state.klutz as {
            loses: boolean;
            alignment: 'good' | 'evil';
        } | undefined; return r?.loses ? { winner: r.alignment === 'good' ? 'evil' : 'good', reason: 'klutz-evil-choice' } : null; },
        onAbilityLost: async (ctx, e) => { if (e.reason === 'roleChange')
            await ctx.update(d => { delete d.state.klutz; }); },
    },
});
