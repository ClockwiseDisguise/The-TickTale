import type { PlayerRef } from '../perception/player-ref.js';
import type { LearnQuery } from '../plugin/plugin-context.js';
import type { PairInformationForm, QuestionSchema } from './decision-point.js';
import { FakeInfoError, validateFakeInfo } from './fake-info.js';

/** 前后端共用表单只包含数据；此校验器始终留在服务端。 */
export function pairInformationSchema(
  form: PairInformationForm,
  players: readonly PlayerRef[],
): QuestionSchema<LearnQuery> {
  return {
    parse(value): LearnQuery {
      const info = validateFakeInfo(value);
      if (form.allowNone && form.noneType && info.type === form.noneType) {
        return { type: form.noneType };
      }
      if (info.type !== 'twoPlayersOneRole' || !Array.isArray(info.players) || info.players.length !== 2 || typeof info.role !== 'string') {
        throw new FakeInfoError('information must select two players and one allowed role');
      }
      const picked = info.players.map((entry: unknown) => {
        const seat = typeof entry === 'object' && entry !== null && 'seat' in entry ? entry.seat : undefined;
        const player = players.find(candidate => candidate.seat === seat);
        if (!player) throw new FakeInfoError('information contains an unknown player');
        return { seat: player.seat, alive: player.alive };
      });
      const [first, second] = picked as [PlayerRef, PlayerRef];
      const allowed = form.pairs.find(pair =>
        (pair.first === first.seat && pair.second === second.seat) ||
        (pair.first === second.seat && pair.second === first.seat));
      if (first.seat === second.seat || !allowed?.roles.includes(info.role)) {
        throw new FakeInfoError('player and role combination is not allowed');
      }
      return { type: 'twoPlayersOneRole', players: [first, second], role: info.role };
    },
  };
}
