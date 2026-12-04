// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { Field } from '../../src/shared/ui/Field';
import { clearToasts, notify, useToast } from '../../src/shared/ui/useToast';
import { ToastViewport } from '../../src/shared/ui/ToastViewport';

beforeEach(() => { vi.useFakeTimers(); vi.spyOn(document, 'hidden', 'get').mockReturnValue(false); });
afterEach(() => { cleanup(); clearToasts(); vi.useRealTimers(); vi.restoreAllMocks(); });
it('shows action feedback without blocking actions or hiding inline validation', () => {
  function Harness() {
    const { notify } = useToast();
    const [completed, setCompleted] = useState(0);
    return <><output>已完成：{completed}</output>{(['success', 'error', 'info'] as const).map(tone => <button key={tone} onClick={() => { notify(`${tone} 浮动通知`, tone); setCompleted(value => value + 1); }}>{tone}</button>)}<Field label="昵称" error="昵称格式不正确"><input /></Field><ToastViewport /></>;
  }
  render(<Harness />);
  for (const tone of ['success', 'error', 'info']) {
    fireEvent.click(screen.getByRole('button', { name: tone }));
    expect(screen.queryByText(`${tone} 浮动通知`)).not.toBeNull();
  }
  expect(screen.getByText('已完成：3')).toBeTruthy();
  expect(screen.getByText('昵称格式不正确').closest('.toast')).toBeNull();
  expect(screen.getByText('error 浮动通知').getAttribute('role')).toBe('alert');
});

it('merges the same failure reported by more than one layer and limits the visible stack', () => {
  render(<ToastViewport />);
  act(() => { notify('发送失败', 'info'); notify('发送失败', 'error'); notify('发送失败', 'info'); });
  expect(screen.getAllByText('发送失败')).toHaveLength(1);
  expect(screen.getByText('发送失败').getAttribute('role')).toBe('alert');
  act(() => { notify('配置已保存', 'success'); notify('列表已更新'); notify('已返回大厅'); });
  expect(document.querySelectorAll('.toast')).toHaveLength(3);
  expect(screen.queryByText('发送失败')).toBeNull();
});

it('keeps feedback through a page replacement and fades out without a close control', () => {
  function Pages() {
    const [done, setDone] = useState(false);
    return <>{done ? <h1>登录页面</h1> : <button onClick={() => { notify('账号已创建，请登录。', 'success'); setDone(true); }}>注册</button>}<ToastViewport /></>;
  }
  render(<Pages />);
  fireEvent.click(screen.getByRole('button', { name: '注册' }));
  expect(screen.getByRole('heading', { name: '登录页面' })).toBeTruthy();
  expect(screen.getByText('账号已创建，请登录。')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '关闭提示' })).toBeNull();
  act(() => vi.advanceTimersByTime(2000));
  expect(screen.getByText('账号已创建，请登录。').closest('[data-exiting="true"]')).toBeTruthy();
  act(() => vi.advanceTimersByTime(180));
  expect(screen.queryByText('账号已创建，请登录。')).toBeNull();
});

it('expires after two seconds even while the pointer is over the message', () => {
  render(<ToastViewport />);
  act(() => notify('保存完成', 'success'));
  act(() => vi.advanceTimersByTime(1000));
  fireEvent.mouseEnter(screen.getByText('保存完成').closest('.toast')!);
  act(() => vi.advanceTimersByTime(1180));
  expect(screen.queryByText('保存完成')).toBeNull();
});

it('preserves reading time while the tab is hidden', () => {
  const hidden = vi.spyOn(document, 'hidden', 'get');
  render(<ToastViewport />);
  act(() => notify('保存完成', 'success'));
  act(() => vi.advanceTimersByTime(1000));
  hidden.mockReturnValue(true);
  fireEvent(document, new Event('visibilitychange'));
  act(() => vi.advanceTimersByTime(10000));
  expect(screen.getByText('保存完成')).toBeTruthy();
  hidden.mockReturnValue(false);
  fireEvent(document, new Event('visibilitychange'));
  act(() => vi.advanceTimersByTime(1180));
  expect(screen.queryByText('保存完成')).toBeNull();
});

it('renders notifications inside an open dialog without moving keyboard focus', async () => {
  render(<><dialog open><button>继续编辑</button></dialog><ToastViewport /></>);
  const button = screen.getByRole('button', { name: '继续编辑' });
  button.focus();
  await act(async () => { notify('操作失败，请重试', 'error'); });
  expect(within(screen.getByRole('dialog')).getByRole('alert').textContent).toBe('操作失败，请重试');
  expect(document.activeElement).toBe(button);
});

it('gives errors three seconds and does not renew them for duplicate reports', () => {
  render(<ToastViewport />);
  act(() => notify('发送失败', 'error'));
  act(() => vi.advanceTimersByTime(2000));
  act(() => notify('发送失败', 'error'));
  expect(screen.getAllByText('发送失败')).toHaveLength(1);
  expect(screen.getByText('发送失败').closest('[data-exiting="true"]')).toBeNull();
  act(() => vi.advanceTimersByTime(1000));
  expect(screen.getByText('发送失败').closest('[data-exiting="true"]')).toBeTruthy();
  act(() => vi.advanceTimersByTime(180));
  expect(screen.queryByText('发送失败')).toBeNull();
});

it('keeps the original expiry when opening a dialog replaces the toast DOM', async () => {
  function Harness() {
    const [open, setOpen] = useState(false);
    return <><button onClick={() => setOpen(true)}>打开弹窗</button>{open && <dialog open><p>编辑配置</p></dialog>}<ToastViewport /></>;
  }
  render(<Harness />);
  act(() => notify('保存完成', 'success'));
  act(() => vi.advanceTimersByTime(1000));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '打开弹窗' })); });
  expect(within(screen.getByRole('dialog')).getByText('保存完成')).toBeTruthy();
  act(() => vi.advanceTimersByTime(1180));
  expect(screen.queryByText('保存完成')).toBeNull();
});

it('waits for a connected portal host when success closes a dialog in the same update', async () => {
  const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'showPopover');
  const matches = Element.prototype.matches;
  vi.spyOn(Element.prototype, 'matches').mockImplementation(function (this: Element, selector) {
    return selector === ':popover-open' ? this.hasAttribute('data-test-popover') : matches.call(this, selector);
  });
  Object.defineProperty(HTMLElement.prototype, 'showPopover', { configurable: true, value(this: HTMLElement) {
    if (!this.isConnected) throw new DOMException('Detached popover', 'InvalidStateError');
    this.setAttribute('data-test-popover', 'true');
  } });
  function Harness() {
    const [open, setOpen] = useState(true);
    return <>{open && <dialog open><button onClick={() => { setOpen(false); notify('保存完成', 'success'); }}>保存</button></dialog>}<ToastViewport /></>;
  }
  try {
    render(<Harness />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '保存' })); });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('保存完成').closest('[data-test-popover]')).toBeTruthy();
  } finally {
    if (original) Object.defineProperty(HTMLElement.prototype, 'showPopover', original);
    else delete (HTMLElement.prototype as unknown as Record<string, unknown>).showPopover;
  }
});
