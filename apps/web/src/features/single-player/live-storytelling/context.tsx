import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { AccessCode } from './AccessCode';
import type { Review } from './AfterDraw';
import { openingNotices } from './OpeningNotice';
import type { LiveUndoStep } from '@ticktale/protocol';

import { PassCards } from './PassCards';
import { notify } from '../../../shared/ui/useToast';
import { clientRequestSchema, type DrawAction, PROTOCOL_VERSION, type ClientRequest, type SimulationOperation, type SimulationState } from '@ticktale/protocol';
import type { SimulationSession } from '../session';
import { LiveDayProvider } from '../../game/day/LiveDayProvider';
import { PrivacyScreen, readPresentation, type Presentation } from './presentation';
import controlsCss from './live-controls.css?inline';
import presentationCss from './presentation.css?inline';
import undoCss from './live-undo.css?inline';

const liveStyles = [controlsCss, presentationCss, undoCss].join('\n');

type Destination = 'decisions' | 'vote' | 'settings';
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
  poolOpen: boolean;
  poolMode: import('../../game/preparation/poolRules').PoolMode;
  setPoolMode(value:import('../../game/preparation/poolRules').PoolMode):void;
  returned?:Review;
  firstNightStarted:boolean;
  opening?: Review;
  openingChoice?:number;
  confirmOpening(choice:number):void;
  openingPending:boolean;
  history?:LiveUndoStep[];
  historyVersion:number;
  startFirstNight():void;
  informed: readonly number[];
  markInformed():Promise<void>;
  poolCards?: import('../../game/preparation/poolRules').Card[];
  savePool(cards: import('../../game/preparation/poolRules').Card[]): void;
  setPoolOpen(open: boolean): void;
  passCards(cards: import('../../game/preparation/poolRules').Card[]): void;
}
const LiveContext = createContext<LiveControls | undefined>(undefined);
export const useLive = () => useContext(LiveContext);

export function LiveProvider({ session, state, children }: { session: SimulationSession; state: SimulationState; children: ReactNode }) {
  const [focusRequest, setFocus] = useState<LiveControls['focusRequest']>();
  const [busy, setBusy] = useState(false);
  const [poolOpen, setPoolOpen] = useState(false);
  const [poolMode,setPoolMode]=useState<LiveControls['poolMode']>({});
  const opening=state.liveDraw?.review;
  const scriptKey=state.liveDraft?.script?.id;
  useEffect(()=>{savePool(undefined);setPoolMode({});},[scriptKey,state.liveDraft?.seatCount]);
  const openingChoice=state.liveDraw?.choice;
  const review=openingChoice===undefined ? opening : undefined;
  const [started,startNight]=useState(false);
  const firstNightStarted=!!opening && (started || openingChoice!==undefined);
  const informed=state.liveDraw?.informed ?? [];
  const [poolCards, savePool] = useState<import('../../game/preparation/poolRules').Card[]>();
  const shownDeliveries = useRef<ReadonlySet<string>>(new Set());
  const sending = useRef(false);
  const [screen, setScreen] = useState<Presentation | null>();
  const [pending, setPending] = useState<Presentation>();
  const [unlock, setUnlock] = useState(false);
  const dealing = state.liveLocked && state.liveGrantId === 'pass';
  const locked = useRef(false);
  const shield = useCallback(() => { locked.current = true; setScreen(null); setPending(undefined); }, []);
  const isShielded = useCallback(() => locked.current || !!session.getSnapshot().state.liveLocked, [session]);
  const covered = screen !== undefined || (!!state.liveLocked && !(dealing && review));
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
  async function changePass(action:DrawAction) {
    if(sending.current)return;
    try {
      const {state:next}=await request({type:'draw',action});
      setPoolOpen(false);
      if(action.kind==='return') {
        release();
        setFocus(prev=>({tab:'settings',key:(prev?.key??0)+1}));
      }
      if(action.kind==='confirm') {
        const assigned=opening?.options.find(o=>o.key===action.choice);
        if(assigned?.assignments.every(a=>a.role==='marionette') && next.snapshot.game?.lifecycle==='ready')
          await act(0,'game.command',{command:{type:'enterNight'}});
      }
      if(next.snapshot.game?.lifecycle==='starting')setFocus(prev=>({tab:'decisions',key:(prev?.key??0)+1}));
    } catch(error) { notify(error instanceof Error ? error.message : '操作未完成，请重试。','error'); }
  }
  function present(content: Presentation) {
    locked.current = true;
    setPending(undefined);
    setScreen(content);
  }

  const read = useCallback<LiveControls['read']>(async seat =>
    readPresentation(seat, await request({ type: 'reveal', seat })), [request]);
  const openingPending=firstNightStarted && (!!review || (state.snapshot.game?.lifecycle==='ready' && !state.snapshot.game.operation));
  const rewindEntry=state.liveUndo?.find(step=>step.label==='进入首夜');
  const historyVersion=state.liveSave?.version??0;
  async function restoreOpening(step:number,expectedVersion:number) {
    if(expectedVersion!==historyVersion || sending.current || !opening || screen!==undefined)throw new Error('进度已变化，请重新选择。');
    if(step>=-2) {
      if(!review) {
        await request({type:'draw',action:{kind:'rewind'},expectedVersion});
        shownDeliveries.current=new Set();
      }
      startNight(step===-2);
    } else {
      if(rewindEntry)await request({type:'undo',step:rewindEntry.step,expectedVersion});
      await request({type:'draw',action:{kind:'informed',count:-step-3}});
    }
    setFocus(prev=>({tab:step===-1?'settings':'decisions',key:(prev?.key??0)+1}));
  }
  const controls: LiveControls = {
    state, busy, shield, isShielded, act, focusRequest, shownDeliveries, poolMode, setPoolMode,
    returned:review,opening,openingChoice,firstNightStarted,openingPending,historyVersion,history:state.liveUndo,
    confirmOpening:choice=>void changePass({kind:'confirm',choice}),
    startFirstNight:()=>{if(review && !busy){
      startNight(true);
      setFocus(prev=>({tab:'decisions',key:(prev?.key??0)+1}));
    }},
    rewindVersion: session.getSnapshot().rewindVersion,
    undo: async (step, expectedVersion) => {
      if(step<0)return restoreOpening(step,expectedVersion);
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
    poolOpen, informed,
    markInformed:()=>changePass({kind:'informed',count:informed.length+1}), setPoolOpen, savePool, poolCards,
    passCards:cards=>void changePass({kind:'begin',cards,mode:poolMode}),
    showBook: content => {
      if (!content.book || content.info || content.sessionId !== state.id || isShielded()) return;
      if (!state.livePinSet) { setPending(content); return; }
      void request({ type: 'lock' }).then(({ state: latest }) => {
        if (latest.liveLocked) present(content);
      }).catch(() => notify('无法锁定魔典，请勿交出设备。', 'error'));
    },
  };
  if(firstNightStarted && opening && (openingPending||rewindEntry)) {
    const phase='第 1 夜';
    const preparation:LiveUndoStep[]=[{step:-1,phase,label:'进入首夜',detail:'返回角色已分发的设置页'}];
    const assigned=opening.options.find(o=>o.key===openingChoice);
    if(assigned){
      const puppet=assigned.assignments.find(a=>a.role==='marionette');
      preparation.push({step:-2,phase,label:puppet?'确认提线木偶':'分配爪牙',
        detail:puppet?puppet.seat+' 号 · '+(puppet.name||'提线木偶'):assigned.assignments.map(a=>a.seat+' 号').join('、')});
      openingNotices(controls).forEach((n,i)=>{
        if(informed.includes(n.seat))preparation.push({step:-3-i,phase,label:'告知爪牙身份',
          detail:n.seat+' 号 · '+(assigned.assignments.find(a=>a.seat===n.seat)?.name||'爪牙')});
      });
    }
    controls.history=[...preparation,...(state.liveUndo??[]).filter(s=>s!==rewindEntry)];
  }
  return <LiveContext.Provider value={controls}>
    <style data-live-storytelling="">{liveStyles}</style>
    <LiveDayProvider key={controls.rewindVersion}>
      <div hidden={covered} inert={covered} style={{display:covered?'none':'contents'}}>{children}</div>
      {pending && !state.liveLocked && <AccessCode session={session} setup onCancel={() => setPending(undefined)}
        onSuccess={() => present(pending)} />}
      {covered && (unlock && state.liveLocked
        ? <AccessCode session={session} setup={false} onCancel={() => setUnlock(false)} onSuccess={release} />
        : dealing && review && screen===null ? <PrivacyScreen content={null} state={state} hide={shield} onReturn={release}/>
        : dealing ? <PassCards session={session} state={state} onReturn={() => void changePass({kind:'return'})} />
        : <PrivacyScreen content={screen ?? null} state={state} hide={shield}
            onReturn={() => state.liveLocked ? setUnlock(true) : release()} />)}
    </LiveDayProvider>
  </LiveContext.Provider>;
}
