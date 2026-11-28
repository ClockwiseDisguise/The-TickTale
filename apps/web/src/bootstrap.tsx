import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App, type AppProps } from './app/App';
import './styles/base.css';
import './styles/account.css';
import './features/game/game.css';
import './styles/fonts.css';
import './styles/fonts-text-400.css';
import './styles/fonts-text-500.css';
import './styles/atmosphere.css';
import './features/game/night/night-actions.css';
import './features/game/deal/deal.css';
import './styles/room-entry.css';
import './shared/bubbleArt.css';
import './features/friends/friends.css';
import './styles/mobile.css';
import './styles/layouts/index.css';
import './features/live2d/live2d.css';

export function mountApp(props: AppProps = {}) {
  const root = document.getElementById('root');
  if (!root) throw new Error('Application root is missing');
  const view = createRoot(root);
  view.render(<StrictMode><App {...props} /></StrictMode>);
  return view;
}
