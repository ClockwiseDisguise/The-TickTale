import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { GuestStorytellerPage } from './features/single-player/GuestStorytellerPage';
import { NoticeProvider } from './features/notices/Notices';
import type { openGuestTable } from './features/single-player/guestApi';
import { installInteractionFeedback } from './shared/feedback';
import { installMobileInput } from './shared/mobileInput';
import { installReduceMotion } from './shared/motionPreference';
import { installTheme } from './shared/theme';
import { ToastViewport } from './shared/ui/ToastViewport';
import './styles/app.css';
import './styles/guest-fonts.css';
import './features/single-player/guest.css';

export function mountStoryteller(initialRequest: ReturnType<typeof openGuestTable>) {
  installTheme();
  installReduceMotion();
  installInteractionFeedback();
  installMobileInput();
  createRoot(document.getElementById('root')!).render(
    <StrictMode><NoticeProvider><GuestStorytellerPage initialRequest={initialRequest} /></NoticeProvider><ToastViewport /></StrictMode>,
  );
}
