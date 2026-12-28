import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { AccessCode } from './AccessCode';
import { notify } from '../../../shared/ui/useToast';
import { clientRequestSchema, PROTOCOL_VERSION, type ClientRequest, type SimulationOperation, type SimulationState } from '@ticktale/protocol';
import type { SimulationSession } from '../session';
import { LiveDayProvider } from '../../game/day/LiveDayProvider';
import { PrivacyScreen, readPresentation, type Presentation } from './presentation';
import controlsCss from './live-controls.css?inline';
import presentationCss from './presentation.css?inline';
import undoCss from './live-undo.css?inline';

const liveStyles = [controlsCss, presentationCss, undoCss].join('\n');

type Destination = 'decisions' | 'vote';
type Answers = Extract<SimulationOperation, { type: 'group' }>['answers'];
export interface LiveControls {
  state: SimulationState;
  busy: boolean;
  rewindVersion?: number;
  shownDeliveries: { current: ReadonlySet<string> };
  undo(step: number, expectedVersion: number): Promise<void>;
  rename(memberId: string, name: string): Promise<void>;
  act(seat: number, type: ClientRequest['type'], payload: Record<string, unknown>): Promise<SimulationState>;
  finishVote(operation: Extract<SimulationOperation, { type: 'finishVote' }>): Promise<SimulationState>;
  group(answers: Answers): Promise<void>;
  focus(tab: Destination): void;
  focusRequest?: { tab: Destination; key: number };
  shield(): void;
  isShielded(): boolean;
  read(seat: number): Promise<Presentation[]>;
  showBook(content: Presentation): void;
}
const LiveContext = createContext<LiveControls | undefined>(undefined);
export const useLive = () => useContext(LiveContext);

export function LiveProvider({ session, state, children }: { session: SimulationSession; state: SimulationState; children: ReactNode }) {
  const [focusRequest, setFocus] = useState<LiveControls['focusRequest']>();
  const [busy, setBusy] = useState(false);
  const shownDeliveries = useRef<ReadonlySet<string>>(new Set());
  const sending = useRef(false);
  const [screen, setScreen] = useState<Presentation | null>();
  const [pending, setPending] = useState<Presentation>();
  const [unlock, setUnlock] = useState(false);
  const locked = useRef(false);
  const shield = useCallback(() => { locked.current = true; setScreen(null); setPending(undefined); }, []);
  const isShielded = useCallback(() => locked.current || !!session.getSnapshot().state.liveLocked, [session]);
  const covered = screen !== undefined || !!state.liveLocked;
  useEffect(() => {
    if (!screen) return;
    function revoke() {
      const { state: latest, error } = session.getSnapshot();
      if (error || !latest.liveLocked || latest.liveGrantId === 'expired'
        || (screen?.book && latest.liveGrantId !== screen.book.id)) shield();
    }
    revoke();
    const unsubscribe = session.subscribe(revoke);
    window.addEventListener('offline', shield);
    return () => { unsubscribe(); window.removeEventListener('offline', shield); };
  }, [screen, session, shield]);
  const request = useCallback(async (op: Parameters<SimulationSession['live']>[0]) => {
    if (sending.current || locked.current || session.getSnapshot().state.id !== state.id) throw new Error('当前无法提交，请返回本局重试。');
    sending.current = true;
    setBusy(true);
    try { return await session.live(op); }
    finally { sending.current = false; setBusy(false); }
  }, [session, state.id]);

  const act = useCallback<LiveControls['act']>(async (seat, type, payload) => {
    const { expectedCursor, recordBluff, ...fields } = payload;
    const command = clientRequestSchema.parse({
      version: PROTOCOL_VERSION, kind: 'request', requestId: crypto.randomUUID(), type,
      payload: { ...fields, roomId: state.snapshot.room.id },
    });
    const game = state.snapshot.game;
    const expectedStage = game?.dayStage && (type === 'game.command' || type === 'vote.set')
      ? { day: game.dayNumber, stage: game.dayStage, voteId: game.voting?.id, cursor: game.voting?.cursor } : undefined;
    return (await request(seat === 0
      ? { type: 'request', actorId: state.hostId, request: command, expectedCursor: typeof expectedCursor === 'number' ? expectedCursor : undefined }
      : { type: 'act', seat, request: command, expectedStage, ...(recordBluff === true && { recordBluff: true as const }) })).state;
  }, [request, state.hostId, state.snapshot.room.id, state.snapshot.game]);

  function release() {
    locked.current = false;
    setScreen(undefined);
    setUnlock(false);
  }
  function present(content: Presentation) {
    locked.current = true;
    setPending(undefined);
    setScreen(content);
  }

  const read = useCallback<LiveControls['read']>(async seat =>
    readPresentation(seat, await request({ type: 'reveal', seat })), [request]);
  const controls: LiveControls = {
    state, busy, shield, isShielded, act, focusRequest, shownDeliveries,
    rewindVersion: session.getSnapshot().rewindVersion,
    undo: async (step, expectedVersion) => {
      const { state: restored } = await request({ type: 'undo', step, expectedVersion });
      const game = restored.snapshot.game;
      const ballot = game?.phase === 'day' && game.dayStage !== 'chat' && !game.decisions.length && !game.pendingDeclarationReview;
      setFocus(prev => ({ tab: ballot ? 'vote' : 'decisions', key: (prev?.key ?? 0) + 1 }));
    },
    finishVote: async operation => (await request(operation)).state,
    focus: tab => setFocus(prev => ({ tab, key: (prev?.key ?? 0) + 1 })),
    rename: async (memberId, name) => { await request({ type: 'rename', memberId, name }); },
    group: async answers => { await request({ type: 'group', answers }); },
    read,
    showBook: content => {
      if (!content.book || content.info || content.sessionId !== state.id || isShielded()) return;
      if (!state.livePinSet) { setPending(content); return; }
      void request({ type: 'lock' }).then(({ state: latest }) => {
        if (latest.liveLocked) present(content);
      }).catch(() => notify('无法锁定魔典，请勿交出设备。', 'error'));
    },
  };
  return <LiveContext.Provider value={controls}>
    <style data-live-storytelling="">{liveStyles}</style>
    <LiveDayProvider key={controls.rewindVersion}>
      <div hidden={covered} inert={covered} style={{ display: covered ? 'none' : 'contents' }}>{children}</div>
      {pending && !state.liveLocked && <AccessCode session={session} setup onCancel={() => setPending(undefined)}
        onSuccess={() => present(pending)} />}
      {covered && (unlock && state.liveLocked
        ? <AccessCode session={session} setup={false} onCancel={() => setUnlock(false)} onSuccess={release} />
        : <PrivacyScreen content={screen ?? null} state={state} hide={shield}
            onReturn={() => state.liveLocked ? setUnlock(true) : release()} />)}
    </LiveDayProvider>
  </LiveContext.Provider>;
}
