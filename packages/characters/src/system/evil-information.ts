import { chooseBluffs } from '../ability/bluffs.js';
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
  const selected = await chooseBluffs(ctx, '恶魔首夜');
  if (selected.length) await ctx.inform([demonSeat], { type: 'demonBluffs', bluffs: selected });
}

export function createEvilInformation(physicalWakes = false): SystemAbility {
  return {
    id: 'system-evil-information',
    plan(view) {
      // 到达互认时段后，只有新请求能安排互认，且不再发放开局伪装。
      const order = 14;
      const initial = view.nightNumber === 1 && (!view.refresh || view.refresh.currentOrder < order);
      const requests = (view.refresh?.newRequests ?? view.requests).filter(request => request.systemId === 'system-evil-information'
        && request.key === 'recognition' && request.night === view.nightNumber);
      if (!initial && !requests.length) return [];
      const participants = view.players.filter(player => player.team !== 'traveler');
      if (participants.length < 7 && !view.recognizeSmallGames) return [];
      const demons = seats(view.players, 'demon');
      // 提线木偶不随其他爪牙睁眼。恶魔看到的名单仍由 recognition 单独投影。
      const minions = seats(physicalWakes ? view.players.filter(player => player.role !== 'marionette') : view.players, 'minion');
      const plans: SystemNightPlan[] = [];
      // One shared Minion Info step, followed by independent Demon Info and bluffs.
      const trigger = requests.length ? requests.map(request => request.id).join('|') : 'initial';
      const poppyDied = requests.some(request => request.sourceRole === 'poppygrower');
      if (minions.length) {
        plans.push({
          key: `recognition:${trigger}`, deliveryKey: 'recognition:minions', actorSeat: minions[0]!.seat, order,
          setup: { kind: 'minionRecognition', recipientSeats: minions.map(player => player.seat) },
          run: ctx => recognition(ctx, 'minions', minions.map(player => player.seat), poppyDied),
        });
      }
      const legion = demons.filter(d => view.players.find(p => p.seat === d.seat)?.role === 'legion').map(d => d.seat);
      for (const demon of demons) {
        if (view.players.find(p => p.seat === demon.seat)?.role === 'taowu') continue;
        const recipients = legion.includes(demon.seat) ? legion : [demon.seat];
        if (recipients[0] === demon.seat) plans.push({
          key: `recognition:${trigger}`, deliveryKey: `recognition:demon:${demon.seat}`, actorSeat: demon.seat, order,
          setup: { kind: 'demonRecognition', recipientSeats: recipients },
          run: ctx => recognition(ctx, 'demon', recipients, poppyDied),
        });
        if (initial && view.allowsBluffs?.(demon.seat) !== false) plans.push({
          key: 'bluffs', actorSeat: demon.seat, order,
          setup: { kind: 'demonBluffs', recipientSeats: [demon.seat] },
          run: ctx => bluffs(ctx, demon.seat),
        });
      }
      return plans;
    },
  };
}
export const evilInformation = createEvilInformation();
