import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { GuestStorytellerPage } from './features/single-player/GuestStorytellerPage';
import { installInteractionFeedback } from './shared/feedback';
import { installReduceMotion } from './shared/motionPreference';
import { applyTheme, theme } from './shared/theme';
import { ToastViewport } from './shared/ui/ToastViewport';
import './styles/app.css';
import './features/single-player/guest.css';

applyTheme();
theme.subscribe(applyTheme);
installReduceMotion();
installInteractionFeedback();
createRoot(document.getElementById('root')!).render(
  <StrictMode><GuestStorytellerPage /><ToastViewport /></StrictMode>,
);
