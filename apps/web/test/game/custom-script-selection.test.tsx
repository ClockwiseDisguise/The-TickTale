// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { CustomScriptDto } from '@ticktale/protocol';
import { PublicSetupPanel } from '../../src/features/game/preparation/PublicSetupPanel';
import { SettingsPanel } from '../../src/features/game/preparation/SettingsPanel';
import { ScriptInfo } from '../../src/features/game/room/ScriptInfo';
import { hostSnapshot, playerSnapshot, roles, room } from '../fixtures/snapshots';
import { ROLES } from '../../src/shared/roles/catalog';
import { clearToasts, getToasts } from '../../src/shared/ui/useToast';

const script = (over: Partial<CustomScriptDto> = {}): CustomScriptDto => ({
  id: 'script-9', name: '鸦影镇', roles: ['imp', 'poisoner', 'washerwoman', 'librarian', 'empath'],
  minPlayers: 5, maxPlayers: 15, creatorId: 'p1', creatorDisplayName: '夜行客', refCount: 1, derivedFromId: null,
  createdAt: 1, updatedAt: 1, held: true, ...over,
});
const library = (items: CustomScriptDto[]) => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ items }), { status: 200 })));
const hostPanel = (snapshot = hostSnapshot({ phase: 'setup' }), send = vi.fn(() => true)) => {
  render(<SettingsPanel snapshot={snapshot} room={room} send={send} begin={() => {}} now={0} confirm={(_title, _body, action) => action()} distribute={() => {}} />);
  return send;
};

afterEach(() => { cleanup(); clearToasts(); vi.unstubAllGlobals(); });

it('offers held library scripts beside the built-in ones and selects the whole script', async () => {
  library([script()]);
  const send = hostPanel();
  const card = await screen.findByRole('button', { name: /鸦影镇/ });
  expect(card.querySelector('img')?.getAttribute('src')).toBe('/compact/script-icon/custom-script.webp');
  expect(screen.getByRole('button', { name: /暗流涌动/ })).toBeTruthy();
  fireEvent.click(card);
  expect(send).toHaveBeenCalledWith({ type: 'script', script: { id: 'script-9', name: '鸦影镇', roles: ['imp', 'poisoner', 'washerwoman', 'librarian', 'empath'], minPlayers: 5, maxPlayers: 15 } });
});

it('marks the selected library script from the room snapshot', async () => {
  library([script()]);
  const base = hostSnapshot({ phase: 'setup' });
  hostPanel({ ...base, scriptId: 'script-9', script: { id: 'script-9', name: '鸦影镇', roles: ['Imp', 'Poisoner', 'Washerwoman', 'Librarian', 'Empath'], minPlayers: 5, maxPlayers: 15 } });
  expect((await screen.findByRole('button', { name: /鸦影镇/ })).getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole('button', { name: /暗流涌动/ }).getAttribute('aria-pressed')).toBe('false');
});

it('explains why a library script whose roles are unregistered or disabled cannot be chosen', async () => {
  library([script({ roles: ['imp', 'ghost-role'] }), script({ id: 'script-8', name: '旧镇', roles: ['imp', 'poisoner'] })]);
  const send = hostPanel(hostSnapshot({ phase: 'setup', roles: roles.map(role => role.id === 'poisoner' ? { ...role, enabled: false } : role) }));
  const unregistered = await screen.findByRole('button', { name: /鸦影镇/ }) as HTMLButtonElement;
  const disabled = screen.getByRole('button', { name: /旧镇/ }) as HTMLButtonElement;
  expect([unregistered.disabled, disabled.disabled]).toEqual([false, false]);
  expect([unregistered.getAttribute('aria-disabled'), disabled.getAttribute('aria-disabled')]).toEqual(['true', 'true']);
  fireEvent.click(unregistered);
  expect(send).not.toHaveBeenCalled();
  expect(getToasts().map(entry => entry.message)).toContain('《鸦影镇》包含当前版本未注册或已禁用的角色，无法选择。');
});

it('selects a library script for an AI host as well', async () => {
  library([script()]);
  const send = vi.fn(() => true);
  const state = playerSnapshot({ phase: 'setup', rolesDealt: false, storytellerKind: 'ai', isRoomHost: true });
  state.network.enabledRoleIds = ROLES.map(role => role.id);
  render(<PublicSetupPanel snapshot={state} send={send} />);
  fireEvent.click(await screen.findByRole('button', { name: /鸦影镇/ }));
  expect(send).toHaveBeenCalledWith({ type: 'script', script: expect.objectContaining({ id: 'script-9' }) });
});

it('explains an empty or unreadable library without hiding the built-in scripts', async () => {
  library([]);
  const { unmount } = render(<PublicSetupPanel snapshot={playerSnapshot({ phase: 'setup', rolesDealt: false, storytellerKind: 'ai', isRoomHost: true })} send={() => true} />);
  expect(await screen.findByText('剧本库暂无剧本，可在剧本工坊新建或按 id 导入。')).toBeTruthy();
  unmount();
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('网络不可用'); }));
  render(<PublicSetupPanel snapshot={playerSnapshot({ phase: 'setup', rolesDealt: false, storytellerKind: 'ai', isRoomHost: true })} send={() => true} />);
  expect(await screen.findByText('剧本库读取失败：网络不可用')).toBeTruthy();
  expect(screen.getByRole('button', { name: /暗流涌动/ })).toBeTruthy();
});

it('shows the custom script artwork and player range for an unknown script id', () => {
  const base = hostSnapshot();
  const { container } = render(<ScriptInfo snapshot={{ ...base, scriptId: 'script-9', script: { id: 'script-9', name: '鸦影镇', roles: ['Imp'], minPlayers: 7, maxPlayers: 12 } }} selection={null} choose={() => {}} />);
  expect(container.querySelector('.script-info__heading img')?.getAttribute('src')).toBe('/compact/script-icon/custom-script.webp');
  expect(screen.getByText('7–12 人')).toBeTruthy();
});
