import type { PlayerRef } from '@ticktale/core';
import type { GameInformation } from '@ticktale/core';
import type { PairInformationForm, QuestionSchema } from '@ticktale/core';
import { FakeInfoError, validateFakeInfo } from './fake-info.js';
/** 前后端共用表单只包含数据；此校验器始终留在服务端。 */
export function pairInformationSchema(form: PairInformationForm, players: readonly PlayerRef[]): QuestionSchema<GameInformation> {
  return {
    parse(value): GameInformation {
      const info = validateFakeInfo(value);
      if (form.allowNone && form.noneType && info.type === form.noneType) {
        return info;
      }
      if (info.type !== 'twoPlayersOneRole' || !Array.isArray(info.players) || info.players.length !== 2 || typeof info.role !== 'string') {
        throw new FakeInfoError('information must select two players and one allowed role');
      }
      const picked = info.players.map((entry: unknown) => {
        const seat = typeof entry === 'object' && entry !== null && 'seat' in entry ? entry.seat : undefined;
        const player = players.find(candidate => candidate.seat === seat);
        if (!player)
          throw new FakeInfoError('information contains an unknown player');
        return {
          seat: player.seat
        };
      });
      const [first, second] = picked as [
        {
          seat: number;
        },
        {
          seat: number;
        }
      ];
      const allowed = form.pairs.find(pair => (pair.first === first.seat && pair.second === second.seat) ||
        (pair.first === second.seat && pair.second === first.seat));
      if (first.seat === second.seat || !allowed?.roles.includes(info.role)) {
        throw new FakeInfoError('player and role combination is not allowed');
      }
      return {
        type: 'twoPlayersOneRole', players: [first, second], role: info.role
      };
    },
  };
}
