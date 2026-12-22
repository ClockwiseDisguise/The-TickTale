// @vitest-environment jsdom
import { mockDialogMethods } from '../fixtures/dialog';
import { mockResizeObserver } from '../fixtures/browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { GameRoom } from '../../src/features/game/GameRoom';
import type { RoomSnapshot } from '../../src/features/game/model';
import { hostSnapshot, playerSnapshot, room, snapshotStore, targetAction } from '../fixtures/snapshots';
import { journalEntry } from '../fixtures/journal';
import { DeclarationFlowDialog } from '../../src/features/game/day/DeclarationFlowDialog';
import { useDeclarationPresentation } from '../../src/features/game/day/useDeclarationPresentation';
import { DeclarationReviewDialog } from '../../src/features/game/day/DeclarationReviewDialog';

describe('declaration review and publication', () => {
  const first = { actor: 2, target: 3, ability: 'slayer' as const, intentId: 'first-claim' };
  const second = { actor: 4, target: 5, ability: 'slayer' as const, intentId: 'second-claim' };
  const resolved = { ...first, text: '没有发生任何事' };
  const publicTitle = '公开声明';
  const adjudicate = '确认射击';
  const day = playerSnapshot({ phase: 'day', gameId: 'declaration-game' });

  beforeEach(() => {
    sessionStorage.clear();
    mockResizeObserver();
    mockDialogMethods();
  });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  function openRoom(initial: RoomSnapshot) {
    const store = snapshotStore(initial);
    const props = { room: { ...room, viewer: initial.viewer }, adapterFactory: () => store.adapter, onLeave() {}, onProfile() {} };
    const mount = () => render(<GameRoom {...props} />);
    const view = mount();
    return { ...store, view, mount, update: (next: RoomSnapshot) => act(() => store.replace(next)) };
  }
  function dialog() { return screen.getByRole('dialog', { name: publicTitle }); }
  function canContinue() {
    const button = within(dialog()).queryByRole<HTMLButtonElement>('button', { name: '继续' });
    return !!button && !button.disabled;
  }
  function next() { fireEvent.click(within(dialog()).getByRole('button', { name: '继续' })); }
  function openDecisionDeck() {
    fireEvent.click(screen.getByRole('tab', { name: '能力决策' }));
    return screen.getByRole('region', { name: '说书人白天决策队列' });
  }
  it('action cards reveal a declaration only when the server publishes the result and scope receipts by actor', () => {
    const publication={id:'shared-intent',actor:1,stage:'revealing' as const,claim:{type:'statement' as const,text:'三号是恶魔。'},startedAt:0,revealAt:2250};
    const props={snapshot:day,send:()=>true,now:10000,onContinue:()=>{}};
    const view=render(<DeclarationFlowDialog {...props} presentation={publication} />);
    expect(screen.getByText('正在同步结果…')).toBeTruthy();expect(screen.queryByRole('button',{name:'继续'})).toBeNull();
    const revealed={...publication,stage:'revealed' as const,resultText:'本次声明已公开。'};
    view.rerender(<DeclarationFlowDialog {...props} presentation={revealed} />);expect(screen.getByText(revealed.resultText)).toBeTruthy();
    const hook=renderHook(({snapshot})=>useDeclarationPresentation(snapshot,'same-id-actors'),{initialProps:{snapshot:playerSnapshot({declarationPresentation:revealed})}});
    act(()=>hook.result.current.acknowledge());expect(hook.result.current.presentation).toBeUndefined();
    hook.rerender({snapshot:playerSnapshot({declarationPresentation:{...revealed,actor:2}})});
    expect(hook.result.current.presentation?.actor).toBe(2);
  });

  it('privately selects registration during review and approves the same plan exactly once', () => {
    const actual = {seat:3,role:'recluse',team:'outsider' as const,alignment:'good' as const};
    const demon = {...actual,role:'imp',team:'demon' as const,alignment:'evil' as const};
    const plan = {id:'review-plan',revision:2,authorityRevision:'authority',queries:[{id:'query',targetSeat:3,reading:'role' as const,actual,candidates:[actual,demon],scope:{queryId:'query',authorityRevision:'authority',actionId:'reserved-action',askerSeat:2,targetSeat:3,reading:'role' as const}}]};
    const review = {id:'review',actor:2,day:1,claim:{type:'slayer' as const,target:3,intentId:'review'}};
    const snapshot = hostSnapshot({phase:'day',pendingDeclarationReview:review,declarationReviewDetails:{id:'review',actor:2,day:1,stage:'review',actualRole:'slayer',alive:true,drunk:false,poisoned:false,remaining:1,eligible:true,registrationPlan:plan}});
    const send=vi.fn(()=>true);
    const view=render(<DeclarationReviewDialog snapshot={snapshot} review={review} send={send} onContinue={()=>{}} />);
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.getByRole('button', { name: '射杀失败' })).toBeTruthy();
    expect(send).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button',{name:'射杀成功'}));
    expect(send).toHaveBeenCalledExactlyOnceWith({type:'reviewDeclaration',id:'review',actorId:'2',value:1,yes:true,registration:{planId:'review-plan',revision:2,authorityRevision:'authority',choices:[{queryId:'query',identity:demon}]}});
    view.rerender(<DeclarationReviewDialog snapshot={{...snapshot,declarationReviewDetails:{...snapshot.declarationReviewDetails!,stage:'settling'}}} send={send} onContinue={()=>{}} />);
    expect(screen.queryByRole('button',{name:'射杀成功'})).toBeNull();
    expect(screen.getByRole('status').textContent).toBe('等待声明结果');
  });

  it('keeps true state and registration plans out of the author review UI', () => {
    const review={id:'author-review',actor:1,day:1,claim:{type:'slayer' as const,target:3,intentId:'author-review'}};
    const snapshot=playerSnapshot({phase:'day',pendingDeclarationReview:review,declarationReviewDetails:{id:'author-review',actor:1,day:1,stage:'review',actualRole:'imp',alive:true,drunk:false,poisoned:true,eligible:false}});
    render(<DeclarationReviewDialog snapshot={snapshot} review={review} send={()=>true} onContinue={()=>{}} />);
    expect(screen.getByText('请等说书人确认你的声明。')).toBeTruthy();
    expect(screen.queryByText(/真实角色|中毒|登记依据|当前不符合/)).toBeNull();
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.queryByRole('button',{name:'射杀成功'})).toBeNull();
  });

  it('handles downstream role choices privately in the daytime decision card', () => {
    const base=targetAction('Mayor');
    const action={...base,id:'private-ruling',stage:'choose' as const,actorId:'s2',eligibleRoles:['Imp','Poisoner'],eligiblePlayers:[],roleCount:1,targetCount:0,
      decision:{...base.decision!,id:'private-ruling',kind:'storyteller' as const,type:'chooseRole' as const,actorSeat:2,ownerSeat:undefined,min:1,max:1,roles:['imp','poisoner'],candidates:[]}};
    const state=hostSnapshot({phase:'day',paused:true,queue:[action],declarationReviewDetails:{id:'private-declaration',actor:2,day:1,stage:'settling',actualRole:'slayer',alive:true,drunk:false,poisoned:false}});
    const game=openRoom(state);
    expect(screen.queryByRole('dialog',{name:'白天决策'})).toBeNull();
    const deck=openDecisionDeck();
    expect(within(deck).queryByRole('button',{name:'射杀成功'})).toBeNull();
    fireEvent.click(within(deck).getByRole('button',{name:'选择 1 个角色'}));
    fireEvent.click(screen.getByRole('button',{name:/^小恶魔：/}));
    fireEvent.click(within(deck).getByRole('button',{name:'确认行动'}));
    expect(game.commands.filter(command=>command.type!=='tick')).toEqual([{type:'submitAction',actionId:'private-ruling',roleIds:['Imp']}]);
    expect(within(deck).queryByRole('button',{name:'继续'})).toBeNull();
    expect(screen.queryByRole('dialog',{name:publicTitle})).toBeNull();
  });

  it('locks every player in the public claim until the matching result arrives and the player continues', () => {
    const state = { ...day, seats: day.seats.map(seat => seat.number === first.actor ? { ...seat, name: '阿青', revealedRole: 'Imp' } : seat) };
    const game = openRoom(state);
    const staticTab = screen.getByRole<HTMLButtonElement>('tab', { name: '剧本信息' });
    const actionTab = screen.getByRole<HTMLButtonElement>('tab', { name: '全局日志' });
    game.update({ ...state, paused: true, pendingDeclaration: first });
    expect(dialog().textContent).toMatch(/玩家\s*2号 阿青\s*声明他是/);
    expect(dialog().querySelector('.game-seat img[src$="/Slayer.webp"]')).toBeTruthy();
    expect(dialog().textContent).not.toMatch(/真实角色|小恶魔|剩余次数/);
    expect(dialog().querySelector('img[src$="/Imp.webp"]')).toBeNull();
    expect(within(dialog()).queryByRole('button', { name: adjudicate })).toBeNull();
    expect(within(dialog()).queryByRole('button', { name: '关闭弹窗' })).toBeNull();
    expect(canContinue()).toBe(false);
    expect(fireEvent(dialog(), new Event('cancel', { cancelable: true }))).toBe(false);
    fireEvent.click(dialog(), { clientX: -10, clientY: -10 });
    expect(dialog()).toBeTruthy();
    for (const tab of [staticTab, actionTab]) {
      expect(tab.disabled || !!tab.closest('[inert]')).toBe(true);
    }
    game.update({ ...state, pendingDeclaration: first, declarationResult: { ...resolved, actor: 4 } });
    expect(canContinue()).toBe(false);
    game.update({ ...state, pendingDeclaration: first, declarationResult: { ...resolved, intentId: 'another-claim' } });
    expect(canContinue()).toBe(false);
    game.update({ ...state, journal: [] });
    expect(canContinue()).toBe(false);
    game.update({ ...state, declarationResult: resolved });
    expect(within(dialog()).getByText(/没有发生任何事/)).toBeTruthy();
    expect(canContinue()).toBe(true);
  });

  it('shows a missed result, remembers acknowledgement on refresh and opens the next distinct claim', () => {
    const ended = { ...day, declarationResult: resolved };
    const game = openRoom(ended);
    expect(within(dialog()).getByText(/没有发生任何事/)).toBeTruthy();
    next();
    expect(screen.queryByRole('dialog', { name: publicTitle })).toBeNull();
    game.update({ ...day, pendingDeclaration: first });
    expect(screen.queryByRole('dialog', { name: publicTitle })).toBeNull();
    game.update({ ...ended, journal: [] });
    expect(screen.queryByRole('dialog', { name: publicTitle })).toBeNull();
    game.view.unmount();
    game.mount();
    expect(screen.queryByRole('dialog', { name: publicTitle })).toBeNull();
    game.update({ ...ended, pendingDeclaration: { ...second, intentId: first.intentId } });
    expect(dialog().textContent).toContain('玩家4');
    expect(canContinue()).toBe(false);
  });

  it('queues consecutive declarations and keeps their results attached to the correct actor', () => {
    const game = openRoom({ ...day, pendingDeclaration: first });
    game.update({ ...day, declarationResult: resolved, pendingDeclaration: second });
    game.update({ ...day, declarationResult: { ...second, text: '5号玩家死亡' } });
    expect(dialog().textContent).toContain('玩家2');
    expect(dialog().textContent).toContain(resolved.text);
    expect(dialog().textContent).not.toContain('5号玩家死亡');
    next();
    expect(dialog().textContent).toContain('玩家4');
    expect(dialog().textContent).toContain('5号玩家死亡');
    next();
    expect(screen.queryByRole('dialog', { name: publicTitle })).toBeNull();
    const tab = screen.getByRole('tab', { name: '剧本信息' });
    fireEvent.click(tab);
    expect(tab.getAttribute('aria-selected')).toBe('true');
  });

  it('keeps acknowledgement private to the viewer when simulation identities share session storage', () => {
    const state = { ...day, declarationResult: resolved };
    const game = openRoom(state);
    next();
    game.view.unmount();
    const otherRoom = { ...room, viewer: 'player' as const, profile: { ...room.profile, id: 'other-player' } };
    const other = snapshotStore({ ...state, selfSeatId: 's4' });
    render(<GameRoom room={otherRoom} adapterFactory={() => other.adapter} onLeave={() => {}} onProfile={() => {}} />);
    expect(dialog().textContent).toContain(resolved.text);
    next();
    expect(screen.queryByRole('dialog', { name: publicTitle })).toBeNull();
  });

  it('recovers a missed result from the public journal when a newer result overtakes it', () => {
    const game = openRoom({ ...day, pendingDeclaration: first });
    game.update({ ...day, declarationResult: { ...second, text: '5号玩家死亡' } });
    expect(canContinue()).toBe(false);
    game.update({ ...day, declarationResult: { ...second, text: '5号玩家死亡' }, journal: [
      journalEntry(1, { type: 'declaration.resolved', ...first, died: false }, { phase: 'day' }),
    ] });
    expect(dialog().textContent).toContain(resolved.text);
    next();
    expect(dialog().textContent).toContain('5号玩家死亡');
  });

  it('lets the storyteller retry a failed decision-card ruling and waits for the published result', async () => {
    const base = targetAction('Slayer');
    const action = { ...base, id: 'ruling', stage: 'decision' as const, actorId: 's2',
      decision: { ...base.decision!, id: 'ruling', roleId: 'slayer', actorSeat: first.actor, ownerSeat: undefined,
        kind: 'storyteller' as const, type: 'confirmation' as const, reference: {
          ability: 'slayer', actor: first.actor, target: first.target, role: 'imp', remaining: 0, alive: true,
        } } };
    const state = hostSnapshot({ phase: 'day', paused: true, gameId: day.gameId, pendingDeclaration: first, queue: [action] });
    const game = openRoom(state);
    const send = vi.spyOn(game.adapter, 'dispatch').mockImplementationOnce(() => {
      game.replace({ ...state, network: { ...state.network, error: '裁定发送失败' } });
      return Promise.reject(new Error('裁定发送失败'));
    }).mockResolvedValue(undefined);
    expect(screen.queryByRole('dialog', { name: publicTitle })).toBeNull();
    const deck = openDecisionDeck();
    fireEvent.click(within(deck).getByRole('button', { name: adjudicate }));
    await act(async () => {});
    await waitFor(() => expect(within(deck).getByRole<HTMLButtonElement>('button', { name: adjudicate }).disabled).toBe(false));
    expect(screen.getByRole('alert').textContent).toContain('裁定发送失败');
    expect(screen.queryByRole('button', { name: '继续' })).toBeNull();
    fireEvent.click(within(deck).getByRole('button', { name: adjudicate }));
    await waitFor(() => expect(send.mock.calls.filter(([command]) => command.type === 'answer')).toEqual([
      [{ type: 'answer', actionId: 'ruling', answer: { confirmed: true } }],
      [{ type: 'answer', actionId: 'ruling', answer: { confirmed: true } }],
    ]));
    expect(within(deck).queryByRole('button', { name: adjudicate })).toBeNull();
    expect(within(deck).getByText('正在提交…')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '继续' })).toBeNull();
    expect(screen.queryByRole('dialog', { name: publicTitle })).toBeNull();
    game.update({ ...state, paused: false, pendingDeclaration: undefined, declarationResult: resolved, queue: [] });
    expect(dialog().textContent).toContain(resolved.text);
    expect(canContinue()).toBe(true);
    next();
    expect(screen.queryByRole('dialog', { name: publicTitle })).toBeNull();
  });

  it('keeps role selection local until the storyteller submits the daytime decision card', () => {
    const base = targetAction('Mayor');
    const action = { ...base, id: 'role-ruling', actorId: 's2', stage: 'choose' as const,
      eligibleRoles: ['Librarian', 'Imp'], eligiblePlayers: [], roleCount: 1, targetCount: 0,
      decision: { ...base.decision!, id: 'role-ruling', kind: 'storyteller' as const, type: 'chooseRole' as const,
        actorSeat: first.actor, ownerSeat: undefined, min: 1, max: 1, roles: ['librarian', 'imp'], candidates: [] } };
    const game = openRoom(hostSnapshot({ phase: 'day', paused: true, gameId: day.gameId, pendingDeclaration: first, queue: [action] }));
    expect(screen.queryByRole('dialog', { name: publicTitle })).toBeNull();
    const deck = openDecisionDeck();
    const choice = within(deck).getByRole('button', { name: '选择 1 个角色' });
    fireEvent.click(choice);
    const submit = within(deck).getByRole<HTMLButtonElement>('button', { name: '确认行动' });
    expect(submit.disabled).toBe(true);
    expect(screen.queryByRole('button', { name: '确定' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^小恶魔：/ }));
    expect(choice.textContent).toContain('小恶魔');
    expect(submit.disabled).toBe(false);
    expect(game.commands.filter(command => command.type !== 'tick')).toEqual([]);
    fireEvent.click(submit);
    expect(game.commands.filter(command => command.type !== 'tick')).toEqual([
      { type: 'submitAction', actionId: 'role-ruling', roleIds: ['Imp'] },
    ]);
    expect(within(deck).queryByRole('button', { name: '取消' })).toBeNull();
    expect(screen.queryByRole('button', { name: '继续' })).toBeNull();
    expect(screen.queryByRole('dialog', { name: publicTitle })).toBeNull();
  });
});

describe('public team guesses', () => {
  afterEach(cleanup);
  beforeEach(mockDialogMethods);

  it.each(['revealing', 'revealed'] as const)('shows the public guessed roster during %s without adding an action entry', stage => {
    const presentation = { id: 'team-guess', actor: 1, claim: { type: 'teamGuess' as const, guesses: [
      { target: 2, team: 'minion' as const }, { target: 3, team: 'demon' as const },
    ] }, startedAt: 0, revealAt: 2250, ...stage === 'revealing'
      ? { stage: 'revealing' as const } : { stage: 'revealed' as const, resultText: '声明已公开' } };
    render(<DeclarationFlowDialog snapshot={playerSnapshot({ phase: 'day' })} presentation={presentation}
      send={() => true} now={1000} onContinue={() => {}} />);
    expect(screen.getAllByRole('listitem').map(item => item.textContent)).toEqual([
      expect.stringMatching(/2号.*爪牙/), expect.stringMatching(/3号.*恶魔/),
    ]);
  });
});
