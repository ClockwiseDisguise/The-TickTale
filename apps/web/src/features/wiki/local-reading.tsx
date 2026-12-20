import { createRoot } from 'react-dom/client';
import { applyReduceMotion } from '../../shared/motionPreference';
import { installMobileInput } from '../../shared/mobileInput';
import { applyTheme } from '../../shared/theme';
import { WikiPage } from './WikiPage';
import '../../styles/app.css';

applyTheme();
applyReduceMotion();
installMobileInput();
createRoot(document.getElementById('root')!).render(<WikiPage offline />);
