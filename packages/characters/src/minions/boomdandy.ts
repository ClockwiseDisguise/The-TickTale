import type {PluginContext} from '@ticktale/core';
import {defineCharacter} from '../define-character.js';
import {impaired} from '../ability/ability.js';

async function explode(ctx: PluginContext): Promise<void> {
  if (ctx.state.boomdandyArmed !== true || ctx.state.boomdandyExploded === true) return;
  await ctx.update(d => { d.state.boomdandyExploded = true; });
  const living = ctx.players.filter(p => p.alive);
  const demons = ctx.demons().filter(p => p.alive);
  const retainedDemon = demons.length === 1 ? demons[0] : undefined;
  const fixed = new Set(retainedDemon ? [retainedDemon.seat] : []);
  const count = Math.min(Math.max(0, 3 - fixed.size), living.filter(p => !fixed.has(p.seat)).length);
  const selected = count ? await ctx.storyteller.decide({type: 'choosePlayer',
    ...(demons.length > 1 ? {atLeastOneOf: demons.map(p => p.seat)} : {}),
    prompt: demons.length > 1 ? `请选择 ${count} 名幸存者，至少保留一名恶魔。`
      : retainedDemon ? '恶魔已保留，请选择其余幸存者。' : '请选择幸存者。',
    candidates: living.filter(p => !fixed.has(p.seat)), count: {min: count, max: count}}) : [];
  const survivors = new Set([...fixed, ...selected.map(p => p.seat)]);
  // The explosion and the later vote are distinct causes of death.
  await ctx.action.run('explosion', async () => {
    for (const player of living) if (!survivors.has(player.seat)) {
      const outcome = await ctx.kill(player);
      for (const died of outcome.actuallyDied) await ctx.announceLife(died);
    }
    ctx.action.resolve({ outcome: 'effective' });
  });
  const candidates = ctx.players.filter(p => p.alive);
  await ctx.announce('炸弹人倒数开始：所有玩家可指向一名存活玩家，截止前可改指。');
  const answers = await ctx.collectChoices({seats: ctx.players.map(p => p.seat), mode: 'parallel', visibility: 'public', timeoutMs: 10_000,
    mutableUntilDeadline: true, choiceContext: '倒数指认', prompt: '请选择一名存活玩家。', questionFor: () => ({type: 'player', candidates})});
  const counts = new Map<number, number>();
  for (const seat of answers.values()) if (typeof seat === 'number') counts.set(seat, (counts.get(seat) ?? 0) + 1);
  const maximum = Math.max(0, ...counts.values());
  const most = [...counts].filter(([, count]) => count === maximum);
  if (most.length === 1) {
    const target = ctx.players.find(p => p.seat === most[0]![0]);
    if (target) { const outcome = await ctx.kill(target); for (const died of outcome.actuallyDied) await ctx.announceLife(died); }
  }
}

export const boomdandy = defineCharacter('boomdandy', '炸弹人', {team: 'minion', hooks: {
  onExecutionCommitted: async (ctx, event) => {
    if (event.player.seat === ctx.self.seat && ctx.ability.active && !impaired(ctx)) await ctx.update(d => { d.state.boomdandyArmed = true; });
  },
  onDeath: async (ctx, event) => { if (event.tags.includes('execution')) await explode(ctx); },
  onExecution: async (ctx, event) => { if (event.player.seat === ctx.self.seat) await explode(ctx); },
  onRevived: async ctx => { await ctx.update(d => { delete d.state.boomdandyArmed; delete d.state.boomdandyExploded; }); },
  onAbilityLost: async (ctx, event) => { if (event.reason === 'roleChange') await ctx.update(d => { delete d.state.boomdandyArmed; delete d.state.boomdandyExploded; }); },
}});
