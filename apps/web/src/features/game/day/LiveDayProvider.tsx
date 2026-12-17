import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { GameActionDto, GameDto, SimulationState } from '@ticktale/protocol';
import { useLive } from '../../single-player/live-storytelling/context';

type Hand = { seat: number; votes: number; useDeadVote: boolean };
type DayContext = {
  hands: Hand[];
  record(hand: Hand): void;
  undo(): void;
  busy: boolean;
  counting: boolean;
  stop(): void;
  count(all: boolean): Promise<void>;
  submit(seat: number, command: GameActionDto): Promise<void>;
};
const Context = createContext<DayContext | undefined>(undefined);
export const useLiveDay = () => useContext(Context);

export function dayBlocked(game: GameDto) {
  return !!(game.pendingDeclaration || game.pendingDeclarationReview || game.voting?.writePaused
    || game.decisions.length || game.verdict || game.phase !== 'day' || game.lifecycle !== 'running');
}

/** Keep the ordered, unacknowledged hand changes across both day tabs. */
export function LiveDayProvider({ children }: { children: ReactNode }) {
  const live = useLive()!;
  const game = live.state.snapshot.game;
  const vote = game?.voting;
  const [draft, setDraft] = useState<{ id: string; changes: Hand[] }>();
  const hands = vote && draft?.id === vote.id
    ? draft.changes.filter(hand => vote.order.indexOf(hand.seat) >= vote.cursor) : [];
  const [running, setRunning] = useState<'count' | 'submit'>();
  const locked = useRef(false);
  const stopped = useRef(false);
  const resume = useRef<string>(undefined);
  const busy = !!running || live.busy;

  useEffect(() => () => { stopped.current = true; }, []);
  useEffect(() => {
    if (!resume.current || !game || busy || dayBlocked(game)) return;
    if (vote?.id === resume.current && vote.cursor < vote.order.length) live.focus('vote');
    resume.current = undefined;
  }, [live, game, busy, vote]);

  function record(hand: Hand) {
    if (busy || !vote || vote.order.indexOf(hand.seat) < vote.cursor) return;
    setDraft({ id: vote.id, changes: [...hands, hand] });
  }

  async function run(action?: { seat: number; command: GameActionDto }, all = false) {
    if (busy || locked.current || !game || dayBlocked(game)) throw new Error('请先处理当前行动。');
    locked.current = true;
    stopped.current = false;
    setRunning(action ? 'submit' : 'count');
    let state: SimulationState = live.state;
    const canContinue = (cursor: number) => {
      const next = state.snapshot.game;
      return !stopped.current && !live.isShielded() && next && !dayBlocked(next)
        && next.dayStage === 'vote' && next.voting?.id === vote?.id && next.voting?.cursor === cursor;
    };
    try {
      if (vote) {
        // A hand raised and lowered in one draft still matters for the Butler.
        // Remove each acknowledged change before processing the next one.
        for (const change of hands) {
          if (!canContinue(vote.cursor)) break;
          const { seat, votes, useDeadVote } = change;
          state = await live.act(seat, 'vote.set', { voteId: vote.id, votes, raised: votes > 0, useDeadVote });
          setDraft(previous => previous?.id === vote.id
            ? { id: vote.id, changes: previous.changes.filter(hand => hand !== change) } : previous);
        }
      }
      if (action) {
        if (live.isShielded() || stopped.current || (vote && !canContinue(vote.cursor))) throw new Error('当前行动已变更，请重新核对。');
        state = await live.act(action.seat, 'game.command', { command: action.command });
      } else if (vote) {
        for (let cursor = vote.cursor; cursor < vote.order.length && canContinue(cursor); cursor++) {
          state = await live.act(0, 'vote.advance', { voteId: vote.id, expectedCursor: cursor });
          if (!all) break;
        }
      }
      const next = state.snapshot.game;
      if (next?.phase === 'day' && !next.verdict && !stopped.current && !live.isShielded() && dayBlocked(next)) {
        resume.current = next.voting?.id;
        live.focus('decisions');
      }
    } finally {
      locked.current = false;
      setRunning(undefined);
    }
  }
  return <Context.Provider value={{
    hands, record, busy, counting: running === 'count', stop: () => { stopped.current = true; },
    undo: () => { if (vote && !busy) setDraft({ id: vote.id, changes: hands.slice(0, -1) }); },
    count: all => run(undefined, all), submit: (seat, command) => run({ seat, command }),
  }}>{children}</Context.Provider>;
}
