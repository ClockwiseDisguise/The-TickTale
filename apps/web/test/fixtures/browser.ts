import { onTestFinished, vi } from 'vitest';

/** jsdom 的部分方法可能不存在。测试清理后还原原始描述符，避免给后续用例留下模拟。 */
export function mockPrototypeMethod<T extends object, K extends keyof T>(prototype: T, key: K, value: T[K]) {
  const previous = Object.getOwnPropertyDescriptor(prototype, key);
  onTestFinished(() => {
    if (previous) Object.defineProperty(prototype, key, previous);
    else Reflect.deleteProperty(prototype, key);
  });
  Object.defineProperty(prototype, key, { configurable: true, writable: true, value });
}

export function mockScrollIntoView() {
  const scroll = vi.fn();
  mockPrototypeMethod(HTMLElement.prototype, 'scrollIntoView', scroll);
  return scroll;
}

/** 只模拟观察器接口，需要验证尺寸变化的测试自行提供回调。 */
export function mockResizeObserver() {
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
}
