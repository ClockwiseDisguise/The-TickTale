import { mountApp } from './bootstrap';
import { applyTheme, theme } from './shared/theme';

applyTheme();
theme.subscribe(applyTheme);
mountApp();
