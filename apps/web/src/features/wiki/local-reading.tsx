import { createRoot } from 'react-dom/client';
import { applyReduceMotion } from '../../shared/motionPreference';
import { installMobileInput } from '../../shared/mobileInput';
import { installTheme } from '../../shared/theme';
import { WikiPage } from './WikiPage';
import '../../styles/app.css';
import '../../styles/full-fonts.css';

installTheme();
applyReduceMotion();
installMobileInput();
createRoot(document.getElementById('root')!).render(<WikiPage offline />);
