import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { GameActionDto, GameDto, SimulationState } from '@ticktale/protocol';
import { useLive } from '../../single-player/live-storytelling/context';

type Hand = { seat: number; votes: number; useDeadVote: boolean };
type DayContext = {
  hands: Hand[];
  speaker?: string;
  setSpeaker(id?: string): void;
  record(hand: Hand): void;
  undo(): void;
  busy: boolean;
  counting: boolean;
  count(): Promise<void>;
  submit(seat: number, command: GameActionDto): Promise<void>;
};
const Context = createContext<DayContext | undefined>(undefined);
export const useLiveDay = () => useContext(Context);

export function dayBlocked(game: GameDto) {
  return !!(game.pendingDeclaration || game.pendingDeclarationReview || game.declarationReviewDetails || game.voting?.writePaused
    || game.decisions.length || game.verdict || game.phase !== 'day' || game.lifecycle !== 'running');
}

/** Declarations lock writes but keep the underlying deck and ballot mounted. */
export function dayPanelBlocked(game: GameDto) {
  return dayBlocked(game) && !game.pendingDeclarationReview && !game.declarationReviewDetails;
}

/** Keep the ordered, unacknowledged hand changes across both day tabs. */
export function LiveDayProvider({ children }: { children: ReactNode }) {
  const live = useLive()!;
  const game = live.state.snapshot.game;
  const vote = game?.voting;
  const [speaker, setSpeaker] = useState<string>();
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

  async function run(action?: { seat: number; command: GameActionDto }) {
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
      if (vote && action) {
        // 插入声明前先提交已发生的举手，但不推进计票。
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
        const recordBluff = !!speaker && !vote && action.command.type === 'publicClaim';
        state = await live.act(action.seat, 'game.command', { command: action.command, recordBluff });
      } else if (vote && canContinue(vote.cursor)) {
        state = await live.finishVote({ type: 'finishVote', voteId: vote.id, expectedCursor: vote.cursor, changes: hands });
        setDraft(previous => previous?.id === vote.id ? undefined : previous);
      }
      const next = state.snapshot.game;
      if (action?.command.type !== 'publicClaim' && next?.phase === 'day' && !next.verdict
        && !stopped.current && !live.isShielded() && dayBlocked(next)) {
        resume.current = next.voting?.id;
        live.focus('decisions');
      }
    } finally {
      locked.current = false;
      setRunning(undefined);
    }
  }
  return <Context.Provider value={{
    hands, record, speaker, setSpeaker, busy, counting: running === 'count',
    undo: () => { if (vote && !busy) setDraft({ id: vote.id, changes: hands.slice(0, -1) }); },
    count: () => run(), submit: (seat, command) => run({ seat, command }),
  }}>{children}</Context.Provider>;
}
