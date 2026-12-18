import { createPreference } from './localPreference';

export type Theme = 'dark' | 'light';
export const theme = createPreference<Theme>({
  key: 'ticktale.theme',
  event: 'ticktale:theme',
  isValid: (value): value is Theme => value === 'light' || value === 'dark',
  fallback: 'light',
});

export function applyTheme() {
  const current = theme.read();
  document.documentElement.dataset.theme = current;
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (meta) meta.content = getComputedStyle(document.documentElement).getPropertyValue('--frame').trim();
}
