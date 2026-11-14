import { remoteActiveRoom } from '../../apps/web/src/features/lobby/roomsApi';
import { remoteCurrentProfile } from '../../apps/web/src/shared/sessionApi';
import { saveSession } from '../../apps/web/src/shared/session';
import { ACTIVE_ROOM_KEY } from '../../apps/web/src/shared/types';
import { createElement, useEffect, useRef, useState } from 'react';
import './actor.css';

function LabRoomControls({ origin }: { origin: string }) {
  const [state, setState] = useState({ compact: false, expanded: false });
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (event.source !== window.parent || event.origin !== origin || event.data?.type !== 'ticktale-lab:state') return;
      setState({ compact: event.data.compact === true, expanded: event.data.expanded === true });
      if (event.data.focus) requestAnimationFrame(() => button.current?.focus({ preventScroll: true }));
    };
    window.addEventListener('message', receive);
    window.parent.postMessage({ type: 'ticktale-lab:ready' }, origin);
    return () => window.removeEventListener('message', receive);
  }, [origin]);
  return state.compact ? createElement('button', { ref: button, type: 'button', className: 'lab-room-controls-toggle',
    'aria-label': state.expanded ? '关闭侧边控制栏' : '打开侧边控制栏', 'aria-expanded': state.expanded, 'aria-haspopup': 'dialog',
    onClick: () => window.parent.postMessage({ type: 'ticktale-lab:open-sidebar' }, origin),
  }, createElement('span', { 'aria-hidden': true }), createElement('span', { 'aria-hidden': true })) : null;
}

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
  // Mount the canonical App; only the isolated shell's navigation button is supplied here.
  const shell = new URL(location.href);
  if (shell.hostname.startsWith(`${profile.id}.`)) shell.hostname = shell.hostname.slice(profile.id.length + 1);
  const { mountApp } = await import('../../apps/web/src/bootstrap');
  mountApp({ roomHeadingControl: window.parent !== window ? createElement(LabRoomControls, { origin: shell.origin }) : undefined });
} catch (error) {
  const root = document.getElementById('root')!;
  root.replaceChildren();
  const message = document.createElement('p');
  message.textContent = `身份验证或房间恢复失败：${error instanceof Error ? error.message : String(error)}`;
  const retry = document.createElement('button');
  retry.textContent = '重新连接'; retry.onclick = () => location.reload();
  root.append(message, retry);
}
