import { http } from '../../shared/http';

export const guestBase = '/guest-storyteller';
export const previousKey = 'ticktale.guest.hasProgress';

// 接口可能比工作台代码更早返回。先收下结果，挂载后再统一校验、显示错误和重试。
export async function openGuestTable() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    let hadProgress = false;
    try { hadProgress = localStorage.getItem(previousKey) === '1'; } catch { /* 浏览器可禁用本地存储。 */ }
    const response = await http(guestBase, { mode: 'live-storytelling', ...(hadProgress && { hadProgress }) },
      'POST', false, false, controller.signal);
    return { response };
  } catch (failure) {
    return { failure };
  } finally {
    clearTimeout(timer);
  }
}
