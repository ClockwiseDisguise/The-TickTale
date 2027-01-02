import { isDeepStrictEqual } from 'node:util';
import { randomUUID } from 'node:crypto';
import { clientRequestSchema, PROTOCOL_VERSION, type DrawAction, type DrawReview, type LiveDraft,
  type SimulationOperation, type SimulationResponse, type SimulationState } from '@ticktale/protocol';
import type { Card, PoolMode } from '@ticktale/protocol/preparation';
import { storyRandom } from '../story-progress.js';
import { SinglePlayerError } from '../error.js';
import type { Simulation } from '../single-player.js';
import { inspectPool, prepareBag, seatPatterns } from './bag.js';

type Receipt = { face: string; faction?: 'good' | 'evil' };
type Drawn = Receipt & { index: number; name: string; hidden: boolean };
export interface DrawProgress {
  draft: LiveDraft;
  cards: Card[];
  mode: PoolMode;
  seed: string;
  passing: boolean;
  taken: Drawn[];
  fixed?: Receipt[];
  review?: DrawReview;
  choice?: number;
  informed: number[];
}

interface Runtime {
  apply(sim: Simulation, op: SimulationOperation): Promise<SimulationResponse>;
  snapshot(sim: Simulation): Promise<SimulationState>;
}
function invalid(): never { throw new SinglePlayerError(400, 'invalid-game-setup'); }

// 只存随机源、每次点击和已发牌面。用独立随机流恢复牌袋，不消耗游戏的随机序列。
function restore(draw: DrawProgress, fabled?: string[]) {
  const pool = inspectPool(draw.draft, draw.cards, fabled, draw.mode);
  if (!pool.valid) invalid();
  const random = storyRandom(draw.seed);
  const bag = prepareBag(pool, draw.draft, n => random.int(0, n), fabled);
  for (const {index, face} of draw.taken) {
    if (bag.draw(index).face !== face) invalid();
  }
  return {pool, bag};
}

function reviewOf(draw: DrawProgress, options: Card[][], pool: ReturnType<typeof inspectPool>): DrawReview {
  const detail = (role: string, i: number) => ({role, seat: i+1, face: draw.taken[i]!.face, name: draw.taken[i]!.name});
  const {slot} = seatPatterns(options[0]!);
  const demon = options[0]!.findIndex(c => slot(c)==='demon');
  if (demon < 0) invalid();
  return {
    demon: detail(options[0]![demon]!.role, demon), puppet: pool.puppet, distribution: pool.distribution,
    options: options.map((cards, key) => {
      const assignments = cards.flatMap((c,i) => ['minion','puppet'].includes(slot(c)) ? [detail(c.role, i)] : []);
      if (!pool.typhon) return {key, assignments};
      const at = (offset: number) => (demon + offset + cards.length) % cards.length + 1;
      let left = 0;
      while (left < assignments.length && assignments.some(a => a.seat === at(-left-1))) left++;
      const start = at(-left);
      const distance = (seat: number) => (seat-start+cards.length) % cards.length;
      return {key, left, assignments: assignments.sort((a,b) => distance(a.seat)-distance(b.seat))};
    }),
  };
}

// 在原有账号队列中一次落盘。回放只执行确定了内容的改名、正式发牌和开局选择。
export async function applyDraw(sim: Simulation, action: DrawAction, runtime: Runtime): Promise<SimulationResponse> {
  const story = sim.story!;
  let state = await runtime.snapshot(sim);
  const fabled = state.snapshot.room.extras?.fabled;
  const player = (seat: number) => state.actors.find(a => a.seat === seat) ?? invalid();
  async function apply(op: SimulationOperation) {
    const response = await runtime.apply(sim, op);
    state = response.state!;
    story.append(op, state.clockNow);
  }
  const send = (type: string, fields: object) => apply({type:'request', actorId:sim.hostId,
    request: clientRequestSchema.parse({version:PROTOCOL_VERSION, kind:'request', requestId:randomUUID(), type,
      payload:{roomId:sim.roomId, ...fields}})});
  async function start(draft: LiveDraft, cards: Card[]) {
    const hermit = cards.find(c => c.role === 'hermit')?.choices?.disguise;
    const rolePresets = cards.map((c,i) => ({...c, seat:i+1, ...(c.role==='hermit' && {choices:undefined})}));
    await send('game.start', {configuration:{seatCount:draft.seatCount, script:draft.script, times:draft.times,
      reservedMinion:draft.reservedMinion, rolePresets}});
    const first = state.snapshot.game?.decisions[0];
    if (hermit && first?.roleId === 'hermit') await send('decision.answer', {decisionId:first.id, answer:hermit});
  }
  if (action.kind === 'begin') {
    const draft = story.data.draft;
    if (story.data.draw || state.snapshot.game || !draft?.script || draft.seatCount !== action.cards.length
      || state.snapshot.room.seatCount !== draft.seatCount) invalid();
    for (let seat=1; seat<=draft.seatCount; seat++) player(seat);
    const next: DrawProgress = {draft:{...draft, rolePresets:[], reservedMinion:undefined}, cards:action.cards,
      seed:randomUUID(), mode:action.mode, passing:true, taken:[], informed:[]};
    const {pool,bag} = restore(next, fabled);
    if (pool.reserve) next.draft.reservedMinion = 'marionette';
    // 戏子与赏金猎人同场时，由引擎决定被保留的邪恶镇民。只取各自的认知身份。
    if (pool.collective && action.cards.some(c => c.role==='bountyhunter')) {
      while (bag.deck.length) bag.draw(0);
      await start(next.draft, bag.choices()[0]!);
      next.fixed = [];
      for (let seat=1; seat<=draft.seatCount; seat++) {
        const {result} = await runtime.apply(sim, {type:'reveal', seat});
        const receipt = result as {seat?:number;identity?:{role:string;alignment:'good'|'evil'}} | undefined;
        if (receipt?.seat !== seat || !receipt.identity?.role || !['good','evil'].includes(receipt.identity.alignment)) invalid();
        next.fixed.push({face:receipt.identity.role, faction:receipt.identity.alignment});
      }
    }
    story.data.draw = next;
    return {state};
  }
  const active = story.data.draw;
  if (!active) invalid();
  const draw = structuredClone(active);
  const count = draw.draft.seatCount;
  const taken = draw.taken;
  function turn(show = false) {
    const last = taken.at(-1);
    const picked = !!last && !last.hidden;
    const seat = taken.length + (picked ? 0 : 1);
    const name = picked ? last.name : seat <= count ? player(seat).name : '';
    return {seat, count, name:name.replace(/\s/g,'')==='玩家'+seat?'':name, picked,
      left:count-taken.length, done:seat>count, ...(show && picked && {role:last.face, faction:last.faction})};
  }
  if (action.kind === 'confirm') {
    if (draw.passing || !draw.review || draw.choice !== undefined || state.snapshot.game) invalid();
    const {bag,pool} = restore(draw, fabled);
    const options = bag.choices();
    const selected = options[action.choice];
    const expected = reviewOf(draw, options, pool).options[action.choice];
    if (!selected || !isDeepStrictEqual(expected, draw.review.options[action.choice])) invalid();
    await start(draw.draft, selected);
    draw.choice = action.choice;
  } else if (action.kind === 'informed') {
    const plan = draw.choice === undefined ? undefined : draw.review?.options[draw.choice];
    if (!plan || state.snapshot.game?.lifecycle !== 'ready') invalid();
    const seats = plan.assignments.filter(p=>p.role!=='marionette').map(p=>p.seat).sort((a,b)=>a-b);
    if (action.count > seats.length || action.count > draw.informed.length+1) invalid();
    draw.informed = seats.slice(0, action.count);
  } else {
    if (!draw.passing) invalid();
    if (action.kind === 'return') {
      if (turn().picked) invalid();
      const restored = draw.fixed ? undefined : restore(draw, fabled);
      while (taken.length < count) {
        const index = 0;
        const card = draw.fixed?.[taken.length] ?? restored!.bag.draw(index);
        taken.push({face:card.face, index, hidden:true, name:player(taken.length+1).name});
      }
      for (const [i,card] of taken.entries()) {
        const member = player(i+1);
        if (card.name !== member.name) await apply({type:'rename', memberId:member.id, name:card.name});
        card.name = player(i+1).name;
      }
      if (restored) {
        const options = restored.bag.choices();
        if (restored.pool.typhon || restored.pool.puppet) draw.review = reviewOf(draw, options, restored.pool);
        else await start(draw.draft, options[0]!);
      }
      draw.passing = false;
    } else {
      if (action.kind === 'turn') return {state,result:turn()};
      if (action.kind === 'rewind' || turn().done || action.seat !== turn().seat) invalid();
      if (action.kind === 'pick') {
        if (turn().picked || action.index >= count-taken.length) invalid();
        const card = draw.fixed?.[taken.length] ?? restore(draw, fabled).bag.draw(action.index);
        taken.push({index:action.index, name:action.name, face:card.face, faction:card.faction, hidden:false});
      } else {
        if (!turn().picked) invalid();
        if (action.kind === 'hide') taken.at(-1)!.hidden = true;
      }
      story.data.draw = draw;
      return {state, result: turn(action.kind !== 'hide')};
    }
  }
  story.data.draw = draw;
  return {state};
}
