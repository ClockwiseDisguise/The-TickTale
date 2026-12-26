import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { AppHeader } from '../../src/app/shell/AppHeader';
import { ClockLobby } from '../../src/features/lobby/ClockLobby';
import { applyTheme } from '../../src/shared/theme';
import type { UserProfile } from '../../src/shared/types';
import '../../src/styles/app.css';
import '../../src/styles/full-fonts.css';

applyTheme();

// Presentation-only identity: this preview never writes a session or calls auth APIs.
const profile: UserProfile = { id: 'clock-preview', username: 'preview', displayName: '旅人', email: '', createdAt: 0 };
const go = (page: string) => { location.href = `/#${page}`; };
function Preview() {
  return <div className="account-shell">
    <AppHeader profile={profile} onHome={() => location.reload()} onProfile={() => go('profile')} onSettings={() => go('settings')} onLogout={() => go('login')} />
    <ClockLobby profile={profile} activeRoom={null} onResume={() => go('lobby')} onNavigate={go} onEnterSinglePlayer={mode => go(`single-player/${mode}`)} />
  </div>;
}
createRoot(document.getElementById('root')!).render(<StrictMode><Preview /></StrictMode>);
