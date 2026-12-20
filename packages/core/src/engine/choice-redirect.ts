import type { PlayerRef } from '../domain/player-ref.js';
import type { CharacterHooks } from '../plugin/hooks.js';
import type { PluginContext } from '../plugin/plugin-context.js';

interface RedirectSource {
  readonly source: PluginContext;
  readonly propose: NonNullable<CharacterHooks['onRedirectChoice']>;
}

/** The accepted choice stays in the player's journal. Only effects see this result. */
export async function redirectChoice(ctx: PluginContext, original: readonly PlayerRef[],
  sources: readonly RedirectSource[], choiceSeq: number, purpose?: string, chooser: PlayerRef = ctx.self): Promise<readonly PlayerRef[]> {
  const effective = [...original];
  for (const [index, target] of original.entries()) {
    const proposals = sources.flatMap(({ source, propose }) => {
      if (!source.ability.active || source.ability.mode !== 'actual' || source.ability.impaired) return [];
      const offer = propose(source, { target, chooser });
      if (!offer || purpose && ctx.interactions.preventsChoiceRedirect(purpose, source.ability.role)) return [];
      const candidates = offer.candidates.filter(p => !effective.some(t => t.seat === p.seat)
        && !original.some(t => t.seat === p.seat)).map(({seat, alive}) => ({seat, alive}));
      return candidates.length ? [{ source, offer, candidates }] : [];
    });
    if (!proposals.length) continue;
    let selected = proposals[0]!;
    const prompt = chooser.seat + ' 号选择了 ' + target.seat + ' 号。';
    if (proposals.length > 1) {
      const seats = [...new Map(proposals.map(({ source }) => [source.self.seat, { seat: source.self.seat, alive: source.self.alive }])).values()];
      const optional = proposals.every(p => p.offer.optional);
      const [owner] = seats.length === 1 ? seats : await ctx.storyteller.decide({
        type: 'choosePlayer', candidates: seats, count: { min: optional ? 0 : 1, max: 1 },
        prompt: prompt + '请选择本次生效的转移来源。' });
      if (!owner) continue;
      selected = proposals.find(p => p.source.self.seat === owner.seat)!;
    }
    const { source, offer, candidates } = selected;
    const mayPass = !!offer.optional && proposals.length === 1;
    const [replacement] = candidates.length === 1 && !mayPass ? candidates : await ctx.storyteller.decide({
      type: 'choosePlayer', candidates, count: { min: mayPass ? 0 : 1, max: 1 },
      prompt: prompt + '请指定替代目标。' + (mayPass ? '可留空不转移。' : '') });
    if (!replacement) continue;
    effective[index] = replacement;
    await offer.accept?.();
    ctx.action.rule({ type: 'rule.applied', rule: 'choiceRedirected', targetSeat: target.seat,
      redirect: { choiceSeq, chooserSeat: chooser.seat, seat: replacement.seat, sourceSeat: source.self.seat, sourceRole: source.ability.role } });
  }
  return effective;
}
