// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { PlayerSelection, RoleSelection } from '../../src/features/game/selection/SelectionChoices';
import type { BeginSelection } from '../../src/features/game/selection/types';
import { playerSnapshot } from '../fixtures/snapshots';
import { StrictMode, useState } from 'react';
import { RoundOptions } from '../../src/features/game/night/RoundOptions';

afterEach(cleanup);

it('leaves the sole enabled round option unselected until a click or explicit selected value', () => {
  const onChange = vi.fn();
  const options = [{id:'yes', label:'是'}, {id:'no', label:'否', disabled:true}];
  const view = render(<RoundOptions options={options} label="结果" onChange={onChange} />);
  expect(onChange).not.toHaveBeenCalled();
  const yes = screen.getByRole('button', {name:'是'});
  expect(yes.getAttribute('aria-pressed')).toBe('false');
  fireEvent.click(screen.getByRole('button', {name:'否'}));
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.click(yes);
  expect(onChange).toHaveBeenCalledExactlyOnceWith('yes');
  view.rerender(<RoundOptions options={options} selected="yes" label="结果" onChange={onChange} />);
  expect(yes.getAttribute('aria-pressed')).toBe('true');
  expect(onChange).toHaveBeenCalledTimes(1);
});

it('shows the requested count under empty slots and removes it once the picks are complete', () => {
  const props = { snapshot: playerSnapshot(), begin: vi.fn(), onChange: vi.fn(), eligible: ['s1','s2'], count: 2, label: '查验对象' };
  const view = render(<PlayerSelection {...props} />);
  expect(screen.getByText('请选择 2 名玩家')).toBeTruthy();
  view.rerender(<PlayerSelection {...props} selected={['s1']} />);
  expect(screen.getByText('请再选 1 名玩家')).toBeTruthy();
  view.rerender(<PlayerSelection {...props} selected={['s1','s2']} />);
  expect(view.container.querySelector('.selection-choice__hint')).toBeNull();
  view.rerender(<RoleSelection {...props} eligible={['Imp']} count={1} />);
  expect(screen.getByText('请选择 1 个角色')).toBeTruthy();
});

it('streams partial and empty drafts in pick order while rejecting malformed replacements', () => {
  let request!: Parameters<BeginSelection>[0];
  const onChange = vi.fn();
  render(<PlayerSelection snapshot={playerSnapshot()} begin={value => { request = value; }}
    count={2} label="选择 2 名玩家" eligible={['s1', 's2', 's3']} selected={['s2', 's1']} onChange={onChange} />);
  const trigger = screen.getByRole('button', { name: '选择 2 名玩家', description: /2号 玩家2.*1号 玩家1/ });
  expect(trigger.classList.contains('information-card')).toBe(true);
  expect(trigger.querySelectorAll('.information-card__items .information-card__item .information-token')).toHaveLength(2);
  expect(trigger.querySelector('button')).toBeNull();
  fireEvent.click(trigger);
  expect(request).toMatchObject({ kind: 'players', count: 2, initialSelected: ['s2', 's1'], eligible: ['s1', 's2', 's3'] });
  for (const invalid of [['s2', 's2'], ['s2', 'stale'], ['s1', 's2', 's3']]) request.complete(invalid);
  expect(onChange).not.toHaveBeenCalled();
  request.complete(['s1']);
  request.complete([]);
  request.complete(['s3', 's2']);
  expect(onChange.mock.calls.map(([ids]) => ids)).toEqual([['s1'], [], ['s3', 's2']]);
});

it('requires a choice for a sole required player and clears revoked selections without replacing them', () => {
  const change = vi.fn();
  let request!: Parameters<BeginSelection>[0];
  const begin = vi.fn((value: Parameters<BeginSelection>[0]) => { request = value; });
  function Form({ eligible, disabled, min = 1 }: { eligible: string[]; disabled?: boolean; min?: number }) {
    const [selected, setSelected] = useState<string[]>([]);
    return <PlayerSelection snapshot={playerSnapshot()} count={1} min={min} label="目标" begin={begin}
      eligible={eligible} disabled={disabled} selected={selected} onChange={ids => { change(ids); setSelected(ids); }} />;
  }
  const view = render(<StrictMode><Form eligible={['s2']} disabled /></StrictMode>);
  expect(change).not.toHaveBeenCalled();
  view.rerender(<StrictMode><Form eligible={['s2']} min={0} /></StrictMode>);
  expect(change).not.toHaveBeenCalled();
  view.rerender(<StrictMode><Form eligible={['s2','s2']} /></StrictMode>);
  expect(change).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: '目标' }).querySelector('.game-seat--empty')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '目标' }));
  expect(request.initialSelected).toEqual([]);
  act(() => request.complete(['s2']));
  expect(change).toHaveBeenCalledExactlyOnceWith(['s2']);
  expect(screen.getByRole('button', { name: '目标' }).textContent).toContain('2号 玩家2');
  view.rerender(<StrictMode><Form eligible={['s3']} /></StrictMode>);
  expect(change.mock.calls.map(([ids]) => ids)).toEqual([['s2'], []]);
  view.rerender(<StrictMode><Form eligible={['s1', 's2']} /></StrictMode>);
  expect(change.mock.calls.map(([ids]) => ids)).toEqual([['s2'], []]);
  expect(screen.getByRole('button', { name: '目标' }).querySelector('.game-seat--empty')).toBeTruthy();
  expect(begin).toHaveBeenCalledOnce();
});

it('leaves a sole role unselected while preserving an explicit authorized selection without rewriting it', () => {
  const onChange = vi.fn();
  const props = { snapshot: playerSnapshot(), label: '角色', begin: vi.fn(), onChange };
  const view = render(<StrictMode><RoleSelection {...props} eligible={['imp']} /></StrictMode>);
  view.rerender(<StrictMode><RoleSelection {...props} eligible={['imp']} /></StrictMode>);
  expect(onChange).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: '角色' }).querySelector('.game-seat--empty')).toBeTruthy();
  view.rerender(<StrictMode><RoleSelection {...props} eligible={['imp']} selected={['imp']} /></StrictMode>);
  expect(screen.getByRole('button', { name: '角色' }).querySelector('.information-card__item .role-icon')).toBeTruthy();
  view.rerender(<StrictMode><RoleSelection {...props} eligible={['librarian']} disabled /></StrictMode>);
  expect(onChange).not.toHaveBeenCalled();
});

it('checks a live selection against the latest permission, maximum, decision and candidates', () => {
  let request!: Parameters<BeginSelection>[0];
  const onChange = vi.fn();
  const props = { snapshot: playerSnapshot(), begin: (value: Parameters<BeginSelection>[0]) => { request = value; },
    count: 3, min: 1, decisionId: 'old', label: '玩家', eligible: ['s1', 's2', 's3'], selected: ['', 's2'], onChange };
  const view = render(<PlayerSelection {...props} />);
  fireEvent.click(screen.getByRole('button', { name: '玩家' }));
  expect(request).toMatchObject({ count: 3, min: 1, initialSelected: ['s2'] });
  view.rerender(<PlayerSelection {...props} eligible={['s2', 's3']} />);
  request.complete(['s1']);
  view.rerender(<PlayerSelection {...props} count={1} min={1} />);
  request.complete(['s2', 's3']);
  view.rerender(<PlayerSelection {...props} disabled />);
  request.complete(['s2']);
  view.rerender(<PlayerSelection {...props} decisionId="new" />);
  request.complete(['s2']);
  expect(onChange).not.toHaveBeenCalled();
  view.rerender(<PlayerSelection {...props} />);
  request.complete(['s3']);
  expect(onChange).toHaveBeenCalledExactlyOnceWith(['s3']);
});

it('restores the draft from the current editing session when the picker is cancelled', () => {
  let request!: Parameters<BeginSelection>[0];
  const restore = vi.fn();
  render(<PlayerSelection snapshot={playerSnapshot()} begin={value => { request = value; }}
    count={2} label="玩家" eligible={['s1', 's2', 's3']} selected={['s1', 's2']} onChange={() => {}} onCancel={restore} />);
  fireEvent.click(screen.getByRole('button', { name: '玩家' }));
  request.complete(['s3']);
  request.cancel!();
  expect(restore).toHaveBeenCalledOnce();
});

it('allows an authorized empty selection even with no remaining candidates', () => {
  let request!: Parameters<BeginSelection>[0];
  const onChange = vi.fn();
  render(<PlayerSelection snapshot={playerSnapshot()} begin={value => { request = value; }}
    count={1} min={0} label="选择玩家" eligible={[]} onChange={onChange} />);
  fireEvent.click(screen.getByRole('button', { name: '选择玩家' }));
  request.complete([]);
  expect(onChange).toHaveBeenCalledExactlyOnceWith([]);
});

it('reopens role choices by icon and returns only currently eligible original role IDs', () => {
  let request!: Parameters<BeginSelection>[0];
  const onChange = vi.fn();
  const props = { snapshot: playerSnapshot(), begin: (value: Parameters<BeginSelection>[0]) => { request = value; },
    count: 2, min: 1, label: '选择角色', eligible: ['washerwoman', 'imp'], selected: ['imp'], onChange };
  const view = render(<RoleSelection {...props} />);
  fireEvent.click(screen.getByRole('button', { name: '选择角色' }));
  expect(request).toMatchObject({ kind: 'roles', count: 2, min: 1, initialSelected: ['Imp'], eligible: ['Washerwoman', 'Imp'] });
  view.rerender(<RoleSelection {...props} eligible={['imp']} />);
  request.complete(['Washerwoman', 'Imp']);
  expect(onChange).not.toHaveBeenCalled();
  request.complete(['Imp']);
  expect(onChange).toHaveBeenCalledExactlyOnceWith(['imp']);
});
