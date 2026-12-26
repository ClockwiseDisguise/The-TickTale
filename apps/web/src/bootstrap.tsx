import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App, type AppProps } from './app/App';
import './styles/app.css';
import './styles/full-fonts.css';

export function mountApp(props: AppProps = {}) {
  const root = document.getElementById('root');
  if (!root) throw new Error('Application root is missing');
  const view = createRoot(root);
  view.render(<StrictMode><App {...props} /></StrictMode>);
  return view;
}
