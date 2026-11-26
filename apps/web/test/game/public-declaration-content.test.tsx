// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { PublicDeclarationDialog } from '../../src/features/game/day/PublicDeclarationDialog';
import type { BeginSelection } from '../../src/features/game/selection/types';
import { hostSnapshot, playerSnapshot, targetAction } from '../fixtures/snapshots';

beforeEach(() => {
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable:true, value() { this.setAttribute('open', ''); } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable:true, value() { this.removeAttribute('open'); } });
});
afterEach(cleanup);
const declaration = { actor:1, target:3, ability:'slayer' as const, intentId:'intent-1' };

it('offers manual takeover when automatic storytelling stalls and never advances the public ceremony', () => {
  const snapshot = hostSnapshot({ phase:'day', pendingDeclaration:declaration,
    storytellerControl:{mode:'automated',version:1,available:true,status:'failed'} });
  const send=vi.fn(()=>true),onContinue=vi.fn();
  render(<PublicDeclarationDialog snapshot={snapshot} declaration={declaration} send={send} begin={()=>{}} now={0} onContinue={onContinue}/>);
  const dialog=screen.getByRole('dialog',{name:'发生公开声明！'});
  fireEvent.click(within(dialog).getByRole('button',{name:'切换人工处理'}));
  expect(send).toHaveBeenCalledExactlyOnceWith({type:'control',yes:false});
  expect(within(dialog).queryByRole('button',{name:'继续'})).toBeNull();
  expect(onContinue).not.toHaveBeenCalled();
});

it('uses the public target nickname in the announced death result', () => {
  render(<PublicDeclarationDialog snapshot={playerSnapshot()} declaration={declaration}
    result={{...declaration,text:'座位 3 死亡'}} send={()=>true} begin={()=>{}} now={0} onContinue={()=>{}}/>);
  expect(screen.getByRole('status').textContent).toBe('3号 玩家3死亡。');
  expect(screen.getByRole('button',{name:'继续'})).toBeTruthy();
});

it('announces a Moonchild public choice with its own role and wording', () => {
  const choice = { ...declaration, ability: 'moonchild' as const, intentId: 'moon-choice' };
  render(<PublicDeclarationDialog snapshot={playerSnapshot()} declaration={choice}
    result={{ ...choice, text: '已公开选择座位 3' }} send={() => true} begin={() => {}} now={0} onContinue={() => {}} />);
  const dialog = screen.getByRole('dialog', { name: '发生公开声明！' });
  expect(dialog.textContent).toMatch(/公开选择/);
  expect(dialog.querySelector('.game-seat img[src$="/Moonchild.webp"]')).toBeTruthy();
  expect(dialog.textContent).not.toMatch(/猎手/);
  expect(screen.getByRole('status').textContent).toBe('已公开选择3号 玩家3。');
});

it('omits private picker and ruling content for all non-storytellers and recognizes an interrupted declaration', () => {
  const props = { snapshot:playerSnapshot(), declaration, storytellerAction:targetAction('Imp'),
    picker:<button>私密裁定选项</button>, send:vi.fn(() => true), begin:vi.fn(), now:0, onContinue:vi.fn() };
  const view = render(<PublicDeclarationDialog {...props} />);
  const dialog = screen.getByRole('dialog', { name:'发生公开声明！' });
  expect(within(dialog).getByText('正在等待说书人决策...')).toBeTruthy();
  expect(dialog.textContent).not.toMatch(/小恶魔|私密裁定选项/);
  expect(within(dialog).queryByRole('button')).toBeNull();
  view.rerender(<PublicDeclarationDialog {...props} interrupted />);
  expect(within(dialog).getByText(/本次声明已中断/)).toBeTruthy();
  fireEvent.click(within(dialog).getByRole('button', { name:'继续' }));
  expect(props.onContinue).toHaveBeenCalledOnce();
});

it('preserves the storyteller action draft when a follow-up picker opens inside the modal', () => {
  const snapshot = hostSnapshot({ phase:'day', paused:true, pendingDeclaration:declaration });
  const base = targetAction('Mayor');
  const storytellerAction = { ...base, eligiblePlayers:['s2','s3'], decision:{
    ...base.decision!, kind:'storyteller' as const, type:'choosePlayer' as const, min:0, max:1 } };
  let request: Parameters<BeginSelection>[0];
  const props = { snapshot, declaration, storytellerAction, send:vi.fn(() => true),
    begin:(value:typeof request) => { request = value; }, now:0, onContinue:vi.fn() };
  const view = render(<PublicDeclarationDialog {...props} />);
  const dialog = screen.getByRole('dialog', {name:'发生公开声明！'});
  fireEvent.click(within(dialog).getByRole('button', {name:'选择 1 名玩家'}));
  act(() => request!.complete(['s2']));
  fireEvent.click(within(dialog).getByRole('button', {name:'选择 1 名玩家'}));
  expect(request!.initialSelected).toEqual(['s2']);
  view.rerender(<PublicDeclarationDialog {...props} picker={<button>取消改选</button>} />);
  expect(within(dialog).getByRole('button', {name:'取消改选'})).toBeTruthy();
  expect(within(dialog).getByRole('button', {name:'确认选择'})).toBeTruthy();
  expect(props.send).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole('button', {name:'确认选择'}));
  expect(props.send).toHaveBeenCalledExactlyOnceWith({ type:'submitAction', actionId:base.id, ids:['s2'] });
  expect(within(dialog).queryByRole('button', {name:'继续'})).toBeNull();
});
