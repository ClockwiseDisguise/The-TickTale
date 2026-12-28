import type { AbilityInstanceId, CharacterHooks, CharacterPlugin, EffectId, NightContext, PluginContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { confirmAction, impaired, playerRef } from '../ability/ability.js';
import { knowledgeWindow } from '../ability/day-knowledge.js';
import { continuesAfterDeath } from '../ability/granted-lifecycle.js';
import { comesFromGrantedRole } from '../interactions/granted-source.js';

interface Record {
  role: string;
  effective: boolean;
  grant?: AbilityInstanceId;
  drunk?: {
    seat: number;
    effect: EffectId;
  };
  died?: boolean;
}

const record = (ctx: Pick<PluginContext, 'state'>) => ctx.state.philosopher as Record | undefined;

async function synchronize(ctx: PluginContext): Promise<void> {
  const r = record(ctx);
  if (!r?.effective || r.died) return;
  const matches = ctx.players.filter(p => p.seat !== ctx.self.seat && p.role === r.role);
  const previous = r.drunk;
  if (previous && !matches.some(p => p.seat === previous.seat)) {
    await ctx.update(d => { d.effects.end(previous.effect); delete (d.state.philosopher as Record).drunk; });
  }
  if (!record(ctx)?.drunk && matches.length && ctx.self.alive) {
    const preferred = matches.some(p => p.alive) ? matches.filter(p => p.alive) : matches;
    const [chosen] = preferred.length === 1
      ? preferred
      : await ctx.storyteller.decide({
        type: 'choosePlayer',
        prompt: '哲学家：选择一名拥有所选角色的玩家持续醉酒',
        candidates: preferred.map(playerRef),
        count: { min: 1, max: 1 },
      });
    if (chosen) {
      await ctx.update(d => {
        const effect = d.effects.create({ target: chosen.seat, kind: 'drunk', key: 'philosopher-duplicate' });
        (d.state.philosopher as Record).drunk = { seat: chosen.seat, effect };
      });
    }
  }
  const current = record(ctx)?.drunk;
  if (current) {
    await ctx.update(d => {
      if (impaired(ctx) || !ctx.self.alive) d.effects.suspend(current.effect, { reason: 'philosopher-inactive' });
      else d.effects.resume(current.effect, { reason: 'philosopher-inactive' });
    });
  }
}

async function clearPreviousGrant(ctx: PluginContext): Promise<void> {
  const previous = record(ctx);
  if (previous?.grant) await ctx.revokeAbility!(previous.grant, 'roleChange');
  await ctx.update(d => { delete d.state.philosopher; delete d.state.philosopherAbility; });
}

async function act(ctx: NightContext): Promise<void> {
  if (record(ctx)?.died && ctx.self.alive) await clearPreviousGrant(ctx);
  if (record(ctx)) return;
  if (!ctx.self.alive || (ctx.state.usesRemaining?.philosopher ?? 1) <= 0) return;
  await ctx.action.run('gainAbility', async () => {
    const candidates = ctx.scriptRoles.filter(r => (r.team === 'townsfolk' || r.team === 'outsider')
      && !comesFromGrantedRole(ctx, r.id));
    const selected = await ctx.choose.role({
      prompt: '哲学家：选择一个善良角色以获得其能力，或留空保留机会',
      candidates: candidates.map(r => ({ id: r.id, team: r.team, name: r.id })),
      optional: true,
    });
    if (!selected) {
      await confirmAction(ctx, { action: 'gainAbility', outcome: 'passed', targets: [] });
      ctx.action.resolve({ outcome: 'passed' });
      return;
    }
    await confirmAction(ctx, { action: 'gainAbility', role: selected.id, impaired: impaired(ctx) });
    if (!ctx.ability.active || !ctx.self.alive) return;
    const effective = !impaired(ctx) && ctx.ability.active;
    await ctx.update(d => {
      d.state.usesRemaining = { ...d.state.usesRemaining, philosopher: 0 };
      d.state.philosopher = { role: selected.id, effective } satisfies Record;
    });
    if (selected.id === 'xizi' && (ctx.self.alignment !== 'good' || !ctx.interactions.allowsRoleChange(ctx.self,selected.id))) {
      ctx.action.resolve({outcome:'ineffective'}); return;
    }
    if (selected.id !== 'philosopher') {
      const own = ctx.grantedAbilities?.find(g => g.id === ctx.ability.instanceId);
      const persists = continuesAfterDeath(selected.id) || ctx.character(selected.id)?.actsWhileDead === true;
      const grant = await ctx.grantAbility!({
        role: selected.id,
        statePath: [...(own?.statePath ?? []), 'philosopherAbility'],
        mode: effective ? 'actual' : 'simulated',
        // A nested gift follows its parent instance's impairment policy.
        // Native acquisition retains owner-wide status effects (e.g. Drunk).
        impairmentMode: own ? 'granter' : 'owner',
        persistAfterGranterDeath: persists,
        persistAfterOwnerDeath: persists,
      });
      await ctx.update(d => {
        if (d.state.philosopher) (d.state.philosopher as Record).grant = grant.id;
      });
    }
    await synchronize(ctx);
    ctx.action.resolve({ outcome: effective ? 'effective' : 'ineffective', reason: effective ? 'abilityGained' : 'impaired' });
  });
}

const hooks: CharacterHooks = {
  onRevived: clearPreviousGrant,
  onFirstNight: act,
  onNight: act,
  onStatusChanged: async ctx => { await synchronize(ctx); },
  onRoleChanged: async ctx => { await synchronize(ctx); },
  onAbilityLost: async (ctx, e) => {
    const drunk = record(ctx)?.drunk;
    await ctx.update(d => {
      if (drunk) d.effects.end(drunk.effect);
      if (e.reason === 'death' && record(ctx)) {
        const r = d.state.philosopher as Record;
        r.died = true;
        delete r.drunk;
      } else {
        delete d.state.philosopher;
        delete d.state.philosopherAbility;
      }
    });
  },
};

export const philosopher: CharacterPlugin = defineCharacter('philosopher', '哲学家', {
  team: 'townsfolk',
  order: 10,
  firstNightOrder: 10,
  dayAbilities: {
    project: view => {
      const { entries, identity, revival } = knowledgeWindow(view);
      const previousDeath = revival > identity
        ? entries.findLastIndex((entry, index) => index < revival && entry.event.type === 'life.announced' && entry.event.seat === view.seat && !entry.event.alive)
        : -1;
      const start = revival > identity ? Math.max(identity, previousDeath >= 0 ? previousDeath : revival) : identity;
      const acquisition = entries.findLast(entry => entries.indexOf(entry) > start && entry.event.type === 'choice.made' && entry.event.chooserSeat === view.seat
        && entry.event.displayRole === 'philosopher' && entry.event.choiceKind === 'role' && 'role' in entry.event.selection);
      const event = acquisition?.event;
      if (event?.type !== 'choice.made' || !('role' in event.selection) || event.selection.role === 'philosopher') return { abilities: [] };
      return view.project({ role: event.selection.role, entries, origin: acquisition });
    },
  },
  hooks,
});
