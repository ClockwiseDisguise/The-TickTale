import type { GameActionDto } from '@ticktale/protocol';
import type { DayClaimCommand } from '../model';

export const numberSeat = (id: string | undefined): number => {
  const seat = Number(id);
  if (!id || !Number.isSafeInteger(seat) || seat < 1 || String(seat) !== id) throw new Error('请选择当前房间中的座位');
  return seat;
};

/** Same seat action for the player's own form and a storyteller recording it. */
export function dayCommand(command: DayClaimCommand, backendRole: (role: string) => string): GameActionDto {
  switch (command.type) {
    case 'slayerClaim': return { type: 'publicClaim', claim: { type: 'slayer', target: Number(command.id), intentId: command.intentId! } };
    case 'moonchildClaim': return { type: 'publicClaim', claim: { type: 'moonchild', target: Number(command.id), intentId: command.intentId! } };
    case 'publicClaim': return { type: 'publicClaim', intentId: command.intentId, claim: { type: 'statement', text: command.text ?? '' } };
    case 'privateVisit': {
      if (command.key !== 'artist' && command.key !== 'savant' && command.key !== 'fisherman' && command.key !== 'puzzlemaster' && command.key !== 'shusheng' && command.key !== 'xiziDeath') throw new Error('请选择私访能力');
      const request = command.key === 'artist'
        ? { type: 'artist', question: command.text?.trim() ?? '' }
        : command.key === 'puzzlemaster' || command.key === 'shusheng'
          ? { type: command.key, question: String(numberSeat(command.id ?? command.text?.trim())) }
          : { type: command.key };
      return { type: 'privateVisit', intentId: command.intentId ?? crypto.randomUUID(), request };
    }
    case 'customClaim': {
      const tag = command.key?.trim();
      if (!tag) throw new Error('缺少声明类型');
      if (tag === 'yishi' && !command.text) throw new Error('请选择声明在场的角色');
      const text = tag === 'yishi' ? backendRole(command.text!) : command.text ?? '';
      return { type: 'publicClaim', intentId: command.intentId ?? crypto.randomUUID(), claim: { type: 'custom', tag, text } };
    }
    case 'alsaahirClaim': {
      const guesses = command.teamGuesses ?? [];
      if (!guesses.length) throw new Error('请至少指定一名邪恶玩家');
      return {
        type: 'publicClaim',
        intentId: command.intentId ?? crypto.randomUUID(),
        claim: { type: 'teamGuess', guesses: guesses.map(g => ({ target: numberSeat(g.id), team: g.team })) },
      };
    }
    case 'damselGuess':
      return {
        type: 'publicClaim',
        intentId: command.intentId ?? crypto.randomUUID(),
        claim: { type: 'roleGuess', ability: 'damsel', guesses: [{ target: numberSeat(command.id), role: 'damsel' }] },
      };
    case 'klutzClaim': return { type: 'publicClaim', intentId: command.intentId, claim: { type: 'custom', tag: 'klutz', text: String(numberSeat(command.id)) } };
    case 'jugglerClaim': {
      const ids = command.ids ?? [], roleIds = command.roleIds ?? [];
      if (!ids.length || ids.length > 5 || ids.length !== roleIds.length) throw new Error('请完成一到五次角色猜测');
      return { type: 'publicClaim', intentId: command.intentId, claim: { type: 'roleGuess', guesses: ids.map((id, index) => ({ target: numberSeat(id), role: backendRole(roleIds[index]!) })) } };
    }
    default: throw new Error('请选择公开声明或私访。');
  }
}
