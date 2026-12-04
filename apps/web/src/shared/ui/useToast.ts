export type ToastTone = 'success' | 'error' | 'info';
export type ToastEntry = Readonly<{ id: number; message: string; tone: ToastTone; exiting: boolean }>;
export type Notify = (message: string, tone?: ToastTone) => void;

let entries: readonly ToastEntry[] = [];
let sequence = 0;
const listeners = new Set<() => void>();
const clocks = new Map<number, { remaining: number; started: number; timer?: ReturnType<typeof setTimeout>; paused: Set<string> }>();
const exits = new Map<number, ReturnType<typeof setTimeout>>();
const publish = () => { for (const listener of listeners) listener(); };

export const getToasts = () => entries;
export function subscribeToasts(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function remove(id: number) {
  clearTimeout(clocks.get(id)?.timer);
  clearTimeout(exits.get(id));
  clocks.delete(id); exits.delete(id);
  entries = entries.filter(entry => entry.id !== id);
  publish();
}

function dismissToast(id: number) {
  if (!entries.some(entry => entry.id === id && !entry.exiting)) return;
  clearTimeout(clocks.get(id)?.timer);
  clocks.delete(id);
  entries = entries.map(entry => entry.id === id ? { ...entry, exiting: true } : entry);
  publish();
  exits.set(id, setTimeout(() => remove(id), 180));
}

function schedule(id: number) {
  const clock = clocks.get(id);
  if (!clock || clock.paused.size) return;
  clearTimeout(clock.timer);
  clock.started = Date.now();
  clock.timer = setTimeout(() => dismissToast(id), clock.remaining);
}

export function pauseToast(id: number, reason: string) {
  const clock = clocks.get(id);
  if (!clock || clock.paused.has(reason)) return;
  if (!clock.paused.size) {
    clock.remaining = Math.max(0, clock.remaining - (Date.now() - clock.started));
    clearTimeout(clock.timer);
  }
  clock.paused.add(reason);
}

export function resumeToast(id: number, reason: string) {
  const clock = clocks.get(id);
  if (clock?.paused.delete(reason)) schedule(id);
}

/** 共用通知队列，跨路由保留；相同内容合并，避免多个错误处理层重复弹出。 */
export const notify: Notify = (raw, tone = 'info') => {
  const message = raw.trim();
  if (!message) return;
  const existing = entries.find(entry => entry.message === message && !entry.exiting);
  const importance = { success: 0, info: 1, error: 2 };
  if (existing && importance[existing.tone] > importance[tone]) tone = existing.tone;
  const duration = Math.min(4000, (tone === 'error' ? 3000 : 2000) + Math.max(0, [...message].length - 50) * 30);
  if (existing) {
    if (existing.tone !== tone) {
      const clock = clocks.get(existing.id);
      if (clock) { clock.remaining = duration; schedule(existing.id); }
      entries = entries.map(entry => entry.id === existing.id ? { ...entry, tone } : entry);
      publish();
    }
    return;
  }
  while (entries.length >= 3) remove(entries[0]!.id);
  const id = ++sequence;
  entries = [...entries, { id, message, tone, exiting: false }];
  clocks.set(id, { remaining: duration, started: Date.now(), paused: new Set(typeof document !== 'undefined' && document.hidden ? ['hidden'] : []) });
  schedule(id);
  publish();
};

/** 允许显式清空通知，亦用于独立页面与测试的生命周期清理。 */
export function clearToasts() {
  for (const clock of clocks.values()) clearTimeout(clock.timer);
  for (const timer of exits.values()) clearTimeout(timer);
  clocks.clear(); exits.clear(); entries = [];
  publish();
}

export function useToast() { return { notify }; }
