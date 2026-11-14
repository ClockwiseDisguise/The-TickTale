// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ActionCard } from '../../src/features/game/night/ActionCard';
import { hostSnapshot, playerSnapshot, targetAction } from '../fixtures/snapshots';
import type { BeginSelection } from '../../src/features/game/selection/types';
afterEach(cleanup);
it('keeps the storyteller waiting for a player-owned choice',()=>{render(<ActionCard action={targetAction('Fortuneteller',false)} snapshot={hostSnapshot()} host begin={()=>{}} send={()=>true} now={0}/>);expect(screen.queryByRole('button',{name:'确认选择'})).toBeNull();expect(screen.getByText(/等待.*选择两名玩家/)).toBeTruthy();});
it('preserves the first slot while choosing the second and submits only after explicit confirmation',()=>{
 let selection:Parameters<BeginSelection>[0]|undefined;const send=vi.fn(()=>true);
 render(<ActionCard action={targetAction()} snapshot={playerSnapshot()} host={false} begin={value=>{selection=value;}} send={send} now={0}/>);
 fireEvent.click(screen.getByRole('button',{name:'选择第 1 名玩家'}));act(()=>selection!.complete(['s1']));
 expect((screen.getByRole('button',{name:'确认选择'}) as HTMLButtonElement).disabled).toBe(true);
 fireEvent.click(screen.getByRole('button',{name:'选择第 2 名玩家'}));expect(selection?.eligible).toEqual(['s2','s3']);act(()=>selection!.complete(['s2']));
 expect(send).not.toHaveBeenCalled();fireEvent.click(screen.getByRole('button',{name:'确认选择'}));
 expect(send).toHaveBeenCalledWith({type:'submitAction',actionId:'target-1',ids:['s1','s2'],roleIds:[]});
});
it('allows an explicitly authorized storyteller choice without impersonation',()=>{render(<ActionCard action={targetAction()} snapshot={hostSnapshot()} host begin={()=>{}} send={()=>true} now={0}/>);expect(screen.getByRole('button',{name:'选择第 1 名玩家'})).toBeTruthy();expect(screen.getByRole('button',{name:'选择第 2 名玩家'})).toBeTruthy();});
