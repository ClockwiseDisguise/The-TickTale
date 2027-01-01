import { useCopy } from '../i18n';
import type { ReactNode } from 'react';
import { ArrowLeft } from 'lucide-react';
import './account-page-header.css';

export function AccountPageHeader({ title, description, onHome, actions }: {
  title: string; description: ReactNode; onHome(): void; actions?: ReactNode;
}) {
  const { t } = useCopy();
  return <header className="account-page-header">
    <button className="account-page-header__back back-button" type="button" aria-label={t('返回上一页')} title={t('返回上一页')} onClick={onHome}>
      <ArrowLeft size={20} aria-hidden="true" />
    </button>
    <div className="account-page-header__copy"><h1>{title}</h1><p>{description}</p></div>
    {actions && <div className="account-page-header__actions">{actions}</div>}
  </header>;
}
