import { Connection } from '../../apps/web/src/shared/network';
import type { SnapshotDto } from '../../packages/protocol/src/index';
import './shell.css';

const root = document.getElementById('lab')!;
const roomId = root.dataset.roomId!;
const hostId = root.dataset.hostId!;
root.innerHTML = `<button type="button" class="lab-backdrop" aria-label="关闭侧边控制栏" tabindex="-1" hidden></button>
<aside id="lab-sidebar" class="lab-sidebar" aria-label="联调身份">
  <header><h1>房间联调</h1><button type="button" class="lab-sidebar-close" aria-label="关闭侧边控制栏"><span aria-hidden="true"></span></button><p>一个窗口，多个真实身份。</p></header>
  <div class="lab-connection" role="status">正在连接测试服务…</div>
  <nav class="lab-actors" aria-label="切换说书人和玩家"></nav>
  <footer><div class="lab-occupancy"></div><p>增加座位后自动入座。<br>技能、确认与投票由你操作。</p><span class="lab-isolation">独立账号 · 独立数据库</span></footer>
</aside><main class="lab-main">
  <div class="lab-toolbar"><div class="lab-toolbar-identity"><span class="lab-current">说书人</span><span class="lab-room">房间 ${roomId}</span></div><div class="lab-tools"><button type="button" class="lab-refresh">刷新当前客户端</button><a class="lab-open" target="_blank" rel="noopener">单独打开 ↗</a></div></div>
  <p class="lab-error" role="alert" hidden></p>
  <div class="lab-frames"><p class="lab-placeholder">正在载入原房间界面…</p></div>
</main>`;
const nav = root.querySelector<HTMLElement>('.lab-actors')!;
const frames = root.querySelector<HTMLElement>('.lab-frames')!;
const errorLine = root.querySelector<HTMLElement>('.lab-error')!;
const currentLabel = root.querySelector<HTMLElement>('.lab-current')!;
const external = root.querySelector<HTMLAnchorElement>('.lab-open')!;
const sidebar = root.querySelector<HTMLElement>('.lab-sidebar')!;
const main = root.querySelector<HTMLElement>('.lab-main')!;
const sidebarClose = root.querySelector<HTMLButtonElement>('.lab-sidebar-close')!;
const backdrop = root.querySelector<HTMLButtonElement>('.lab-backdrop')!;
const mobile = window.matchMedia('(max-width: 900px)');
const clients = new Map<string, HTMLIFrameElement>();
let active = hostId;
let latest: SnapshotDto | undefined;
function publishControls(focus = false) {
  const frame = clients.get(active);
  if (frame) frame.contentWindow?.postMessage({ type: 'ticktale-lab:state', compact: mobile.matches, expanded: root.dataset.sidebarOpen === 'true', focus }, new URL(frame.src).origin);
}
window.addEventListener('message', event => {
  const frame = clients.get(active);
  if (!frame || event.source !== frame.contentWindow || event.origin !== new URL(frame.src).origin) return;
  if (event.data?.type === 'ticktale-lab:ready') publishControls();
  if (event.data?.type === 'ticktale-lab:open-sidebar') setSidebarOpen(true);
});
function setSidebarOpen(open: boolean) {
  const wasOpen = root.dataset.sidebarOpen === 'true';
  const expanded = mobile.matches && open;
  root.dataset.sidebarOpen = String(expanded);
  sidebar.inert = mobile.matches && !expanded;
  main.inert = expanded;
  backdrop.hidden = !expanded;
  publishControls(wasOpen && !expanded);
  if (expanded) {
    sidebar.setAttribute('role', 'dialog');
    sidebar.setAttribute('aria-modal', 'true');
    sidebarClose.focus({ preventScroll: true });
  } else {
    sidebar.removeAttribute('role');
    sidebar.removeAttribute('aria-modal');
    if (wasOpen) {
      const target = mobile.matches ? null : nav.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
      target?.focus({ preventScroll: true });
    }
  }
}
sidebarClose.onclick = backdrop.onclick = () => setSidebarOpen(false);
mobile.addEventListener('change', () => setSidebarOpen(false));
sidebar.addEventListener('keydown', event => {
  if (root.dataset.sidebarOpen !== 'true') return;
  if (event.key === 'Escape') {
    event.preventDefault();
    setSidebarOpen(false);
  }
  if (event.key === 'Tab') {
    const buttons = sidebar.querySelectorAll<HTMLButtonElement>('button:not(:disabled)');
    const first = buttons[0];
    const last = buttons[buttons.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first?.focus();
    }
  }
});
setSidebarOpen(false);
function actorUrl(id: string) { return `${location.protocol}//${id}.${location.host}/`; }
function select(id: string) {
  active = id;
  for (const [actorId, frame] of clients) frame.hidden = actorId !== active;
  for (const button of nav.querySelectorAll<HTMLButtonElement>('button')) {
    button.setAttribute('aria-pressed', String(button.dataset.actorId === active));
  }
  const member = latest?.room.members.find(member => member.accountId === active);
  currentLabel.textContent = member?.displayName ?? '说书人';
  external.href = actorUrl(active);
  publishControls();
}
function update(snapshot: SnapshotDto) {
  latest = snapshot;
  const room = snapshot.room;
  const humanStorytellerId = room.storyteller.kind === 'human' ? room.storyteller.accountId : undefined;
  errorLine.hidden = true;
  const members = [...room.members].sort((a, b) => a.accountId === humanStorytellerId ? -1 : b.accountId === humanStorytellerId ? 1 : (a.seat ?? 99) - (b.seat ?? 99));
  const existing = new Set(members.map(member => member.accountId));
  for (const [id, frame] of clients) {
    if (!existing.has(id)) { frame.remove(); clients.delete(id); }
  }
  if (!existing.has(active)) active = humanStorytellerId ?? room.hostId;
  // Preserve the actual room clients across every snapshot and identity switch.
  for (const member of members) {
    if (clients.has(member.accountId)) continue;
    const frame = document.createElement('iframe');
    frame.title = `${member.displayName}的原房间界面`;
    frame.dataset.actorId = member.accountId;
    frame.src = actorUrl(member.accountId);
    frame.onload = () => { if (member.accountId === active) publishControls(); };
    frame.hidden = member.accountId !== active;
    clients.set(member.accountId, frame); frames.append(frame);
  }
  frames.querySelector('.lab-placeholder')?.remove();
  const buttons = members.map(member => {
    const button = document.createElement('button');
    button.type = 'button'; button.dataset.actorId = member.accountId;
    button.setAttribute('aria-pressed', String(member.accountId === active));
    const marker = document.createElement('span'); marker.className = 'lab-marker';
    marker.textContent = member.accountId === humanStorytellerId ? '书' : member.seat === null ? '旁' : String(member.seat).padStart(2, '0');
    const detail = document.createElement('span'); detail.className = 'lab-actor-detail';
    const name = document.createElement('strong'); name.textContent = member.displayName;
    const state = document.createElement('small');
    state.textContent = member.accountId === humanStorytellerId ? '主持本场' : member.seat === null ? '未入座' : `${member.seat} 号座位`;
    detail.append(name, state); button.append(marker, detail);
    button.onclick = () => { select(member.accountId); setSidebarOpen(false); };
    return button;
  });
  const focusedId = (document.activeElement as HTMLElement | null)?.dataset.actorId;
  nav.replaceChildren(...buttons);
  if (focusedId) buttons.find(button => button.dataset.actorId === focusedId)?.focus();
  const occupied = room.members.filter(member => member.seat !== null).length;
  root.querySelector('.lab-occupancy')!.textContent = `${occupied} / ${room.seatCount} 已入座`;
  select(active);
}
const connection = new Connection(roomId, update, status => {
  const element = root.querySelector<HTMLElement>('.lab-connection')!;
  element.dataset.state = status;
  element.textContent = status === 'connected' ? '已连接本地测试服务' : status === 'connecting' ? '正在连接测试服务…' : '连接中断，正在重试…';
}, message => { errorLine.textContent = message; errorLine.hidden = false; }, () => {
  errorLine.textContent = '测试房间已解散或说书人已被移除。请停止启动命令，再启动一场全新的联调。'; errorLine.hidden = false;
});
root.querySelector<HTMLButtonElement>('.lab-refresh')!.onclick = () => {
  const frame = clients.get(active); if (frame) frame.src = actorUrl(active);
};
window.addEventListener('beforeunload', () => connection.dispose());
