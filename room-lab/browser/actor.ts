import { remoteActiveRoom } from '../../apps/web/src/features/lobby/roomsApi';
import { remoteCurrentProfile } from '../../apps/web/src/shared/sessionApi';
import { saveSession } from '../../apps/web/src/shared/session';
import { ACTIVE_ROOM_KEY } from '../../apps/web/src/shared/types';

try {
  // Obtain all profile/navigation state through the unmodified HTTP client.
  // Neither the bootstrap nor the shell manufactures room snapshots.
  const profile = await remoteCurrentProfile();
  saveSession(profile);
  const room = await remoteActiveRoom(profile);
  if (room) {
    sessionStorage.setItem(ACTIVE_ROOM_KEY, JSON.stringify(room));
    history.replaceState(null, '', `/#room/${room.id}`);
  } else {
    sessionStorage.removeItem(ACTIVE_ROOM_KEY);
    history.replaceState(null, '', '/#lobby');
  }
  // Load the original App, styles, adapters and interactions as one entry point.
  await import('../../apps/web/src/main');
} catch (error) {
  const root = document.getElementById('root')!;
  root.replaceChildren();
  const message = document.createElement('p');
  message.textContent = `身份验证或房间恢复失败：${error instanceof Error ? error.message : String(error)}`;
  const retry = document.createElement('button');
  retry.textContent = '重新连接'; retry.onclick = () => location.reload();
  root.append(message, retry);
}
