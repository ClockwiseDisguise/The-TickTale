// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { gameActionSchema } from '@ticktale/protocol';
import type { DayClaimCommand } from '../../src/features/game/model';
import { PrivateVisit, visitCompleted } from '../../src/features/game/day/PrivateVisit';
import { DayAbilityCard } from '../../src/features/game/day/DayAbilityCard';
import { dayCommand } from '../../src/features/game/day/dayCommand';
import { ActionCard } from '../../src/features/game/night/ActionCard';
import { informationReceipt, ownInformationEntries } from '../../src/features/game/journal/journalRendering';
import { summarizeJournal } from '../../src/features/game/journal/journalSummary';
import { journalSeats } from '../../src/features/game/journal/journalSeats';
import { mockDialogMethods } from '../fixtures/dialog';
import { hostSnapshot, playerSnapshot, targetAction } from '../fixtures/snapshots';
import { journalEntry } from '../fixtures/journal';

beforeEach(mockDialogMethods);
afterEach(() => { cleanup(); sessionStorage.clear(); });

const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
const player = () => playerSnapshot({ phase: 'day', dayStage: 'chat', round: 1,
  myRole: { roleId: 'Amnesiac', faction: 'good' } });
const question = '我能判断玩家的阵营';
const feedback = { type: 'amnesiacFeedback' as const, question, feedback: 'hot' as const };

it('选择角色只填入猜测，允许改成部分描述再私下提交', () => {
  const snapshot = player();
  const sent: DayClaimCommand[] = [];
  render(<PrivateVisit snapshot={snapshot} send={command => {
    if (command.type === 'privateVisit') sent.push(command);
    return true;
  }} />);
  expect(button('猜测能力').disabled).toBe(true);
  fireEvent.click(button('选择猜测的能力'));
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '红唇女郎' } });
  fireEvent.click(button('红唇女郎'));
  fireEvent.click(button('确认选择'));
  expect(sent).toEqual([]);
  const field = screen.getByRole<HTMLTextAreaElement>('textbox', { name: '能力猜测' });
  expect(field.value).toBe('红唇女郎');
  fireEvent.change(field, { target: { value: '  ' + question } });
  fireEvent.click(button('猜测能力'));
  expect(gameActionSchema.parse(dayCommand(sent[0]!, id => id))).toEqual({
    type: 'privateVisit', intentId: expect.any(String), request: { type: 'amnesiac', question },
  });
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.getByRole('status').textContent).toBe('等说书人回复');
});

it('现场代录与玩家使用同一私访格式', () => {
  const send = vi.fn(() => true);
  render(<DayAbilityCard snapshot={hostSnapshot({ phase: 'day', dayStage: 'chat' })} kind="Amnesiac"
    recording={{ name: '1号', busy: false, error: '' }} begin={() => {}} send={send} />);
  fireEvent.change(screen.getByLabelText('能力猜测'), { target: { value: question } });
  fireEvent.click(button('记录私访'));
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'privateVisit', key: 'amnesiac', text: question, intentId: expect.any(String) });
});

it('说书人查看参考、手动选择四档反馈，发送内容始终只有玩家原猜测和裁定', () => {
  const action = targetAction('Amnesiac');
  const send = vi.fn(() => true);
  action.decision = { ...action.decision!, kind: 'storyteller', ownerSeat: undefined, roleId: 'amnesiac',
    type: 'subjectiveInformation', reference: { amnesiacRole: 'empath', amnesiacAbility: '实际能力文本' },
    subjectiveInformation: { type: 'subjectiveInformation', policy: 'truthful',
      references: (['cold', 'warm', 'hot', 'correct'] as const).map(value => ({ ...feedback, feedback: value })) } };
  render(<ActionCard action={action} snapshot={hostSnapshot()} host send={send} now={0} begin={() => {}} />);
  expect(screen.getByText(question)).toBeTruthy();
  expect(screen.getByText(/实际能力 · 共情者/)).toBeTruthy();
  const options = within(screen.getByRole('region', { name: '猜测反馈' })).getAllByRole('button');
  expect(options.map(option => option.textContent)).toEqual(['相差较远', '部分符合', '非常接近', '完全正确']);
  expect(button('确认发送').disabled).toBe(true);
  fireEvent.click(button('非常接近'));
  fireEvent.click(button('确认发送'));
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'answer', actionId: action.id, answer: { reference: feedback, message: feedback } });
});

it('必须给出不同反馈时保留四档顺序，改判后要重新选择告知内容', () => {
  const action = targetAction('Amnesiac');
  const guess = { ...feedback, question: '僧侣' };
  const send = vi.fn(() => true);
  action.decision = { ...action.decision!, kind: 'storyteller', ownerSeat: undefined, roleId: 'amnesiac',
    type: 'subjectiveInformation', reference: { amnesiacRole: 'empath', amnesiacAbility: '实际能力文本' },
    subjectiveInformation: { type: 'subjectiveInformation', policy: 'false',
      references: (['cold', 'warm', 'hot', 'correct'] as const).map(value => ({ ...guess, feedback: value })) } };
  render(<ActionCard action={action} snapshot={hostSnapshot()} host send={send} now={0} begin={() => {}} />);
  expect(screen.getByText(/玩家猜测 · 僧侣/)).toBeTruthy();
  expect(screen.getByText('实际能力文本')).toBeTruthy();
  const actual = within(screen.getByRole('region', { name: '实际接近程度' }));
  const sent = within(screen.getByRole('region', { name: '给失忆者的反馈' }));
  const levels = sent.getAllByRole<HTMLButtonElement>('button');
  expect(levels.map(item => item.textContent)).toEqual(actual.getAllByRole('button').map(item => item.textContent));
  expect(levels.every(item => item.disabled)).toBe(true);
  fireEvent.click(actual.getByRole('button', { name: '非常接近' }));
  expect(sent.getByRole<HTMLButtonElement>('button', { name: '非常接近' }).disabled).toBe(true);
  fireEvent.click(sent.getByRole('button', { name: '部分符合' }));
  expect(button('确认发送').disabled).toBe(false);
  fireEvent.click(actual.getByRole('button', { name: '部分符合' }));
  expect(button('确认发送').disabled).toBe(true);
  expect(levels.every(item => item.getAttribute('aria-pressed') === 'false')).toBe(true);
  fireEvent.click(sent.getByRole('button', { name: '非常接近' }));
  fireEvent.click(button('确认发送'));
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'answer', actionId: action.id,
    answer: { reference: { ...guess, feedback: 'warm' }, message: guess } });
});

it('匿名线索在个人记录中保留座位和内容，只有猜测反馈消耗今天的猜测', () => {
  const snapshot = player();
  const entry = journalEntry(1, { type: 'information.received', channel: 'ability', recipientSeat: 1, displayRole: 'amnesiac',
    actualMessage: { type: 'amnesiacClue', targets: [{ seat: 2 }], results: ['monk', 'imp'] } }, { day: 1, phase: 'day' });
  snapshot.journal = [entry];
  expect(visitCompleted(snapshot, 'Amnesiac')).toBe(false);
  expect(journalSeats([entry])).toEqual([1, 2]);
  const receipt = journalEntry(2, { type: 'information.received', channel: 'ability', recipientSeat: 1, displayRole: 'amnesiac',
    actualMessage: feedback }, { day: 1, phase: 'day' });
  snapshot.journal = [entry, receipt];
  expect(visitCompleted(snapshot, 'Amnesiac')).toBe(true);
  expect(visitCompleted({ ...snapshot, round: 2 }, 'Amnesiac')).toBe(false);
  const summary = summarizeJournal(snapshot.journal, { selfSeat: 1 }).map(item => item.text).join('');
  expect(summary).toMatch(/2号.*僧侣.*小恶魔/);
  expect(summary).toMatch(/我能判断玩家的阵营.*非常接近/);
  expect(summary).not.toMatch(/筑梦师|共情者|dreamer|empath|你得知，你/);
  const action = { ...targetAction('Amnesiac'), stage: 'complete' as const, decision: undefined, status: 'done' as const,
    content: { type: 'information' as const, message: feedback }, cardReference: { amnesiacRole: 'empath' },
    information: informationReceipt(ownInformationEntries([receipt], 1)[0]!, 'test') };
  const view = render(<ActionCard snapshot={snapshot} action={action} host={false} send={() => false} begin={() => {}} now={0} />);
  expect(screen.getByText('非常接近')).toBeTruthy();
  expect(view.container.textContent).toContain('你已经非常接近答案了。');
  expect(view.container.textContent).not.toMatch(/共情者|empath/);
});
