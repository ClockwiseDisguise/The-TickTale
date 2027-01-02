// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SettingsPage } from '../../src/features/account/SettingsPage';
import { settingsTabFromHash } from '../../src/features/account/SettingsNavigation';
import type { UserProfile } from '../../src/shared/types';
import { profile } from '../fixtures/snapshots';

afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals(); });

it('parses the settings tab from a deep link and ignores everything else', () => {
  expect(settingsTabFromHash('#settings/ai')).toBe('ai');
  expect(settingsTabFromHash('#settings/account')).toBe('account');
  expect(settingsTabFromHash('#settings/dressup')).toBe('dressup');
  expect(settingsTabFromHash('#settings/display')).toBe('display');
  expect(settingsTabFromHash('#settings')).toBeUndefined();
  expect(settingsTabFromHash('#settings/unknown')).toBeUndefined();
  expect(settingsTabFromHash('#settings/appearance')).toBeUndefined();
  expect(settingsTabFromHash('#profile')).toBeUndefined();
});

function stubSettingsFetch() {
  const fetcher = vi.fn(async (path: string) => {
    if (path === '/api/avatar-frames') return Response.json({ frames: [] });
    if (path === '/api/bubble-themes') return Response.json({ themes: [] });
    if (path === '/api/ai-presets') return Response.json({ presets: [] });
    if (path === '/api/accounts/me/ai-settings') return Response.json({ entries: [], updatedAt: null });
    throw new Error(path);
  });
  vi.stubGlobal('fetch', fetcher);
  return fetcher;
}

it('scopes the own records to everyone, friends or self from the privacy tab', async () => {
  stubSettingsFetch();
  const onUpdate = vi.fn();
  const transport = {
    updateProfile: vi.fn(async (_current: UserProfile, patch: { displayName?: string; avatar?: string; recordsVisibility?: 'public' | 'friends' | 'private' }): Promise<UserProfile> => ({ ...profile, ...patch })),
  };
  render(<SettingsPage profile={profile} transport={transport} onUpdate={onUpdate} onHome={() => {}} notify={() => {}} />);
  fireEvent.click(screen.getByRole('tab', { name: '隐私' }));
  fireEvent.click(screen.getByRole('radio', { name: '仅好友' }));
  await waitFor(() => expect(transport.updateProfile).toHaveBeenCalledWith(profile, { recordsVisibility: 'friends' }));
  expect(onUpdate).toHaveBeenCalledWith(expect.objectContaining({ recordsVisibility: 'friends' }));
  fireEvent.click(screen.getByRole('radio', { name: '仅自己' }));
  await waitFor(() => expect(transport.updateProfile).toHaveBeenCalledWith(profile, { recordsVisibility: 'private' }));
});

it('confirms a saved privacy choice in the selected option without sending a success notification', async () => {
  stubSettingsFetch();
  const notify = vi.fn();
  function PrivacySettings() {
    const [current, setCurrent] = useState(profile);
    return <SettingsPage profile={current} transport={{ updateProfile: async (_profile, patch) => ({ ...current, recordsVisibility: patch.recordsVisibility ?? current.recordsVisibility }) }} onUpdate={setCurrent} onHome={() => {}} notify={notify} />;
  }
  render(<PrivacySettings />);
  fireEvent.click(screen.getByRole('tab', { name: '隐私' }));
  fireEvent.click(screen.getByRole('radio', { name: '仅好友' }));
  await waitFor(() => expect(screen.getByRole('radio', { name: '仅好友' }).getAttribute('aria-checked')).toBe('true'));
  expect(screen.getByText('只有你的好友能查看你的胜率统计。')).toBeTruthy();
  expect(notify).not.toHaveBeenCalled();
});

it('changes the interface language in Display without leaving the tab or writing to the account', () => {
  const updateProfile = vi.fn();
  render(<SettingsPage profile={profile} transport={{ updateProfile }} onUpdate={() => {}} onHome={() => {}} notify={() => {}} initialTab="display" />);
  expect(screen.getByRole('radiogroup', { name: '界面语言' })).toBeTruthy();
  fireEvent.click(screen.getByRole('radio', { name: 'English' }));
  expect(screen.getByRole('tab', { name: 'Display', selected: true })).toBeTruthy();
  expect(screen.getByRole('radio', { name: 'English', checked: true })).toBeTruthy();
  expect(localStorage.getItem('ticktale.locale')).toBe('en');
  expect(updateProfile).not.toHaveBeenCalled();
});

it('keeps the Live2D mascot preference in this browser from the display tab', () => {
  stubSettingsFetch();
  render(<SettingsPage profile={profile} transport={{ updateProfile: vi.fn() }} onUpdate={() => {}} onHome={() => {}} notify={() => {}} />);

  expect(screen.getByRole('tab', { name: '装扮' }).getAttribute('aria-selected')).toBe('true');
  fireEvent.click(screen.getByRole('tab', { name: '显示' }));
  expect(screen.getByRole('radio', { name: '关闭' }).getAttribute('aria-checked')).toBe('true');
  fireEvent.click(screen.getByRole('radio', { name: '全局' }));

  expect(localStorage.getItem('ticktale.live2d.mode')).toBe('global');
  expect(screen.getByRole('radio', { name: '全局' }).getAttribute('aria-checked')).toBe('true');

  expect(screen.getByRole('radio', { name: '模型 1' }).getAttribute('aria-checked')).toBe('true');
  fireEvent.click(screen.getByRole('radio', { name: '模型 3' }));

  expect(localStorage.getItem('ticktale.live2d.model')).toBe('3');
  expect(screen.getByRole('radio', { name: '模型 3' }).getAttribute('aria-checked')).toBe('true');
});

it('keeps the default lobby view preference in this browser from the display tab', () => {
  stubSettingsFetch();
  render(<SettingsPage profile={profile} transport={{ updateProfile: vi.fn() }} onUpdate={() => {}} onHome={() => {}} notify={() => {}} />);

  fireEvent.click(screen.getByRole('tab', { name: '显示' }));
  expect(screen.getByRole('radio', { name: '经典大厅' }).getAttribute('aria-checked')).toBe('true');
  fireEvent.click(screen.getByRole('radio', { name: '星空大厅' }));

  expect(localStorage.getItem('ticktale.lobby.view')).toBe('3d');
  expect(screen.getByRole('radio', { name: '星空大厅' }).getAttribute('aria-checked')).toBe('true');
});

it('loads AI settings only after the AI tab is opened and keeps the password action disabled', async () => {
  const fetcher = stubSettingsFetch();
  render(<SettingsPage profile={profile} transport={{ updateProfile: vi.fn() }} onUpdate={() => {}} onHome={() => {}} notify={() => {}} />);
  expect(fetcher.mock.calls.some(([path]) => path === '/api/ai-presets')).toBe(false);

  fireEvent.click(screen.getByRole('tab', { name: 'AI 配置' }));
  await waitFor(() => expect(fetcher.mock.calls.some(([path]) => path === '/api/ai-presets')).toBe(true));

  fireEvent.click(screen.getByRole('tab', { name: '账号' }));
  expect((screen.getByRole('button', { name: /修改密码/ }) as HTMLButtonElement).disabled).toBe(true);
});
