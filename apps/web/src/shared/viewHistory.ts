import { syncPhoneUrl } from './phoneViewport';

type ViewState = Record<string, unknown>;
type Listener = () => void;
const listeners = new Set<Listener>();
let lastUrl = '';

// 只记录上一个应用页面的名称，不复制邀请链接、查询参数或表单内容。
// history.state 随条目保留，刷新后仍可返回；未标记的外部深链没有应用内上一页。
function previousPage(): string | undefined {
  const page = history.state?.__ticktalePrevious;
  return typeof page === 'string' ? page : undefined;
}

function write(state: ViewState, hash: string, mode: 'push' | 'replace' | 'reset') {
  if (mode === 'push' && location.hash === hash) return false;
  const previous = mode === 'push' ? location.hash.slice(1).split(/[/?]/)[0]
    : mode === 'replace' ? previousPage() : undefined;
  const entry = previous ? { ...state, __ticktalePrevious: previous } : state;
  if (mode === 'push') history.pushState(entry, '', hash);
  else history.replaceState(entry, '', hash);
  lastUrl = location.href;
  syncPhoneUrl();
  return true;
}

function publish() {
  lastUrl = location.href;
  for (const listener of [...listeners]) listener();
}

function onHashChange() {
  // 同一次历史遍历的 popstate 先到，处理期间也可能已重定向。
  if (lastUrl !== location.href) publish();
}

export function subscribeView(listener: Listener) {
  if (!listeners.size) {
    lastUrl = location.href;
    window.addEventListener('popstate', publish);
    window.addEventListener('hashchange', onHashChange);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      window.removeEventListener('popstate', publish);
      window.removeEventListener('hashchange', onHashChange);
    }
  };
}

// 组件已同步更新视图时只提交地址，避免登录重定向、房间预加载等逻辑重入。
export function pushView(state: ViewState, hash: string) { write(state, hash, 'push'); }
export function replaceView(state: ViewState, hash: string) { write(state, hash, 'replace'); }

// 跨页面导航与浏览器前进、后退共用分发路径。
export function navigateView(state: ViewState, hash: string, replace = false) {
  if (write(state, hash, replace ? 'replace' : 'push')) publish();
}

export function resetView() {
  write({ accountPage: 'lobby' }, '#lobby', 'reset');
  publish();
}

export function backView(fallback: Listener, expected?: string) {
  const previous = previousPage();
  if (previous && (!expected || previous === expected)) history.back();
  else fallback();
}
