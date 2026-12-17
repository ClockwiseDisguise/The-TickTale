import { characterName } from '../define-character.js';
import type { SystemAbility, SystemContext, SystemNightPlan } from '@ticktale/core';

function seats(players: SystemContext['players'], team: 'demon' | 'minion') {
  return players.filter(player => player.team === team).map(player => ({ seat: player.seat, alive: player.alive }));
}

async function recognition(ctx: SystemContext, audience: 'minions' | 'demon', recipientSeats: readonly number[], poppyDied: boolean) {
  const minions = seats(ctx.players, 'minion');
  let suppressedBy: string | undefined;
  const projected = ctx.recognition({
    audience,
    recipientSeats,
    // Mid-game recognition may follow a Demon transfer. A dead former Demon is
    // still a recipient, but is no longer a candidate for the living Demon.
    demons: seats(ctx.players, 'demon').filter(player => player.alive).map(player => player.seat),
    minions: minions.map(player => player.seat),
    nightNumber: ctx.nightNumber,
  }, role => { suppressedBy = role; });
  if (!projected) {
    if (suppressedBy === 'poppygrower') await ctx.storyteller.decide({
      type: 'freeform', prompt: '罂粟种植者在场，今晚恶魔与爪牙不相认。',
      form: { type: 'confirmation' }, reference: { action: 'recognition-blocked', sourceRole: suppressedBy, manualConfirmation: true },
      schema: { parse(value: unknown) {
        if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 1
          || (value as { confirmed?: unknown }).confirmed !== true) throw new Error('confirm blocked recognition');
        return { confirmed: true as const };
      } },
    });
    return;
  }
  if (!projected.recipientSeats.length) return;
  const legion = audience === 'demon' && projected.recipientSeats.every(seat => ctx.players.find(p => p.seat === seat)?.role === 'legion');
  const displayPlayer = (seat: number) => ({ seat, alive: ctx.players.find(player => player.seat === seat)?.alive ?? false });
  const demons = ctx.random.shuffle(legion ? projected.demons.filter(seat => ctx.players.find(p => p.seat === seat)?.role === 'legion') : projected.demons).map(displayPlayer);
  const displayedMinions = ctx.random.shuffle(projected.minions).map(displayPlayer);
  // Only annotate seats already disclosed by the recognition projection.
  const marionetteSeats = audience === 'demon' && !legion && !projected.concealMinionRoles ? displayedMinions
    .filter(({ seat }) => ctx.players.some(player => player.seat === seat && player.role === 'marionette'))
    .map(player => player.seat) : [];
  const labels = marionetteSeats.length ? { marionetteSeats } : {};
  await ctx.storyteller.decide({
    type: 'freeform', ...(legion ? { reference: { groupRole: 'legion' } } : {}), prompt: legion ? '请向军团展示同组玩家。' : `${poppyDied ? '罂粟种植者死亡。' : ''}${audience === 'minions' ? '请向爪牙展示恶魔与其他爪牙：' : '请向恶魔展示爪牙：'}`,
    form: { type: 'recognition', audience, ...labels, ...(demons[0] ? { demon: demons[0] } : {}), demons, minions: displayedMinions, recipientSeats: projected.recipientSeats },
    schema: { parse(value: unknown) {
      if (value !== true) throw new Error('confirm recognition before sending');
      return true;
    } },
  });
  await ctx.inform(projected.recipientSeats, {
    type: 'teamRecognition', audience, ...labels, ...(legion ? { groupRole: 'legion' as const } : {}),
    demons: demons.map(player => ({ seat: player.seat })),
    minions: displayedMinions.map(player => ({ seat: player.seat })),
  });
}

async function bluffs(ctx: SystemContext, demonSeat: number) {
  if (ctx.allowsBluffs?.(demonSeat) === false) return;
  const inPlay = new Set(ctx.players.map(player => player.role));
  const roles = ctx.scriptRoles
    .filter(role => (role.team === 'townsfolk' || role.team === 'outsider') && !inPlay.has(role.id))
    .map(role => ({ ...role, name: characterName(role.id) ?? role.name }));
  const selected = await ctx.storyteller.decide({
    type: 'freeform', prompt: '恶魔首夜：选择三个不在场的善良角色作为伪装',
    form: { type: 'bluffs', roles, count: 3 },
    schema: { parse(value: unknown): readonly string[] {
      if (!Array.isArray(value) || value.length !== 3 || new Set(value).size !== 3
        || !value.every(id => typeof id === 'string' && roles.some(role => role.id === id))) {
        throw new Error('choose three distinct non-in-play good bluff roles');
      }
      return [...value];
    }},
  });
  await ctx.inform([demonSeat], { type: 'demonBluffs', bluffs: [...selected] });
}

export const evilInformation: SystemAbility = {
  id: 'system-evil-information',
  plan(view) {
    const participants = view.players.filter(player => player.team !== 'traveler');
    const requests = view.requests.filter(request => request.systemId === 'system-evil-information'
      && request.key === 'recognition' && request.night === view.nightNumber);
    if ((view.nightNumber !== 1 && !requests.length) || participants.length < 7) return [];
    const demons = seats(view.players, 'demon');
    const minions = seats(view.players, 'minion');
    const plans: SystemNightPlan[] = [];
    // One shared Minion Info step, followed by independent Demon Info and bluffs.
    const trigger = requests.length ? requests.map(request => request.id).join('|') : 'initial';
    const poppyDied = requests.some(request => request.sourceRole === 'poppygrower');
    if (minions.length) {
      plans.push({
        key: `recognition:${trigger}`, deliveryKey: 'recognition:minions', actorSeat: minions[0]!.seat, order: 14,
        setup: { kind: 'minionRecognition', recipientSeats: minions.map(player => player.seat) },
        run: ctx => recognition(ctx, 'minions', minions.map(player => player.seat), poppyDied),
      });
    }
    const legion = demons.filter(d => view.players.find(p => p.seat === d.seat)?.role === 'legion').map(d => d.seat);
    for (const demon of demons) {
      const recipients = legion.includes(demon.seat) ? legion : [demon.seat];
      if (recipients[0] === demon.seat) plans.push({
        key: `recognition:${trigger}`, deliveryKey: `recognition:demon:${demon.seat}`, actorSeat: demon.seat, order: 14,
        setup: { kind: 'demonRecognition', recipientSeats: recipients },
        run: ctx => recognition(ctx, 'demon', recipients, poppyDied),
      });
      if (view.nightNumber === 1 && view.allowsBluffs?.(demon.seat) !== false) plans.push({
        key: 'bluffs', actorSeat: demon.seat, order: 14,
        setup: { kind: 'demonBluffs', recipientSeats: [demon.seat] },
        run: ctx => bluffs(ctx, demon.seat),
      });
    }
    return plans;
  },
};
