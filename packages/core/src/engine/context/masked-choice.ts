import type { GroupChoiceRequest } from '../../action/group-choice.js';
import type { PlayerCountRange } from '../../storyteller/decision-point.js';
import type { PlayerRef } from '../../domain/player-ref.js';
import type { CharacterRegistry } from '../../plugin/plugin-registry.js';
import type { GrantMask } from '../../plugin/grant-mask.js';

/** Describe only constraints the player can already see in the selector. */
export function maskedChoicePrompt(self: number, candidates: readonly PlayerRef[], count: PlayerCountRange,
  required: readonly number[], alive?: readonly number[]): string {
  const other = !candidates.some(p => p.seat === self);
  const living = alive && candidates.every(p => alive.includes(p.seat)) && alive.length > 0
    && candidates.length === alive.filter(seat => !other || seat !== self).length;
  const amount = (n: number) => ['', '一', '两', '三', '四', '五'][n] ?? String(n);
  const quantity = count.min === count.max || count.allowedCounts || count.max === 1 ? amount(count.max)
    : count.min === 0 ? '至多' + amount(count.max) : amount(count.min) + '至' + amount(count.max);
  return '请选择' + quantity + '名' + (other ? '除你以外的' : '') + (living ? '存活' : '') + '玩家'
    + (required.length ? '，其中须包含' + required.map(seat => seat + '号').join('、') : '')
    + (count.min === 0 ? '，也可以跳过' : '') + '。';
}

/** Wire option IDs and receipts must not encode a private operation either. */
export function maskedGroup(request: GroupChoiceRequest, role: string, policy: GrantMask) {
  const originals = new Map<number, Map<string, string>>();
  const anonymous: GroupChoiceRequest = {
    ...request, choiceContext: undefined, concealedPrompt: undefined, prompt: '请选择一项。',
    questionFor(seat) {
      const question = request.questionFor(seat);
      if (question.type === 'player') return question;
      const values = new Map<string, string>();
      originals.set(seat, values);
      return { type: 'option', options: question.options.map(({ id, label }, index) => {
        const key = 'option' + (index + 1);
        values.set(key, id);
        return { id: key, label: policy.option?.(role, id, label) ?? '选项' + (index + 1) };
      }) };
    },
  };
  return { anonymous, restore: (seat: number, value: unknown) => typeof value === 'string' ? originals.get(seat)?.get(value) : undefined };
}

/** An off-script disguise may have no legal role on this script. Expand only
 * the missing setup pool, never the owner's ordinary player-facing choices. */
export function grantSetupRoles(registry: CharacterRegistry, role: string, scriptRoles: readonly string[] | undefined,
  seats: readonly { seat: number; role: string }[], mask: string) {
  const requirement = registry.get(role)?.setup?.requirements?.find(item => item.id === 'disguise' && item.kind === 'role');
  if (!requirement) return scriptRoles;
  const pool = (scriptRoles ?? registry.all().map(item => item.id)).filter(id => id !== mask);
  if (requirement.candidates({ scriptRoles: pool, registry, seats }).length) return pool;
  return registry.all().map(item => item.id).filter(id => id !== mask);
}
