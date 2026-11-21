import { createRoot } from 'react-dom/client';
import { WikiPage } from './WikiPage';
import '../../styles/base.css';
import '../../styles/account.css';
import '../../styles/fonts.css';
import '../../styles/mobile.css';

createRoot(document.getElementById('root')!).render(<WikiPage />);
