import { openGuestTable } from './features/single-player/guestApi';
import { mountWithPhoneViewport } from './shared/phoneViewport';
import { mountEmblem, selectLoadingDesign } from './shared/ui/loading-emblem';

mountWithPhoneViewport(() => {
  // 取回本局和下载工作台可以同时开始。
  const initialRequest = openGuestTable();
  const svg = document.querySelector<SVGSVGElement>('#guest-boot svg')!;
  const reduced = document.documentElement.hasAttribute('data-reduce-motion') || matchMedia('(prefers-reduced-motion: reduce)').matches;
  const stop = mountEmblem(svg, selectLoadingDesign(), 'guest-aperture', reduced);
  void import('./storyteller').then(({ mountStoryteller }) => mountStoryteller(initialRequest)).catch(() => {
    document.getElementById('guest-status')!.textContent = '加载失败，请检查网络后重试。';
    document.getElementById('guest-retry')!.hidden = false;
  }).finally(() => stop?.());
});
