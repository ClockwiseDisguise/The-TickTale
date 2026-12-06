import { defineCharacter } from '../define-character.js';
import { impaired } from '../ability/ability.js';
import { deathDeclarationStages, knowledgeWindow } from '../ability/day-knowledge.js';
export const klutz = defineCharacter('klutz', '呆瓜', {
    team: 'outsider', actsWhileDead: true,
    dayAbilities: {
        declarations: [{ id: 'klutz', matches: claim => claim.type === 'custom' && claim.tag === 'klutz', allowDead: true,
            stages: deathDeclarationStages, quota: { key: 'custom', limit: 1 },
            registrationReview: (ctx, claim, status) => {
                if (ctx.ability.role !== 'klutz' || !status?.eligible || claim.type !== 'custom') return;
                const target = ctx.players.find(player => player.seat === Number(claim.text) && player.alive);
                return target && ctx.preview.identityMayRegister(target) && !target.status.drunk && !target.status.poisoned
                    ? {reads:[{player:target, reading:'alignment'}]} : undefined;
            } }],
        actual: (ctx, id) => id === 'klutz' ? { eligible: !ctx.self.alive && !ctx.publiclyAlive.includes(ctx.self.seat) && !ctx.state.klutz, remaining: ctx.state.klutz ? 0 : 1 } : undefined,
        project: view => { const { entries, since, epoch } = knowledgeWindow(view);
            const life = entries.findLast(entry => entry.event.type === 'life.announced' && entry.event.seat === view.seat)?.event;
            const publiclyDead = life?.type === 'life.announced' ? !life.alive : view.publiclyAlive === false;
            const used = since.some(entry => entry.event.type === 'public.claim' && entry.event.seat === view.seat && entry.event.claim.type === 'custom' && entry.event.claim.tag === 'klutz');
            return { abilities: [{ role: 'klutz', epoch, publiclyDead, remaining: publiclyDead && !used ? 1 : 0 }] }; },
    },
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
        winClaim: ctx => { const r = ctx.state.klutz as {
            loses: boolean;
            alignment: 'good' | 'evil';
        } | undefined; return r?.loses ? { winner: r.alignment === 'good' ? 'evil' : 'good', reason: 'klutz-evil-choice' } : null; },
        onAbilityLost: async (ctx, e) => { if (e.reason === 'roleChange')
            await ctx.update(d => { delete d.state.klutz; }); },
    },
});
