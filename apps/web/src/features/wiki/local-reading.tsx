import { useLayoutEffect } from 'react';
import { useLocale } from '../../shared/i18n';
import { LanguageSelect } from '../../shared/ui/LanguageSelect';
import { createRoot } from 'react-dom/client';
import { applyReduceMotion } from '../../shared/motionPreference';
import { installMobileInput } from '../../shared/mobileInput';
import { installTheme } from '../../shared/theme';
import { WikiPage } from './WikiPage';
import '../../styles/app.css';

installTheme();
applyReduceMotion();
installMobileInput();
function ReadingPage() {
  const locale = useLocale();
  useLayoutEffect(() => { document.documentElement.lang = locale; }, [locale]);
  return <><LanguageSelect /><WikiPage offline /></>;
}

createRoot(document.getElementById('root')!).render(<ReadingPage />);
