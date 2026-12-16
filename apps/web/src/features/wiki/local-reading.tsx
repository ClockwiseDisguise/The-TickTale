import { createRoot } from 'react-dom/client';
import { applyTheme } from '../../shared/theme';
import { WikiPage } from './WikiPage';
import '../../styles/app.css';

applyTheme();
createRoot(document.getElementById('root')!).render(<WikiPage offline />);
