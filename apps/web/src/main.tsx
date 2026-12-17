import { mountApp } from './bootstrap';
import { applyTheme, theme } from './shared/theme';
import { installReduceMotion } from './shared/motionPreference';

applyTheme();
theme.subscribe(applyTheme);
installReduceMotion();
mountApp();
