import { openGuestTable } from './features/single-player/guestApi';

// 独立入口只依赖 HTTP 客户端，取回本局和下载工作台可以同时开始。
const initialRequest = openGuestTable();
void import('./storyteller').then(({ mountStoryteller }) => mountStoryteller(initialRequest)).catch(() => {
  document.getElementById('guest-status')!.textContent = '加载失败，请检查网络后重试。';
  document.getElementById('guest-retry')!.hidden = false;
});
