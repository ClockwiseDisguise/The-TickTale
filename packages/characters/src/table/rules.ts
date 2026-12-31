import { baseSetupComposition, type PluginContext, type RegisteredIdentity, type RoleMutation } from '@ticktale/core';
import { playerRef } from '../ability/ability.js';
import { booleanRuling } from '../ability/storyteller-questions.js';
import { characterName } from '../define-character.js';
import { decide, participant, ruling, type TableAbility } from './support.js';

const toymaker: TableAbility = {
  hooks: {},
  tableRules: {
    recognizeSmallGames: true,
    async beforeWake(ctx) {
      if (ctx.nightNumber < 2 || ctx.self.team !== 'demon' || !ctx.self.alive
        || ['leviathan', 'riot', 'legion'].includes(ctx.ability.role)) return true;
      const finalAttack = !ctx.gameFlags.get('toymaker') && ctx.players.filter(p => p.alive && p.team !== 'traveler').length <= 3;
      const pass = finalAttack || await decide(ctx, ctx.self.seat, '玩具匠允许你今晚放弃攻击。每局至少需要放弃一次。',
        [['attack', '正常行动'], ['pass', '放弃攻击']]) === 'pass';
      if (!pass) return true;
      await ctx.gameFlags.set('toymaker', true);
      await ctx.action.run('passAttack', async () => {
        ctx.attack.record({ kind: 'pass', targets: [] });
        ctx.action.resolve({ outcome: 'passed' });
      });
      return false;
    },
  },
};

const withoutFlip = ({ alignment: _alignment, ...mutation }: RoleMutation) => mutation;

const spiritofivory: TableAbility = {
  hooks: {},
  tableRules: {
    alignments(ctx, mutations) {
      const players = ctx.players.filter(p => p.team !== 'traveler');
      const normal = baseSetupComposition(players.length);
      if (!normal) return mutations;
      // Commit exchanges as one batch. A simultaneous switch to good frees a slot.
      let evil = players.filter(p => p.alignment === 'evil'
        && !mutations.some(change => change.seat === p.seat && change.alignment === 'good')).length;
      return mutations.map(change => {
        if (change.alignment !== 'evil' || !players.some(p => p.seat === change.seat && p.alignment === 'good')) return change;
        if (evil >= normal.demon + normal.minion + 1) return withoutFlip(change);
        evil++;
        return change;
      });
    },
  },
};

type Pair = { seats: number[]; occupants: string[]; substitute: RegisteredIdentity };
function pair(ctx: PluginContext) {
  const record = ctx.gameFlags.get('revolutionary') as Pair | undefined;
  return record?.seats.every((seat, i) => record.occupants[i] === participant(ctx, seat)
    && ctx.players.some(p => p.seat === seat)) ? record : undefined;
}

const revolutionary: TableAbility = {
  firstNightOrder: 11,
  hooks: {
    async onFirstNight(ctx) {
      const players = ctx.players;
      const heads = players.filter((p, i) => players[(i + 1) % players.length]?.alignment === p.alignment);
      const head = await ruling(ctx, '革命者，请选择左侧起点。该玩家与其顺时针下一位阵营相同。', heads,
        false, { choiceIndex: 1, choiceTotal: 2 });
      if (!head) return;
      const next = players[(players.findIndex(p => p.seat === head.seat) + 1) % players.length]!;
      const seats = [head.seat, next.seat];
      await ctx.announce('革命者指定 ' + head.seat + ' 号与 ' + next.seat + ' 号始终同阵营。',
        { key: 'table.pair', seat: head.seat, value: next.seat });
      const chosen = await ruling(ctx, '选择其中一名可在本局异常登记一次的玩家。', [head, next],
        false, { choiceIndex: 2, choiceTotal: 2 });
      if (!chosen || !ctx.scriptRoles.length) return;
      const role = await ctx.storyteller.decide({ type: 'chooseRole', prompt: '指定一次异常登记时使用的角色。',
        candidates: ctx.scriptRoles.map(r => ({ ...r, name: characterName(r.id) ?? r.id })) });
      const alignment = await ctx.storyteller.decide({ type: 'chooseAlignment', prompt: '指定一次异常登记时使用的阵营。' });
      await ctx.gameFlags.set('revolutionary', { seats, occupants: seats.map(seat => participant(ctx, seat)),
        substitute: { seat: chosen.seat, role: role.id, team: role.team, alignment } });
    },
    onExternalIdentityOption(ctx, target) {
      const identity = pair(ctx)?.substitute;
      if (!identity || identity.seat !== target.seat || ctx.gameFlags.get('revolutionary:used')) return;
      const spend = async () => ctx.gameFlags.set('revolutionary:used', true);
      return {
        identity, onCommitted: spend,
        async accept() {
          const use = await ctx.storyteller.decide(booleanRuling('是否让 ' + target.seat + ' 号使用本局唯一一次革命者异常登记？',
            '异常登记', '保留机会'));
          if (use) await spend();
          return use;
        },
      };
    },
  },
  tableRules: {
    alignments(ctx, mutations) {
      const seats = pair(ctx)?.seats;
      if (!seats) return mutations;
      const next = seats.map(seat => mutations.find(change => change.seat === seat)?.alignment ?? ctx.players.find(p => p.seat === seat)?.alignment);
      if (next[0] === next[1]) return mutations;
      return mutations.map(change => seats.includes(change.seat) ? withoutFlip(change) : change);
    },
  },
};

// Only expand character targeting. Keep consent, remaining uses, group votes,
// role assignment and the public exclusion of Travelers separate.
const relaxed = new Set(['monk', 'butler', 'sailor', 'chambermaid', 'exorcist', 'professor', 'devilsadvocate',
  'dreamer', 'snakecharmer', 'seamstress', 'lycanthrope', 'huntsman', 'lleech', 'bureaucrat', 'thief',
  'gunslinger', 'bonecollector', 'nichen']);
export function unrestrictedTargets(ctx: PluginContext) {
  return ctx.table?.fabled.includes('shelingchengzhi') && relaxed.has(ctx.ability.role);
}
const shelingchengzhi: TableAbility = {
  hooks: {},
  tableRules: {
    choices(ctx, candidates) {
      if (!unrestrictedTargets(ctx)) return candidates;
      return ctx.players.filter(p => ctx.ability.role !== 'dreamer' || p.team !== 'traveler').map(playerRef);
    },
  },
};

export const fabledRules = { toymaker, spiritofivory, revolutionary, shelingchengzhi };
