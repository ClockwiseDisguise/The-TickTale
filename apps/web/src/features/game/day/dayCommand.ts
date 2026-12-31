import type { GameActionDto } from '@ticktale/protocol';
import type { DayClaimCommand, Seat } from '../model';
import { amnesiacVisitInputs } from '../amnesiac/requests';

export const privateVisitInputs = {
  artist: 'question', savant: 'none', fisherman: 'none', puzzlemaster: 'seat', shusheng: 'seat', xiziDeath: 'none',
  ...amnesiacVisitInputs,
} as const;

export const numberSeat = (id: string | undefined, seats?: readonly Seat[]): number => {
  const current = seats?.find(seat => seat.id === id);
  if (current) return current.number;
  const seat = Number(id);
  if (!id || !Number.isSafeInteger(seat) || seat < 1 || String(seat) !== id) throw new Error('请选择当前房间中的座位');
  return seat;
};

type DayCommandTranslator<K extends DayClaimCommand['type']> = (
  command: Extract<DayClaimCommand, { type: K }>,
  backendRole: (role: string) => string,
  resolveSeat: (id: string | undefined) => number,
) => GameActionDto;

type DayCommandTranslators = { [K in DayClaimCommand['type']]: DayCommandTranslator<K> };

const translators: DayCommandTranslators = {
  slayerClaim: (command, _, resolveSeat) => ({ type: 'publicClaim', claim: { type: 'slayer', target: resolveSeat(command.id), intentId: command.intentId! } }),
  moonchildClaim: (command, _, resolveSeat) => ({ type: 'publicClaim', claim: { type: 'moonchild', target: resolveSeat(command.id), intentId: command.intentId! } }),
  publicClaim: (command) => ({ type: 'publicClaim', intentId: command.intentId, claim: { type: 'statement', text: command.text ?? '' } }),
  privateVisit: (command, _, resolveSeat) => {
    if (!Object.hasOwn(privateVisitInputs, command.key)) throw new Error('请选择私访能力');
    const input = privateVisitInputs[command.key];
    const request = input === 'question'
      ? { type: command.key, question: command.text?.trim() ?? '' }
      : input === 'seat'
        ? { type: command.key, question: String(resolveSeat(command.id ?? command.text?.trim())) }
        : { type: command.key };
    return { type: 'privateVisit', intentId: command.intentId ?? crypto.randomUUID(), request };
  },
  customClaim: (command, backendRole, resolveSeat) => {
    const tag = command.key?.trim();
    if (!tag) throw new Error('缺少声明类型');
    if (tag === 'yishi' && !command.text) throw new Error('请选择声明在场的角色');
    const text = tag === 'yishi' ? backendRole(command.text!) : tag === 'psychopath' ? String(resolveSeat(command.text)) : command.text;
    return { type: 'publicClaim', intentId: command.intentId ?? crypto.randomUUID(), claim: { type: 'custom', tag, ...(text ? { text } : {}) } };
  },
  alsaahirClaim: (command, _, resolveSeat) => {
    const guesses = command.teamGuesses ?? [];
    if (!guesses.length) throw new Error('请至少指定一名邪恶玩家');
    return {
      type: 'publicClaim',
      intentId: command.intentId ?? crypto.randomUUID(),
      claim: { type: 'teamGuess', guesses: guesses.map(g => ({ target: resolveSeat(g.id), team: g.team })) },
    };
  },
  damselGuess: (command, _, resolveSeat) => ({
    type: 'publicClaim',
    intentId: command.intentId ?? crypto.randomUUID(),
    claim: { type: 'roleGuess', ability: 'damsel', guesses: [{ target: resolveSeat(command.id), role: 'damsel' }] },
  }),
  klutzClaim: (command, _, resolveSeat) => ({ type: 'publicClaim', intentId: command.intentId, claim: { type: 'custom', tag: 'klutz', text: String(resolveSeat(command.id)) } }),
  jugglerClaim: (command, backendRole, resolveSeat) => {
    const ids = command.ids ?? [], roleIds = command.roleIds ?? [];
    if (!ids.length || ids.length > 5 || ids.length !== roleIds.length) throw new Error('请完成一到五次角色猜测');
    return { type: 'publicClaim', intentId: command.intentId, claim: { type: 'roleGuess', guesses: ids.map((id, index) => ({ target: resolveSeat(id), role: backendRole(roleIds[index]!) })) } };
  },
};

/** Same seat action for the player's own form and a storyteller recording it. */
export function dayCommand(command: DayClaimCommand, backendRole: (role: string) => string, seats?: readonly Seat[]): GameActionDto {
  const translate = translators[command.type] as DayCommandTranslator<typeof command.type> | undefined;
  if (!translate) throw new Error('请选择公开声明或私访。');
  return translate(command, backendRole, id => numberSeat(id, seats));
}
