import type { ReactNode } from 'react';
import { cleanup, render as renderView, type RenderOptions } from '@testing-library/react';
import { afterEach } from 'vitest';
import { ToastViewport } from '../../src/shared/ui/ToastViewport';
import { clearToasts } from '../../src/shared/ui/useToast';

afterEach(() => { cleanup(); clearToasts(); });

export function render(ui: ReactNode, options?: RenderOptions) {
  return renderView(ui, { ...options, wrapper: ({ children }) => <><ToastViewport />{children}</> });
}
