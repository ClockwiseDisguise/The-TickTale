import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App, type AppProps } from './app/App';
import { mountWithPhoneViewport } from './shared/phoneViewport';
import './styles/app.css';

export function mountApp(props: AppProps = {}) {
  const root = document.getElementById('root');
  if (!root) throw new Error('Application root is missing');
  return mountWithPhoneViewport(() => {
    const view = createRoot(root);
    view.render(<StrictMode><App {...props} /></StrictMode>);
    return view;
  });
}
