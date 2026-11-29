// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SettingsPage } from '../../src/features/account/SettingsPage';
import { profile } from '../fixtures/snapshots';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function renderAccount(updateProfile = vi.fn(async (_current: unknown, patch: { displayName?: string }) => ({ ...profile, ...patch }))) {
  const onUpdate = vi.fn();
  render(<SettingsPage profile={profile} transport={{ updateProfile }} onUpdate={onUpdate} onHome={() => {}} notify={() => {}} initialTab="account" />);
  return { updateProfile, onUpdate };
}

it('edits the nickname from the account tab and saves it', async () => {
  const { updateProfile, onUpdate } = renderAccount();
  expect(screen.getByText(profile.displayName)).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: '编辑昵称' }));
  fireEvent.change(screen.getByLabelText('新昵称'), { target: { value: '新昵称' } });
  fireEvent.click(screen.getByRole('button', { name: /保存/ }));

  await waitFor(() => expect(updateProfile).toHaveBeenCalledWith(profile, { displayName: '新昵称' }));
  expect(onUpdate).toHaveBeenCalledWith(expect.objectContaining({ displayName: '新昵称' }));
});

it('blocks empty nicknames and restores the saved value on cancel', () => {
  renderAccount();
  fireEvent.click(screen.getByRole('button', { name: '编辑昵称' }));
  fireEvent.change(screen.getByLabelText('新昵称'), { target: { value: '   ' } });
  fireEvent.blur(screen.getByLabelText('新昵称'));

  expect(screen.getByText('昵称需为 1–24 个可见字符')).toBeTruthy();
  expect((screen.getByRole('button', { name: /保存/ }) as HTMLButtonElement).disabled).toBe(true);

  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  expect(screen.queryByLabelText('新昵称')).toBeNull();
  expect(screen.getByText(profile.displayName)).toBeTruthy();
});

it('keeps the unavailable password action disabled in place', () => {
  renderAccount();
  expect((screen.getByRole('button', { name: /修改密码/ }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByText('修改密码（暂未开放）')).toBeTruthy();
});
