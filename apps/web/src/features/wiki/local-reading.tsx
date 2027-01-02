import { useLayoutEffect } from 'react';
import { useLocale } from '../../shared/i18n';
import { LocalSettingsButton } from '../../shared/ui/LanguageSettings';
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
  return <><LocalSettingsButton /><WikiPage offline /></>;
}

createRoot(document.getElementById('root')!).render(<ReadingPage />);
