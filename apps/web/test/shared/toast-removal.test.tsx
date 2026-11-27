// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Field } from '../../src/shared/ui/Field';
import { useToast } from '../../src/shared/ui/useToast';

afterEach(cleanup);
it('suppresses every toast tone without blocking actions or hiding inline validation', () => {
  function Harness() {
    const { notify, toast } = useToast();
    const [completed, setCompleted] = useState(0);
    return <><output>已完成：{completed}</output>{(['success', 'error', 'info'] as const).map(tone => <button key={tone} onClick={() => { notify(`${tone} 浮动通知`, tone); setCompleted(value => value + 1); }}>{tone}</button>)}<Field label="昵称" error="昵称格式不正确"><input /></Field>{toast}</>;
  }
  render(<Harness />);
  for (const tone of ['success', 'error', 'info']) {
    fireEvent.click(screen.getByRole('button', { name: tone }));
    expect(screen.queryByText(`${tone} 浮动通知`)).toBeNull();
  }
  expect(screen.getByText('已完成：3')).toBeTruthy();
  expect(screen.getByRole('alert').textContent).toBe('昵称格式不正确');
});
