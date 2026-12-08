// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { DecisionsPanel } from '../../src/features/game/panels/DecisionsPanel';
import { SettlementNotice, SettlementPanel } from '../../src/features/game/panels/SettlementPanel';
import { hostSnapshot, playerSnapshot, room as fixtureRoom } from '../fixtures/snapshots';
import type { BeginSelection } from '../../src/features/game/selection/types';

const stRoom = { ...fixtureRoom, viewer: 'storyteller' as const };

beforeEach(() => {
  sessionStorage.clear();
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.setAttribute('open', ''); } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.removeAttribute('open'); } });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('shows Mezepheles daytime tool card and dispatches recordPhraseTrigger', () => {
  const send = vi.fn(() => true);
  const snapshot = hostSnapshot({
    phase: 'day',
    round: 1,
    storytellerPhraseTools: [{
      kind: 'mezepheles',
      seatId: 's5',
      phraseKey: 'mezepheles.word:inst-1',
      text: '钟摆',
      triggered: false,
    }],
  });
  const begin: BeginSelection = (request) => request.complete([snapshot.seats[1]!.id]);
  render(<DecisionsPanel room={stRoom} snapshot={snapshot} send={send} begin={begin} now={0} confirm={(_t, _m, onConfirm) => onConfirm()} />);

  fireEvent.click(screen.getByRole('tab', { name: '灵言师' }));
  expect(screen.getByText(/秘密词「钟摆」/)).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: /选择说出秘密词的玩家/ }));
  fireEvent.click(screen.getByRole('radio', { name: '私聊场合' }));
  fireEvent.click(screen.getByRole('button', { name: '记录秘密词触发' }));

  expect(send).toHaveBeenCalledWith(expect.objectContaining({
    type: 'recordPhraseTrigger',
    id: snapshot.seats[1]!.id,
    phraseKey: 'mezepheles.word:inst-1',
    channel: 'private',
    intentId: expect.any(String),
  }));
});

it('shows Yaggababble daytime tool card, records public phrase, and triggers kills within allowance', () => {
  const send = vi.fn(() => true);
  const snapshot = hostSnapshot({
    phase: 'day',
    round: 1,
    storytellerPhraseTools: [{
      kind: 'yaggababble',
      seatId: 's5',
      phraseKey: 'yaggababble.phrase:inst-y1',
      text: '今天天气真好',
      instanceId: 'inst-y1',
      triggeredToday: 2,
      killsUsedToday: 0,
    }],
  });
  const begin: BeginSelection = (request) => request.complete([snapshot.seats[0]!.id, snapshot.seats[1]!.id]);
  render(<DecisionsPanel room={stRoom} snapshot={snapshot} send={send} begin={begin} now={0} confirm={(_t, _m, onConfirm) => onConfirm()} />);

  fireEvent.click(screen.getByRole('tab', { name: '牙噶巴卜' }));
  expect(screen.getByText(/短语「今天天气真好」/)).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: '记录公开说短语' }));
  expect(send).toHaveBeenCalledWith(expect.objectContaining({
    type: 'recordPhraseTrigger',
    id: 's5',
    phraseKey: 'yaggababble.phrase:inst-y1',
    channel: 'public',
    value: 1,
  }));

  fireEvent.click(screen.getByRole('button', { name: /选择牙噶巴卜死亡目标/ }));
  fireEvent.click(screen.getByRole('button', { name: /发动牙噶巴卜死亡（2\/2）/ }));
  expect(send).toHaveBeenCalledWith(expect.objectContaining({
    type: 'useStorytellerAbility',
    id: 's5',
    abilityId: 'yaggababble.kill',
    ids: [snapshot.seats[0]!.id, snapshot.seats[1]!.id],
    instanceId: 'inst-y1',
  }));
});

it('displays Heretic inversion badge and Politician individual verdict in settlement notice and panel', () => {
  const base = playerSnapshot({ phase: 'finished', round: 3 });
  const seats = base.seats.map(seat => ({
    ...seat,
    revealedRole: seat.number === 1 ? 'Politician' : seat.number === 2 ? 'Heretic' : 'Washerwoman',
    revealedFaction: (seat.number === 5 ? 'evil' : 'good') as 'good' | 'evil',
  }));
  const selfId = seats[0]!.id;
  const snapshot = {
    ...base,
    seats,
    selfSeatId: selfId,
    winner: 'evil' as const,
    winnerReasonKey: 'heretic-inverted',
    winnerReason: '异端分子在场，本局胜负结果反转',
    playerVerdicts: { '1': 'win' as const },
  };

  render(<SettlementNotice storageKey="test-settlement-hp" snapshot={snapshot} active onViewSettlement={() => {}} />);
  const dialog = screen.getByRole('dialog', { name: '终局揭晓' });
  expect(within(dialog).getByText('异端分子反转生效：本局原胜负阵营已对调')).toBeTruthy();
  expect(within(dialog).getByText('你的阵营：善良 · 个人裁定：获胜')).toBeTruthy();

  cleanup();
  render(<SettlementPanel snapshot={snapshot} send={() => true} confirm={() => {}} leave={() => {}} selectedSeatId={selfId} />);
  expect(screen.getByText('异端分子反转生效')).toBeTruthy();
  expect(screen.getByText('你获胜了（个人裁定）')).toBeTruthy();
  const verdicts = screen.getByRole('region', { name: '个人胜负裁定' });
  expect(within(verdicts).getByText(/政客/)).toBeTruthy();
  expect(within(verdicts).getByText('个人获胜')).toBeTruthy();
});
