import { mountApp } from './bootstrap';
import { installTheme } from './shared/theme';
import { installReduceMotion } from './shared/motionPreference';

installTheme();
installReduceMotion();
mountApp();
