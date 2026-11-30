import { useSyncExternalStore } from 'react';
import { createPreference } from '../../shared/localPreference';

/** 默认大厅界面：`2d` 为钟盘卡片式，`3d` 为星空大厅。 */
export type LobbyView = '2d' | '3d';

export const LOBBY_VIEW_KEY = 'ticktale.lobby.view';
const LOBBY_VIEW_EVENT = 'ticktale:lobby-view';

function isLobbyView(value: unknown): value is LobbyView {
  return value === '2d' || value === '3d';
}

const preference = createPreference<LobbyView>({
  key: LOBBY_VIEW_KEY,
  event: LOBBY_VIEW_EVENT,
  isValid: isLobbyView,
  fallback: '2d',
});

export function getLobbyView(): LobbyView {
  return preference.read();
}

export function setLobbyView(view: LobbyView): void {
  preference.write(view);
}

export function subscribeLobbyView(onChange: () => void): () => void {
  return preference.subscribe(onChange);
}

export function useLobbyView(): LobbyView {
  return useSyncExternalStore(subscribeLobbyView, getLobbyView);
}
