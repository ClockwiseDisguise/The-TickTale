// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { Field } from '../../src/shared/ui/Field';
import { Modal } from '../../src/shared/ui/Modal';
import { useToast } from '../../src/shared/ui/useToast';

afterEach(() => { cleanup(); vi.useRealTimers(); });

function Harness() {
  const { notify, toast } = useToast();
  const [completed, setCompleted] = useState(0);
  return <>
    <output aria-hidden="true">已完成：{completed}</output>
    {(['success', 'error', 'info'] as const).map(tone => <button key={tone} onClick={() => {
      notify(`${tone} 浮动通知`, tone);
      setCompleted(value => value + 1);
    }}>{tone}</button>)}
    <Field label="昵称" error="昵称格式不正确"><input /></Field>
    {toast}
  </>;
}

function notify(tone: 'success' | 'error' | 'info') {
  fireEvent.click(screen.getByRole('button', { name: tone }));
}

it('keeps the latest two live notifications without interrupting actions or inline validation', () => {
  render(<Harness />);
  notify('success');
  notify('error');
  notify('info');
  expect(screen.queryByText('success 浮动通知')).toBeNull();
  const status = screen.getByRole('status');
  expect(status.textContent).toContain('error 浮动通知');
  expect(status.textContent).toContain('info 浮动通知');
  expect(screen.getByText('已完成：3')).toBeTruthy();
  expect(screen.getByRole('alert').textContent).toBe('昵称格式不正确');
});

it.each(['success', 'info'] as const)('expires %s after 2600 ms while retaining errors for 4500 ms', tone => {
  vi.useFakeTimers();
  render(<Harness />);
  notify(tone);
  notify('error');
  act(() => vi.advanceTimersByTime(2599));
  expect(screen.getByText(`${tone} 浮动通知`)).toBeTruthy();
  act(() => vi.advanceTimersByTime(1));
  expect(screen.queryByText(`${tone} 浮动通知`)).toBeNull();
  expect(screen.getByText('error 浮动通知')).toBeTruthy();
  act(() => vi.advanceTimersByTime(1900));
  expect(screen.queryByText('error 浮动通知')).toBeNull();
});

it('resets the expiry in place when the same message and tone arrive within one second', () => {
  vi.useFakeTimers();
  render(<Harness />);
  notify('success');
  const first = screen.getByText('success 浮动通知');
  notify('info');
  act(() => vi.advanceTimersByTime(999));
  notify('success');
  expect(screen.getByRole('status').textContent).toMatch(/success 浮动通知.*info 浮动通知/);
  expect(screen.getByText('success 浮动通知')).toBe(first);
  act(() => vi.advanceTimersByTime(1601));
  expect(screen.queryByText('info 浮动通知')).toBeNull();
  expect(screen.getByText('success 浮动通知')).toBe(first);
  act(() => vi.advanceTimersByTime(999));
  expect(screen.queryByText('success 浮动通知')).toBeNull();
});

it('dismisses one notification while retaining other messages', () => {
  render(<Harness />);
  notify('error');
  notify('info');
  fireEvent.click(screen.getByRole('button', { name: '关闭提示：error 浮动通知' }));
  expect(screen.queryByText('error 浮动通知')).toBeNull();
  expect(screen.getByText('info 浮动通知')).toBeTruthy();
});

it('shares one two-message viewport across simultaneous hook consumers', () => {
  function Producer({ label }: { label: string }) {
    const { notify, toast } = useToast();
    return <><button onClick={() => notify(label)}>{`触发${label}`}</button>{toast}</>;
  }
  const renderResult = render(<><Producer key="room" label="房间" /><Producer key="lobby" label="大厅" /></>);
  fireEvent.click(screen.getByRole('button', { name: '触发房间' }));
  fireEvent.click(screen.getByRole('button', { name: '触发大厅' }));
  expect(screen.getByRole('status').textContent).toMatch(/房间.*大厅/);
  renderResult.rerender(<Producer key="lobby" label="大厅" />);
  expect(screen.getByRole('status').textContent).toMatch(/房间.*大厅/);
});

it('shows failure feedback inside the open dialog and allows dismissal there', async () => {
  function DialogProducer() {
    const { notify, toast } = useToast();
    return <><Modal title="编辑头像" onClose={() => {}}>
      <button onClick={() => notify('头像保存失败', 'error')}>保存头像</button>
    </Modal>{toast}</>;
  }
  const prototype = HTMLDialogElement.prototype;
  const showModal = Object.getOwnPropertyDescriptor(prototype, 'showModal');
  const close = Object.getOwnPropertyDescriptor(prototype, 'close');
  Object.defineProperties(prototype, {
    showModal: { configurable: true, value(this: HTMLDialogElement) { this.open = true; } },
    close: { configurable: true, value(this: HTMLDialogElement) { this.open = false; } },
  });
  try {
    render(<DialogProducer />);
    const dialog = screen.getByRole('dialog', { name: '编辑头像' });
    fireEvent.click(within(dialog).getByRole('button', { name: '保存头像' }));
    expect((await within(dialog).findByRole('status')).textContent).toBe('头像保存失败');
    fireEvent.click(within(dialog).getByRole('button', { name: '关闭提示：头像保存失败' }));
    expect(within(dialog).queryByRole('status')).toBeNull();
  } finally {
    cleanup();
    if (showModal) Object.defineProperty(prototype, 'showModal', showModal);
    else delete (prototype as Partial<HTMLDialogElement>).showModal;
    if (close) Object.defineProperty(prototype, 'close', close);
    else delete (prototype as Partial<HTMLDialogElement>).close;
  }
});
