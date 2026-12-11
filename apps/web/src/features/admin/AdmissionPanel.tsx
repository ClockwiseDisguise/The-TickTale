import { useState } from 'react';
import { AdmissionPlugins } from './AdmissionPlugins';
import { InvitationCodes } from './InvitationCodes';

/** 插件 id → 插件自己返回的管理组件；没登记的插件在列表里不给「管理」入口。 */
const managementPages = { 'invitation-code': InvitationCodes };

/** 注册准入面板：插件列表与插件管理页在同一个 admin-body panel 内切换，不另开页面也不写哈希。 */
export function AdmissionPanel() {
  const [opened, setOpened] = useState<string | null>(null);
  const Management = opened ? managementPages[opened as keyof typeof managementPages] : undefined;
  if (Management) return <>
    <div className="admin-row-actions"><button type="button" className="button button--ghost" onClick={() => setOpened(null)}>返回注册准入</button></div>
    <Management />
  </>;
  return <AdmissionPlugins manage={{ ids: Object.keys(managementPages), onOpen: setOpened }} />;
}
