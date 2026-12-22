import { mockPrototypeMethod } from './browser';

export function mockDialogMethods() {
  mockPrototypeMethod(HTMLDialogElement.prototype, 'showModal', function (this: HTMLDialogElement) { this.open = true; });
  mockPrototypeMethod(HTMLDialogElement.prototype, 'close', function (this: HTMLDialogElement) { this.open = false; });
}
