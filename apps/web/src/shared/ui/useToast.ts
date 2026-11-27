// Toasts are disabled globally. Keep the callback contract used by existing actions.
const disabledToast = {
  notify(_message: string, _tone: 'success' | 'error' | 'info' = 'info') {},
  toast: null,
};
export function useToast() { return disabledToast; }

export type Notify = typeof disabledToast.notify;
